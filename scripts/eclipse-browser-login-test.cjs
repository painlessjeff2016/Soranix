'use strict';
// Electron integration test. Defaults to a local protocol fixture, with no account.
// Optional live handoff test: supply a private session JSON file through the environment.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const { EclipseBrowserLogin, isEclipsePage } = require('../eclipse-login');
const { EclipseBackend } = require('../eclipse-backend');
app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-browser-auth-test-'));
  const liveFile = process.env.SORANIX_TEST_ECLIPSE_SESSION_FILE;
  let verified = false, win, flow, backend, timer;
  try {
    backend = new EclipseBackend({ userData: dir, ...(liveFile ? {} : { fetcher: async (url, options) => {
      assert.equal(url, 'https://eclipsemusic.app/api/auth/mobile/verify');
      assert.equal(options.headers.Authorization, 'Bearer browser-fixture-session'); verified = true;
      return new Response(JSON.stringify({ success: true, user: { id: 'fixture' }, token: 'rotated-fixture-session' }));
    } }) });
    const testSession = { fromPartition(partition) {
      const s = session.fromPartition(partition);
      if (!liveFile) s.protocol.handle('https', () => new Response('<!doctype html><title>Eclipse login fixture</title><script>setTimeout(()=>localStorage.setItem("eclipse_token","browser-fixture-session"),100)</script>', { headers: { 'Content-Type': 'text/html' } }));
      return s;
    } };
    class HiddenWindow {
      constructor(options) {
        win = new BrowserWindow({ ...options, show: false });
        const preferences = win.webContents.getLastWebPreferences();
        assert.equal(preferences.nodeIntegration, false); assert.equal(preferences.contextIsolation, true); assert.equal(preferences.sandbox, true);
        assert.equal(preferences.preload, undefined);
        if (liveFile) {
          // Seed an already owned session on Eclipse's own origin only. No passwords,
          // tokens, user details, or navigation URLs are written to test output.
          let seeded = false;
          win.webContents.on('did-finish-load', async () => {
            if (seeded || !isEclipsePage(win.webContents.getURL())) return;
            seeded = true;
            let token = JSON.parse(fs.readFileSync(liveFile, 'utf8')).token;
            await win.webContents.executeJavaScript(`localStorage.setItem('eclipse_token', ${JSON.stringify(token)})`);
            token = null;
          });
        }
        return win;
      }
    }
    flow = new EclipseBrowserLogin({ BrowserWindow: HiddenWindow, session: testSession, backend });
    const status = await Promise.race([flow.signin(), new Promise((_yes, no) => { timer = setTimeout(() => no(new Error('Browser login test timed out')), 45000); })]);
    assert.equal(status.signedIn, true); assert.equal(win.isDestroyed(), true); assert.equal(flow.active, null);
    assert.equal(JSON.stringify(status).includes('session'), false);
    if (!liveFile) { assert.equal(verified, true); assert.equal(backend.session, 'rotated-fixture-session'); }
    console.log(liveFile ? 'Live Eclipse website session handoff verified.' : 'Eclipse browser login: automatic handoff, verification and isolated window passed.');
    clearTimeout(timer); backend.dispose(); fs.rmSync(dir, { recursive: true, force: true }); app.exit(0);
  } catch {
    clearTimeout(timer); flow?.cancel(); backend?.dispose(); fs.rmSync(dir, { recursive: true, force: true });
    console.error('Eclipse browser login integration test failed.'); app.exit(1);
  }
});
