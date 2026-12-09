'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
const { EclipseBrowserLogin, allowedNavigation, isEclipsePage, SIGNIN_URL } = require('../eclipse-login');
const { EclipseBackend } = require('../eclipse-backend');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(t, backend = { generation: 7, acceptSession: async () => ({ signedIn: true }) }) {
  const windows = []; let cleared = 0;
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.dead = false; this.focused = 0; this.reads = 0;
      this.webContents = new EventEmitter(); this.webContents.url = SIGNIN_URL; this.webContents.token = '';
      this.webContents.getURL = () => this.webContents.url;
      this.webContents.executeJavaScript = async () => { this.reads++; return this.webContents.token; };
      this.webContents.setWindowOpenHandler = handler => { this.openHandler = handler; }; windows.push(this);
    }
    loadURL(url) { this.webContents.url = url; return Promise.resolve(); }
    setTitle(title) { this.title = title; }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; this.emit('closed'); }
    show() {} focus() { this.focused++; }
  }
  const session = { fromPartition: () => ({ setPermissionRequestHandler() {}, clearStorageData: async () => { cleared++; } }) };
  const flow = new EclipseBrowserLogin({ BrowserWindow: Window, session, backend }); t.after(() => flow.cancel());
  return { flow, windows, cleared: () => cleared };
}
test('navigation is HTTPS-only and session extraction is restricted to Eclipse origins', () => {
  for (const u of ['https://eclipsemusic.app/sign-in', 'https://api.eclipsemusic.app/configure/auth/google', 'https://accounts.google.com/', 'https://discord.com/login']) assert.equal(allowedNavigation(u), true);
  for (const u of ['http://eclipsemusic.app/', 'https://eclipsemusic.app.evil.example/', 'file:///tmp/login', 'http://127.0.0.1:8888/', 'https://user:secret@eclipsemusic.app/']) assert.equal(allowedNavigation(u), false);
  assert.equal(isEclipsePage('https://eclipsemusic.app/'), true); assert.equal(isEclipsePage('https://accounts.google.com/'), false);
});
test('website login returns a verified session with no renderer preload or persistent cookies', async t => {
  let captured;
  const f = fixture(t, { generation: 7, acceptSession: async (token, epoch, active) => { assert.equal(active(), true); captured = { token, epoch }; return { signedIn: true }; } });
  const promise = f.flow.signin(), win = f.windows[0];
  assert.equal(win.webContents.url, SIGNIN_URL); assert.equal(win.options.webPreferences.preload, undefined);
  assert.equal(win.options.webPreferences.nodeIntegration, false); assert.equal(win.options.webPreferences.sandbox, true);
  assert.equal(win.options.webPreferences.contextIsolation, true); assert.ok(!win.options.webPreferences.partition.startsWith('persist:'));
  win.webContents.token = 'website-fixture-session'; win.webContents.emit('did-finish-load');
  const status = await promise; assert.equal(status.signedIn, true); assert.deepEqual(captured, { token: 'website-fixture-session', epoch: 7 });
  assert.equal(win.dead, true); assert.equal(f.cleared(), 1); assert.equal(f.flow.active, null);
});
test('OAuth provider pages are never inspected for session tokens', async t => {
  const f = fixture(t), pending = f.flow.signin(); const rejection = assert.rejects(pending, /cancelled/);
  const win = f.windows[0]; win.webContents.url = 'https://accounts.google.com/signin'; win.webContents.token = 'untrusted';
  win.webContents.emit('did-finish-load'); await tick(); assert.equal(win.reads, 0);
  f.flow.cancel(); await rejection;
});
test('repeated sign-in focuses one window and cancellation cleans it up', async t => {
  const f = fixture(t), a = f.flow.signin(), b = f.flow.signin(); assert.equal(a, b); assert.equal(f.windows.length, 1);
  assert.equal(f.windows[0].focused, 1); const rejection = assert.rejects(a, /cancelled/); f.windows[0].destroy(); await rejection;
  assert.equal(f.cleared(), 1); assert.equal(f.flow.active, null);
});
test('untrusted navigation is blocked and OAuth popups stay inside the isolated login window', async t => {
  const f = fixture(t), pending = f.flow.signin(), rejection = assert.rejects(pending, /cancelled/), win = f.windows[0];
  let blocked = false; win.webContents.emit('will-redirect', { preventDefault: () => { blocked = true; } }, 'https://evil.example/'); assert.equal(blocked, true);
  assert.equal(win.openHandler({ url: 'https://accounts.google.com/signin' }).action, 'deny'); assert.equal(win.webContents.url, 'https://accounts.google.com/signin');
  win.openHandler({ url: 'https://evil.example/' }); assert.equal(win.webContents.url, 'https://accounts.google.com/signin');
  f.flow.cancel(); await rejection;
});
test('failed verification cannot report success or expose token details', async t => {
  const f = fixture(t, { generation: 0, acceptSession: async () => { throw new Error('secret-session-detail'); } });
  const pending = f.flow.signin(), rejection = assert.rejects(pending, e => /could not verify/.test(e.message) && !e.message.includes('secret-session-detail'));
  f.windows[0].webContents.token = 'fixture'; f.windows[0].webContents.emit('did-finish-load'); await rejection;
});
test('cancelled or superseded browser verification never replaces saved credentials', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-login-test-')); let finish;
  const b = new EclipseBackend({ userData: dir, fetcher: async () => new Promise(resolve => { finish = () => resolve(new Response(JSON.stringify({ success: true, user: { id: 'fixture' }, token: 'rotated' }))); }) });
  t.after(() => { b.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  b.session = 'original'; let active = true;
  const pending = b.acceptSession('candidate', b.generation, () => active); active = false; finish();
  await assert.rejects(pending, /account changed/); assert.equal(b.session, 'original'); assert.equal(fs.existsSync(b.file), false);
});
