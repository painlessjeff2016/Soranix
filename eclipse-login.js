'use strict';
const crypto = require('node:crypto');
const SIGNIN_URL = 'https://eclipsemusic.app/sign-in';
const ECLIPSE_ORIGINS = new Set(['https://eclipsemusic.app', 'https://api.eclipsemusic.app']);
const AUTH_HOSTS = new Set(['eclipsemusic.app', 'api.eclipsemusic.app', 'accounts.google.com', 'www.google.com', 'discord.com', 'www.discord.com']);
function isEclipsePage(value) { try { return ECLIPSE_ORIGINS.has(new URL(value).origin); } catch { return false; } }
function allowedNavigation(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && AUTH_HOSTS.has(u.hostname); } catch { return false; }
}
// Executed only in Eclipse's own main frame. Never read provider pages or OAuth pages.
const READ_SESSION = `(() => {
  if (!['https://eclipsemusic.app', 'https://api.eclipsemusic.app'].includes(location.origin)) return '';
  return localStorage.getItem('eclipse_token') || '';
})()`;
class EclipseBrowserLogin {
  constructor({ BrowserWindow, session, backend, getParent = () => undefined, icon }) {
    Object.assign(this, { BrowserWindow, session, backend, getParent, icon });
    this.active = null;
  }
  signin() {
    if (this.active) { this.active.window.show(); this.active.window.focus(); return this.active.promise; }
    const partition = 'eclipse-signin-' + crypto.randomUUID(); // No persist: prefix; cookies stay in memory.
    const browserSession = this.session.fromPartition(partition);
    browserSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    const window = new this.BrowserWindow({
      width: 540, height: 780, minWidth: 420, minHeight: 540, title: 'Sign in — eclipsemusic.app',
      parent: this.getParent() || undefined, autoHideMenuBar: true, icon: this.icon,
      webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, safeDialogs: true },
    });
    const epoch = this.backend.generation;
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const attempt = { window, promise, busy: false, settled: false, timer: null, deadline: null };
    this.active = attempt;
    const finish = (error, status) => {
      if (attempt.settled) return;
      attempt.settled = true; clearInterval(attempt.timer); clearTimeout(attempt.deadline);
      if (this.active === attempt) this.active = null;
      if (!window.isDestroyed()) window.destroy();
      Promise.resolve(browserSession.clearStorageData()).catch(() => {});
      if (error) reject(error); else resolve(status);
    };
    attempt.cancel = () => finish(new Error('Eclipse sign-in cancelled.'));
    const probe = async () => {
      if (attempt.settled || attempt.busy || window.isDestroyed() || !isEclipsePage(window.webContents.getURL())) return;
      attempt.busy = true;
      let token;
      try { token = await window.webContents.executeJavaScript(READ_SESSION); }
      catch { attempt.busy = false; return; } // A navigation may replace the document while it is read.
      if (attempt.settled) return;
      if (!token) { attempt.busy = false; return; }
      try {
        const status = await this.backend.acceptSession(token, epoch, () => !attempt.settled);
        if (!attempt.settled) finish(null, status);
      } catch { finish(new Error('Eclipse could not verify this sign-in. Please try again.')); }
      finally { token = null; attempt.busy = false; }
    };
    const guard = (event, url) => { if (!allowedNavigation(url)) event.preventDefault(); };
    window.webContents.on('will-navigate', guard);
    window.webContents.on('will-redirect', guard);
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (allowedNavigation(url)) window.loadURL(url).catch(() => finish(new Error('Could not open the Eclipse sign-in page.')));
      return { action: 'deny' };
    });
    const title = () => {
      try { window.setTitle('Sign in — ' + new URL(window.webContents.getURL()).hostname); } catch {}
    };
    window.webContents.on('page-title-updated', event => { event.preventDefault(); title(); });
    for (const event of ['did-finish-load', 'did-navigate-in-page']) window.webContents.on(event, () => { title(); probe(); });
    window.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (mainFrame && code !== -3) finish(new Error('Could not load Eclipse sign-in. Check your connection and try again.'));
    });
    window.on('closed', attempt.cancel);
    attempt.timer = setInterval(probe, 500);
    attempt.deadline = setTimeout(() => finish(new Error('Eclipse sign-in timed out. Please try again.')), 10 * 60 * 1000);
    window.loadURL(SIGNIN_URL).catch(() => finish(new Error('Could not open the Eclipse sign-in page.')));
    return promise;
  }
  cancel() { this.active?.cancel(); }
}
module.exports = { EclipseBrowserLogin, isEclipsePage, allowedNavigation, READ_SESSION, SIGNIN_URL };
