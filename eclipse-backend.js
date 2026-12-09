'use strict';
// Eclipse/Tido stays in Electron's main process: account credentials never reach the page.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const ID = 'com.yourname.tidal.hifi';
const VERIFY = 'https://eclipsemusic.app/api/auth/mobile/verify';
const ACCESS = 'https://api.eclipsemusic.app/api/addon-access/token';
const http = require('node:http');
const { rewriteManifest } = require('./eclipse-manifests');
const MAX = 512 * 1024 * 1024;
function tokenOK(t) { return typeof t === 'string' && t.length > 0 && t.length <= 16384 && !/\s/.test(t); }
function httpsURL(value) {
  let u; try { u = new URL(value); } catch { throw new Error('Invalid HTTPS address.'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash) throw new Error('An HTTPS address without embedded credentials is required.');
  return u;
}
function addonURL(value) {
  const u = httpsURL(value);
  if (u.search) throw new Error('Use the addon base or manifest URL without query parameters.');
  return u.href.replace(/\/manifest\.json\/?$/, '').replace(/\/$/, '');
}
async function jsonRequest(fetcher, url, options = {}) {
  let r;
  try { r = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(25000), headers: { Accept: 'application/json', ...options.headers } }); }
  catch { throw new Error('Unable to contact Eclipse/Tido. Check your connection.'); }
  if (!r.ok) { await r.body?.cancel(); throw new Error(r.status === 401 || r.status === 403 ? 'Eclipse/Tido denied access. Sign in again and check your addon access.' : `Eclipse/Tido returned HTTP ${r.status}.`); }
  const reader = r.body.getReader(); let size = 0; const chunks = [];
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 4 * 1024 * 1024) throw new Error(); chunks.push(Buffer.from(value)); } const j = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(); return j; }
  catch { await reader.cancel().catch(() => {}); throw new Error('Eclipse/Tido returned an invalid or oversized response.'); }
}
function averageKbps(bytes, duration) {
  return Number.isFinite(bytes) && bytes > 0 && Number.isFinite(duration) && duration > 0
    ? Math.round(bytes * 8 / duration / 1000) : 0;
}
function reportedKbps(stream) {
  const explicit = Number(stream.bitrateKbps);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);
  const label = /\b(\d+(?:\.\d+)?)\s*(?:kbps|kbit\/s)\b/i.exec(String(stream.quality || ''));
  if (label) return Math.round(Number(label[1]));
  const bps = Number(stream.bitRate ?? stream.bitrate);
  return Number.isFinite(bps) && bps >= 8000 ? Math.round(bps / 1000) : 0;
}
class EclipseBackend {
  constructor({ userData, safeStorage, fetcher = fetch, ffmpeg = process.env.SORANIX_FFMPEG || 'ffmpeg', diagnostic = () => {} }) {
    this.diagnostic = diagnostic;
    this.file = path.join(userData, 'eclipse.json'); this.privateFFmpeg = path.join(userData, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'); this.safeStorage = safeStorage; this.fetch = fetcher; this.ffmpeg = ffmpeg;
    this.config = { base: '', quality: 'LOSSLESS', settings: {} }; this.session = ''; this.access = null; this.verified = 0;
    this.generation = 0; this.media = new Map(); this.pending = new Map(); this.children = new Set(); this.controllers = new Set();
    this.relays = new Map();
    this.gateway = http.createServer((req, res) => this.relayRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(502); res.end(); }));
    this.gatewayReady = new Promise(resolve => this.gateway.listen(0, '127.0.0.1', resolve));
    this.gateway.unref();
    this.cache = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-eclipse-')); fs.chmodSync(this.cache, 0o700);
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.config = { base: j.base ? addonURL(j.base) : '', quality: j.quality || 'LOSSLESS', settings: j.settings || {} };
      this.session = j.encrypted ? safeStorage.decryptString(Buffer.from(j.session, 'base64')) : j.session || '';
      if (!tokenOK(this.session)) this.session = '';
    } catch (e) { if (e.code !== 'ENOENT') this.loadError = 'The saved Eclipse login could not be read. Configure and sign in again.'; }
  }
  save() {
    const encrypted = !!this.safeStorage?.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
    const data = { ...this.config, encrypted, session: encrypted && this.session ? this.safeStorage.encryptString(this.session).toString('base64') : this.session };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + crypto.randomBytes(8).toString('hex');
    try { fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' }); fs.renameSync(tmp, this.file); }
    finally { fs.rmSync(tmp, { force: true }); }
  }
  status() { return { configured: !!this.config.base, signedIn: !!this.session, quality: this.config.quality, loadError: this.loadError || '' }; }
  async configure(base) {
    base = addonURL(base);
    const manifest = await jsonRequest(this.fetch, base + '/manifest.json');
    if (manifest.id !== ID) throw new Error('This addon is not the Eclipse Tido provider.');
    this.resetMedia(); this.config.base = base; this.config.settings = Object.fromEntries((manifest.settings || []).filter(f => f.default !== undefined).map(f => [f.key, f.default])); this.manifest = manifest; this.access = null; this.save(); return this.status();
  }
  async acceptSession(value, epoch = this.generation, isActive = () => true) {
    if (!tokenOK(value)) throw new Error('Eclipse did not return a valid session.');
    if (epoch !== this.generation || !isActive()) throw new Error('Eclipse account changed. Try again.');
    const result = await jsonRequest(this.fetch, VERIFY, { headers: { Authorization: 'Bearer ' + value } });
    if (epoch !== this.generation || !isActive()) throw new Error('Eclipse account changed. Try again.');
    const token = result.token || value;
    if (!result.success || !result.user || typeof result.user !== 'object' || Array.isArray(result.user) || !tokenOK(token)) throw new Error('Eclipse could not verify this session.');
    this.resetMedia(); this.session = token; this.access = null; this.verified = Date.now() + 300000;
    this.loadError = ''; this.save(); return this.status();
  }
  async accessToken() {
    if (this.access && this.access.expires > Date.now() + 30000) return this.access.token;
    if (this.authPending) return this.authPending;
    const epoch = this.generation;
    this.authPending = (async () => {
      if (!this.session) throw new Error('Sign in to Eclipse first.');
      if (this.verified < Date.now()) {
        const j = await jsonRequest(this.fetch, VERIFY, { headers: { Authorization: 'Bearer ' + this.session } });
        if (epoch !== this.generation) throw new Error('Eclipse account changed. Try again.');
        if (!j.success || !j.user || !tokenOK(j.token || this.session)) throw new Error('Your Eclipse session expired. Sign in again.');
        this.session = j.token || this.session; this.save(); this.verified = Date.now() + 300000;
      }
      const j = await jsonRequest(this.fetch, ACCESS + '?addon=' + ID, { method: 'POST', headers: { Authorization: 'Bearer ' + this.session } });
      if (epoch !== this.generation) throw new Error('Eclipse account changed. Try again.');
      const expires = j.expiresAt === undefined ? Date.now() + Number(j.expiresIn || 300) * 1000 : Number(j.expiresAt) * 1000;
      if (!tokenOK(j.token) || !Number.isFinite(expires) || expires <= Date.now()) throw new Error('Eclipse returned an invalid addon token.');
      this.access = { token: j.token, expires }; return j.token;
    })();
    try { return await this.authPending; } finally { this.authPending = null; }
  }
  async request(resource, params = {}) {
    if (!this.config.base) throw new Error('Configure the Tido addon first.');
    const epoch = this.generation, base = this.config.base;
    const access = await this.accessToken();
    if (epoch !== this.generation) throw new Error('Eclipse account changed. Try again.');
    const url = base + '/' + resource + '?' + new URLSearchParams({ ...this.config.settings, quality: this.config.quality, ...params });
    return jsonRequest(this.fetch, url, { headers: { 'X-Eclipse-Access': access } });
  }
  async qualities() {
    if (!this.config.base) return [];
    const j = await jsonRequest(this.fetch, this.config.base + '/manifest.json');
    return (j.settings || []).find(x => x.key === 'quality')?.options?.map(o => ({ value: String(o.value), label: String(o.label || o.value) })) || [];
  }
  async importGrooveDL() {
    // Explicit user action only. Never modify the other application's files.
    let registry, session;
    try {
      const folder = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'eclipsebridge');
      registry = JSON.parse(fs.readFileSync(path.join(folder, 'providers.json'), 'utf8'));
      session = JSON.parse(fs.readFileSync(path.join(folder, 'eclipse-session.json'), 'utf8')).token;
    } catch { throw new Error('No local GrooveDL account was found. Configure Tido and sign in manually.'); }
    if (!tokenOK(session)) throw new Error('The GrooveDL login is invalid. Sign in manually.');
    const providers = registry.providers || [];
    let selected;
    for (const p of providers) {
      try {
        const base = addonURL(p.base_url);
        const manifest = await jsonRequest(this.fetch, base + '/manifest.json');
        if (manifest.id === ID) { selected = { ...p, base, manifest }; break; }
      } catch { /* Another provider is not a Tido candidate. */ }
    }
    if (!selected) throw new Error('No working Tido addon was found in GrooveDL. Configure it manually.');
    this.resetMedia(); this.config = { base: selected.base, settings: selected.settings || {}, quality: selected.settings?.quality || 'LOSSLESS' };
    this.session = session; this.access = null; this.verified = 0;
    await this.accessToken(); this.save(); return this.status();
  }
  async call(fn, args = []) {
    switch (fn) {
      case 'importGrooveDL': return this.importGrooveDL();
      case 'status': return this.status();
      case 'configure': return this.configure(args[0]);
      case 'logout': this.resetMedia(); this.session = ''; this.access = null; this.verified = 0; this.save(); return this.status();
      case 'qualities': return this.qualities();
      case 'quality': {
        if (!(await this.qualities()).some(o => o.value === args[0])) throw new Error('This quality is not offered by Tido.');
        this.config.quality = args[0]; this.save(); return this.status();
      }
      case 'search': return this.request('search', { q: String(args[0] || '').slice(0, 300) });
      case 'artist': case 'album': case 'playlist': return this.request(fn + '/' + encodeURIComponent(String(args[0])));
      case 'prepare': return this.prepare(String(args[0]));
      default: throw new Error('Unknown Eclipse command.');
    }
  }
  resetMedia() {
    this.generation++;
    for (const c of this.controllers) c.abort();
    for (const p of this.children) p.kill();
    for (const m of this.media.values()) if (m.file) fs.rmSync(m.file, { force: true });
    this.media.clear(); this.pending.clear(); this.relays.clear(); this.access = null; this.verified = 0;
  }
  async prepare(id) {
    const key = this.config.quality + ':' + id;
    const old = [...this.media.values()].find(m => m.key === key && Date.now() - m.at < 300000);
    if (old) return this.publicMedia(old);
    if (this.pending.has(key)) return this.pending.get(key);
    if (this.pending.size >= 2) throw new Error('Two tracks are already being prepared. Try again shortly.');
    const epoch = this.generation;
    const work = this.prepareOne(id, key, epoch);
    this.pending.set(key, work);
    try { return await work; } finally { if (this.pending.get(key) === work) this.pending.delete(key); }
  }
  publicMedia(m) { return { path: '/eclipse-media/' + m.ticket, sampleRate: m.sampleRate || 0, bitDepth: m.bitDepth || 0, codec: m.codec || '', quality: m.quality || this.config.quality, channels: m.channels || 0, duration: m.duration || 0, kbps: m.kbps || 0 }; }
  async prepareOne(id, key, epoch) {
    const s = await this.request('stream/' + encodeURIComponent(id));
    if (s.encrypted) throw new Error('Encrypted Tido audio is not supported. Choose a stereo quality.');
    const source = httpsURL(s.url).href;
    const ticket = crypto.randomBytes(24).toString('hex');
    const m = { key, ticket, at: Date.now(), source, sampleRate: s.sampleRate, bitDepth: s.bitDepth, codec: s.codec, quality: s.quality, kbps: reportedKbps(s) };
    // Inspect bytes as well as metadata: some providers omit the DASH flag.
    const c = new AbortController(); this.controllers.add(c);
    const timeout = setTimeout(() => c.abort(), 45000);
    try {
      const r = await this.fetch(source, { headers: { ...await this.mediaHeaders(source), Range: 'bytes=0-4095' }, signal: c.signal, redirect: 'error' });
      if (!r.ok) throw new Error('Tido audio is unavailable. Try another quality.');
      const reader = r.body.getReader(); const chunks = []; let size = 0;
      while (size < 4096) { const v = await reader.read(); if (v.done) break; chunks.push(Buffer.from(v.value).subarray(0, 4096 - size)); size += v.value.length; }
      await reader.cancel();
      const header = Buffer.concat(chunks);
      const dash = ['dash', 'hls'].includes(s.manifest) || header.toString('utf8').startsWith('#EXTM3U') || /dash\+xml/i.test(r.headers.get('content-type') || '') || /<(?:\w+:)?MPD\b/.test(header.toString('utf8'));
      if (dash) {
        m.file = path.join(this.cache, ticket + '.flac'); m.mime = 'audio/flac';
        await this.gatewayReady;
        const group = new Set();
        try { await this.remux(this.relayURL(source, group), m.file, s.codec === 'flac' ? 'copy' : 'flac'); }
        finally { for (const ticket of group) this.relays.delete(ticket); }
      } else {
        if (!header.subarray(0, 4).equals(Buffer.from('fLaC')) && !/audio\//i.test(r.headers.get('content-type') || '')) throw new Error('Tido did not return playable audio.');
        m.mime = header.subarray(0, 4).toString() === 'fLaC' ? 'audio/flac' : r.headers.get('content-type');
      }
      let audioHeader = header;
      if (m.file) { const fd = fs.openSync(m.file, 'r'); try { audioHeader = Buffer.alloc(42); fs.readSync(fd, audioHeader, 0, 42, 0); } finally { fs.closeSync(fd); } }
      if (audioHeader.subarray(0, 4).toString() === 'fLaC' && audioHeader.length >= 26) {
        const packed = audioHeader.readBigUInt64BE(18);
        m.sampleRate = Number(packed >> 44n);
        m.channels = Number((packed >> 41n) & 7n) + 1;
        m.duration = m.sampleRate ? Number(packed & ((1n << 36n) - 1n)) / m.sampleRate : 0;
        m.bitDepth = Number((packed >> 36n) & 31n) + 1;
      }
      if (m.file && !m.duration) m.duration = await this.fileDuration(m.file);
      // Use the compressed FLAC file's average, never decoded PCM or a FLAC
      // scratch file produced from lossy AAC. Preserve reported lossy bitrates.
      if ((m.file && s.codec === 'flac') || (!m.file && header.subarray(0, 4).toString() === 'fLaC')) {
        const total = m.file ? fs.statSync(m.file).size
          : r.status === 200 ? Number(r.headers.get('content-length'))
            : Number(/^bytes \d+-\d+\/(\d+)$/.exec(r.headers.get('content-range') || '')?.[1]);
        m.kbps = averageKbps(total, m.duration) || m.kbps;
      }
      if (epoch !== this.generation) throw new Error('Eclipse account changed. Try again.');
      // Bound the private cache. Tickets are opaque; the page never sees signed CDN URLs.
      while (this.media.size >= 4) { const [k, v] = this.media.entries().next().value; if (v.file) await fsp.rm(v.file, { force: true }); this.media.delete(k); }
      this.media.set(ticket, m); return this.publicMedia(m);
    } catch (e) {
      if (m.file) await fsp.rm(m.file, { force: true });
      if (/^(Tido |Eclipse |Encrypted |DASH |FFmpeg )/.test(e.message)) throw e;
      throw new Error('Tido audio could not be prepared. Check your connection and FFmpeg installation.');
    } finally { clearTimeout(timeout); this.controllers.delete(c); }
  }
  async mediaHeaders(url) {
    // The addon-scoped token goes only to the configured addon origin. Account
    // bearer credentials are never sent to a provider or CDN.
    return this.config.base && new URL(url).origin === new URL(this.config.base).origin
      ? { 'X-Eclipse-Access': await this.accessToken() } : {};
  }
  relayURL(source, group = new Set()) {
    source = httpsURL(source).href;
    if (this.relays.size >= 10000) throw new Error('Tido manifest contains too many resources.');
    const ticket = crypto.randomBytes(24).toString('hex');
    const ext = /\.(mpd|m3u8|m4s|mp4|aac|ts|flac|key)$/i.exec(new URL(source).pathname)?.[1] || 'ts';
    this.relays.set(ticket, { source, group });
    group.add(ticket);
    const variables = [];
    source.replace(/\$(?:RepresentationID|Number|Time|Bandwidth)(?:%0\d+d)?\$/g, value => { variables.push(value); return value; });
    return `http://127.0.0.1:${this.gateway.address().port}/${ticket}.${ext}` + (variables.length ? '?' + variables.map((v, i) => i + '=' + v).join('&') : '');
  }
  async relayRequest(req, res) {
    const local = new URL(req.url, 'http://127.0.0.1');
    const entry = this.relays.get(local.pathname.slice(1).split('.')[0]);
    let source = entry?.source;
    if (!source || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404); return res.end(); }
    let index = 0;
    source = source.replace(/\$(?:RepresentationID|Number|Time|Bandwidth)(?:%0\d+d)?\$/g, () => {
      const value = local.searchParams.get(String(index++));
      if (!value || !/^[\w.-]{1,100}$/.test(value)) throw new Error('Invalid segment identifier.');
      return value;
    });
    const c = new AbortController(); this.controllers.add(c);
    const timer = setTimeout(() => c.abort(), 45000); res.on('close', () => c.abort());
    try {
      const headers = await this.mediaHeaders(source);
      if (req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range)) headers.Range = req.headers.range;
      const r = await this.fetch(source, { method: req.method, headers, redirect: 'error', signal: c.signal });
      if (!r.ok) { await r.body?.cancel(); res.writeHead(502); return res.end(); }
      const type = r.headers.get('content-type') || 'application/octet-stream';
      if (req.method === 'HEAD') { await r.body?.cancel(); res.writeHead(200); return res.end(); }
      const reader = r.body.getReader(); const first = await reader.read();
      const initial = Buffer.from(first.value || []);
      const manifest = /mpegurl|dash\+xml/.test(type) || /^#EXTM3U|^\s*<\?xml|^\s*<(?:\w+:)?MPD\b/.test(initial.toString('utf8'));
      if (manifest) {
        let size = initial.length; const parts = [initial];
        while (!first.done) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > 1024 * 1024) { await reader.cancel(); throw new Error('Tido manifest is too large.'); } parts.push(Buffer.from(next.value)); }
        const body = rewriteManifest(Buffer.concat(parts).toString('utf8'), source, url => this.relayURL(url, entry.group));
        res.writeHead(200, { 'Content-Type': type }); res.end(body);
      } else {
        const responseHeaders = { 'Content-Type': type };
        for (const name of ['content-length', 'content-range', 'accept-ranges']) if (r.headers.has(name)) responseHeaders[name] = r.headers.get(name);
        res.writeHead(r.status, responseHeaders);
        async function* chunks() { if (initial.length) yield initial; for (;;) { const next = await reader.read(); if (next.done) return; yield next.value; } }
        await pipeline(Readable.from(chunks()), res);
      }
    } finally { clearTimeout(timer); this.controllers.delete(c); }
  }
  remux(source, file, codec = 'flac') {
    return new Promise((resolve, reject) => {
      const binary = this.ffmpeg === 'ffmpeg' && fs.existsSync(this.privateFFmpeg) ? this.privateFFmpeg : this.ffmpeg;
      const child = spawn(binary, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-rw_timeout', '30000000', '-i', source, '-map', '0:a:0', '-vn', '-c:a', codec, '-fs', String(MAX), '-f', 'flac', file], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      this.children.add(child); let errors = false;
      child.stderr.on('data', data => { errors = true; this.diagnostic(data.toString().replace(/https?:\/\/[^\s"']+/g, '[media URL]')); }); // Never log signed media URLs from FFmpeg.
      const timer = setTimeout(() => child.kill(), 180000);
      child.once('error', () => { clearTimeout(timer); this.children.delete(child); reject(new Error('FFmpeg is required for Tido DASH / HLS playback. Install it or set SORANIX_FFMPEG.')); });
      child.once('close', code => {
        clearTimeout(timer); this.children.delete(child);
        const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
        if (code !== 0 || errors || !size || size >= MAX) reject(new Error('DASH / HLS audio preparation failed. No partial audio will be played.'));
        else resolve();
      });
    });
  }
  fileDuration(file) {
    // Remuxed FLAC may have an unknown STREAMINFO sample count. Count packet
    // timestamps without re-encoding or decoding the audio to estimate its length.
    return new Promise(resolve => {
      const binary = this.ffmpeg === 'ffmpeg' && fs.existsSync(this.privateFFmpeg) ? this.privateFFmpeg : this.ffmpeg;
      const child = spawn(binary, ['-hide_banner', '-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-vn', '-c:a', 'copy', '-progress', 'pipe:1', '-nostats', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      this.children.add(child); let output = '';
      const timer = setTimeout(() => child.kill(), 30000);
      child.stdout.on('data', data => { output = (output + data.toString()).slice(-8192); });
      child.once('error', () => { clearTimeout(timer); this.children.delete(child); resolve(0); });
      child.once('close', code => {
        clearTimeout(timer); this.children.delete(child);
        const times = [...output.matchAll(/^out_time_us=(\d+)\r?$/gm)].map(m => Number(m[1]) / 1000000);
        resolve(code === 0 && times.length ? Math.max(...times) : 0);
      });
    });
  }
  async serve(req, res, rel) {
    const m = this.media.get(rel.slice('eclipse-media/'.length));
    res.setHeader('Cache-Control', 'no-store');
    if (!m || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404); res.end(); return; }
    if (m.file) {
      let stat; try { stat = await fsp.stat(m.file); } catch { res.writeHead(404); return res.end(); }
      const range = parseRange(req.headers.range, stat.size);
      if (!range) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      const [start, end] = range;
      res.writeHead(req.headers.range ? 206 : 200, { 'Content-Type': m.mime, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...(req.headers.range ? { 'Content-Range': `bytes ${start}-${end}/${stat.size}` } : {}) });
      if (req.method === 'HEAD') return res.end();
      try { await pipeline(fs.createReadStream(m.file, { start, end }), res); } catch { res.destroy(); }
      return;
    }
    const c = new AbortController(); this.controllers.add(c);
    const timer = setTimeout(() => c.abort(), 30 * 60 * 1000);
    res.on('close', () => c.abort());
    try {
      if (req.headers.range && !/^bytes=\d*-\d*$/.test(req.headers.range)) { res.writeHead(416); return res.end(); }
      const r = await this.fetch(m.source, { method: req.method, headers: { ...await this.mediaHeaders(m.source), ...(req.headers.range ? { Range: req.headers.range } : {}) }, redirect: 'error', signal: c.signal });
      if (![200, 206, 416].includes(r.status)) { await r.body?.cancel(); res.writeHead(502); return res.end(); }
      const headers = { 'Content-Type': m.mime };
      for (const h of ['content-length', 'content-range', 'accept-ranges']) if (r.headers.has(h)) headers[h] = r.headers.get(h);
      res.writeHead(r.status, headers);
      if (!r.body || req.method === 'HEAD') return res.end();
      let bytes = 0;
      await pipeline(Readable.fromWeb(r.body), new Transform({ transform(chunk, _enc, cb) { bytes += chunk.length; cb(bytes > MAX ? new Error('Audio too large') : null, chunk); } }), res);
    } catch { if (!res.headersSent) res.writeHead(502); res.end(); }
    finally { clearTimeout(timer); this.controllers.delete(c); }
  }
  dispose() { this.resetMedia(); this.gateway.close(); fs.rmSync(this.cache, { recursive: true, force: true }); }
}
function parseRange(value, size) {
  if (!value) return [0, size - 1];
  const m = /^bytes=(\d*)-(\d*)$/.exec(value); if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end && start < size ? [start, end] : null;
}
module.exports = { EclipseBackend, parseRange, addonURL, jsonRequest, averageKbps, reportedKbps };
