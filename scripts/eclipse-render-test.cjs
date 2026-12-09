'use strict';
// Real Chromium rendering, without speakers or an account. Run with Electron.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  try {
    await win.loadURL('data:text/html,<title>Gapless rendering test</title>');
    const code = fs.readFileSync(path.join(__dirname, '../eclipse-gapless.js'), 'utf8');
    const result = await win.webContents.executeJavaScript(code + `\n(${async function () {
      const results = [];
      for (const rate of [44100, 48000]) {
        const firstFrames = 997, nextFrames = 1003, context = new OfflineAudioContext(2, 5000, rate);
        context.resume = async () => {}; // Offline contexts have no autoplay/speaker state.
        const player = new EclipseGaplessPlayer(context);
        const buffer = (frames, left, right) => { const b = context.createBuffer(2, frames, rate); b.getChannelData(0).fill(left); b.getChannelData(1).fill(right); return b; };
        await player.load({ row: { id: 'first' }, buffer: buffer(firstFrames, .5, .125) });
        player.setNext({ row: { id: 'second' }, buffer: buffer(nextFrames, -.25, -.375) });
        const start = Math.round(player.current.start * rate), boundary = Math.round(player.next.start * rate);
        const rendered = await context.startRendering(); let mismatches = 0, silentFrames = 0;
        for (let i = 0; i < firstFrames + nextFrames; i++) {
          const l = rendered.getChannelData(0)[start + i], r = rendered.getChannelData(1)[start + i];
          if (l !== (i < firstFrames ? .5 : -.25) || r !== (i < firstFrames ? .125 : -.375)) mismatches++;
          if (l === 0 && r === 0) silentFrames++;
        }
        results.push({ rate, frames: firstFrames + nextFrames, boundaryErrorFrames: boundary - start - firstFrames, mismatches, silentFrames });
      }
      return results;
    }.toString()})()`);
    for (const r of result) { assert.equal(r.boundaryErrorFrames, 0); assert.equal(r.mismatches, 0); assert.equal(r.silentFrames, 0); }
    console.log('Gapless rendered audio:', JSON.stringify(result)); app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
