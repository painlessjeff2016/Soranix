'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { EclipseBackend, parseRange, addonURL } = require('../eclipse-backend');
const { rewriteManifest } = require('../eclipse-manifests');
const manifest = { id: 'com.yourname.tidal.hifi', settings: [{ key: 'quality', default: 'LOSSLESS', options: [{ value: 'LOSSLESS', label: 'Lossless' }, { value: 'HIGH' }] }] };
function fixture(t, fetcher) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-test-'));
  const b = new EclipseBackend({ userData: dir, fetcher });
  t.after(() => { b.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  return b;
}
const reply = j => new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } });
test('HTTPS provider validation rejects query credentials and non-HTTPS', () => {
  assert.equal(addonURL('https://addon.example/config/manifest.json'), 'https://addon.example/config');
  for (const v of ['http://example.com', 'https://user:secret@example.com', 'https://example.com/?token=secret', 'file:///tmp/x']) assert.throws(() => addonURL(v));
});
test('session renewal, concurrent token reuse and credentials stay main-side', async t => {
  const calls = []; let verifies = 0, accesses = 0;
  const b = fixture(t, async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/manifest.json')) return reply(manifest);
    if (url.endsWith('/verify')) { verifies++; return reply({ success: true, user: { id: 'test' }, token: 'renewed-secret' }); }
    if (url.includes('/addon-access/')) { accesses++; return reply({ token: 'addon-secret', expiresIn: 300 }); }
    return reply({ tracks: [] });
  });
  await b.call('configure', ['https://addon.example/config']);
  await b.acceptSession('browser-secret');
  await Promise.all([b.call('search', ['one']), b.call('search', ['two'])]);
  assert.equal(verifies, 1); assert.equal(accesses, 1);
  const search = calls.filter(c => c.url.includes('/search?'));
  assert.equal(search.length, 2);
  for (const c of search) { assert.equal(c.options.headers['X-Eclipse-Access'], 'addon-secret'); assert.equal(c.options.headers.Authorization, undefined); assert.equal(c.options.redirect, 'error'); }
  assert.equal(calls.find(c => c.url.endsWith('/verify')).options.headers.Authorization, 'Bearer browser-secret');
  assert.equal(JSON.stringify(b.status()).includes('secret'), false);
  assert.equal(fs.statSync(b.file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(b.file)).session, 'renewed-secret');
  assert.deepEqual(await b.mediaHeaders('https://cdn.example/audio'), {});
  assert.equal((await b.mediaHeaders('https://addon.example/media'))['X-Eclipse-Access'], 'addon-secret');
  await b.call('logout'); assert.equal(b.session, ''); assert.equal(b.access, null);
});
test('encrypted storage and denied requests do not leak authentication responses', async t => {
  const b = fixture(t, async () => new Response('server-secret', { status: 403 }));
  await assert.rejects(b.acceptSession('browser-secret'), e => !e.message.includes('server-secret') && /denied/.test(e.message));
  b.safeStorage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from('ciphertext'), decryptString: () => 'secret' };
  b.session = 'secret'; b.save(); const j = JSON.parse(fs.readFileSync(b.file)); assert.equal(j.encrypted, true); assert.equal(j.session, Buffer.from('ciphertext').toString('base64'));
});
test('logout during renewal cannot restore an old account', async t => {
  let finish; const b = fixture(t, async () => new Promise(resolve => { finish = () => resolve(reply({ success: true, user: {}, token: 'rotated' })); }));
  b.session = 'old'; const pending = b.accessToken(); await b.call('logout'); finish();
  await assert.rejects(pending, /account changed/); assert.equal(b.session, '');
});
test('quality must be declared by the provider', async t => {
  const b = fixture(t, async () => reply(manifest)); b.config.base = 'https://addon.example';
  await assert.rejects(b.call('quality', ['invented']), /not offered/);
  await b.call('quality', ['HIGH']); assert.equal(b.status().quality, 'HIGH');
});
test('range parser handles open, suffix and invalid requests', () => {
  assert.deepEqual(parseRange(undefined, 100), [0, 99]); assert.deepEqual(parseRange('bytes=20-', 100), [20, 99]);
  assert.deepEqual(parseRange('bytes=-10', 100), [90, 99]); assert.deepEqual(parseRange('bytes=2-200', 100), [2, 99]);
  for (const r of ['bytes=100-', 'bytes=20-10', 'bytes=-', 'bytes=0-1,2-3', 'bytes=-0']) assert.equal(parseRange(r, 100), null);
});
test('cached audio responds with correct range bytes and HEAD metadata', async t => {
  const b = fixture(t); const file = path.join(b.cache, 'audio.flac'); fs.writeFileSync(file, '0123456789');
  b.media.set('ticket', { file, mime: 'audio/flac' });
  const server = http.createServer((req, res) => b.serve(req, res, req.url.slice(1))); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/eclipse-media/ticket`;
  const r = await fetch(url, { headers: { Range: 'bytes=3-6' } }); assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 3-6/10'); assert.equal(await r.text(), '3456');
  const head = await fetch(url, { method: 'HEAD' }); assert.equal(head.headers.get('content-length'), '10'); assert.equal(await head.text(), '');
  const bad = await fetch(url, { headers: { Range: 'bytes=10-' } }); assert.equal(bad.status, 416);
});
test('HLS rewrites relative segments, nested playlists and key URIs', () => {
  const seen = [], relay = url => { seen.push(url); return 'http://127.0.0.1/opaque/' + seen.length; };
  const out = rewriteManifest('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example/key"\n../seg/one.m4s?x=1\n', 'https://cdn.example/album/audio.m3u8', relay);
  assert.deepEqual(seen, ['https://cdn.example/album/init.mp4', 'https://keys.example/key', 'https://cdn.example/seg/one.m4s?x=1']);
  assert.ok(!out.includes('cdn.example')); assert.match(out, /URI="http:\/\/127/);
});
test('DASH preserves templates and resolves nested BaseURL securely', () => {
  const seen = [];
  const out = rewriteManifest('<MPD><Period><BaseURL>audio/</BaseURL><AdaptationSet><SegmentTemplate media="chunk-$Number%05d$.m4s" initialization="init.mp4"/></AdaptationSet></Period></MPD>', 'https://cdn.example/root/file.mpd', url => { seen.push(url); return 'http://127.0.0.1/' + seen.length; });
  assert.ok(seen.includes('https://cdn.example/root/audio/chunk-$Number%05d$.m4s')); assert.ok(seen.includes('https://cdn.example/root/audio/init.mp4')); assert.ok(!out.includes('cdn.example'));
  assert.throws(() => rewriteManifest('<!DOCTYPE MPD><MPD/>', 'https://x.example/a', x => x));
  assert.throws(() => rewriteManifest('<MPD><ContentProtection/></MPD>', 'https://x.example/a', x => x));
});
test('renderer maps album metadata, preserves IDs and seeks in milliseconds', async () => {
  class Audio { constructor() { this.paused = true; this.currentTime = 0; } addEventListener() {} pause() { this.paused = true; } play() { this.paused = false; return Promise.resolve(); } }
  const ctx = vm.createContext({ Audio, window: { desktop: {} }, YT: { on: true, svc: 'ec' }, S: {}, location: { origin: 'http://127.0.0.1:8888' } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../eclipse.js'), 'utf8'), ctx);
  const row = vm.runInContext(`ecRow({id:'abc:def',title:'Song',duration:384}, 'track', {title:'Album', artist:'Creed',artworkURL:'https://image.example/a'})`, ctx);
  assert.equal(row.uri, 'eclipse:track:abc:def'); assert.equal(row.dur, 384000); assert.equal(row.artist, 'Creed'); assert.equal(row.album, 'Album');
  vm.runInContext(`EC.id='track'; ecAudio(); EC_LOCAL.seek(61500)`, ctx); assert.equal(vm.runInContext('EC.a.currentTime', ctx), 61.5);
  vm.runInContext(`EC.meta={name:'Song',artist:'Creed',album:'Album',dur:100000};EC.kbps=1234`, ctx);
  assert.equal(vm.runInContext('EC_LOCAL.state().kbps', ctx), 1234);
  vm.runInContext('EC.kbps=0', ctx); assert.equal(vm.runInContext('EC_LOCAL.state().kbps', ctx), 0);
});
test('gateway authenticates protected HLS resources without exposing tokens in playlists', async t => {
  const b = fixture(t, async (url, options) => {
    assert.equal(options.headers['X-Eclipse-Access'], 'addon-secret');
    assert.equal(options.headers.Authorization, undefined);
    if (url.includes('master.m3u8')) return new Response('#EXTM3U\n#EXTINF:1,\nsegment.aac\n#EXT-X-ENDLIST\n', { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } });
    return new Response(Buffer.from('audio-bytes'), { headers: { 'Content-Type': 'audio/aac' } });
  });
  b.config.base = 'https://addon.example/config'; b.session = 'account-secret'; b.access = { token: 'addon-secret', expires: Date.now() + 300000 };
  await b.gatewayReady;
  const url = b.relayURL('https://addon.example/proxy/master.m3u8');
  const text = await (await fetch(url)).text(); assert.equal(text.includes('secret'), false); assert.equal(text.includes('addon.example'), false);
  const segment = text.split('\n').find(l => l.startsWith('http'));
  assert.equal(await (await fetch(segment)).text(), 'audio-bytes');
});
test('a prepared DASH file decodes and a missing segment never enters the cache', async t => {
  const ffmpeg = process.env.SORANIX_TEST_FFMPEG;
  if (!ffmpeg) return t.skip('Set SORANIX_TEST_FFMPEG to run real FFmpeg integration');
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-dash-test-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=4', '-c:a', 'flac', '-f', 'dash', '-seg_duration', '1', path.join(dir, 'audio.mpd')]);
  let missing = false;
  const server = http.createServer((req, res) => {
    const file = path.join(dir, path.basename(req.url.split('?')[0]));
    if ((missing && file.includes('chunk')) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', file.endsWith('.mpd') ? 'application/dash+xml' : 'application/octet-stream'); fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const b = fixture(t, (url, options) => fetch(`http://127.0.0.1:${server.address().port}${new URL(url).pathname}`, options)); b.ffmpeg = ffmpeg;
  b.request = async () => ({ url: 'https://cdn.example/audio.mpd', manifest: 'dash', codec: 'flac' });
  const good = await b.prepare('good'); assert.ok(good.path.startsWith('/eclipse-media/')); assert.equal(good.sampleRate, 44100); assert.ok(Math.abs(good.duration - 4) < 0.01);
  const m = [...b.media.values()][0]; assert.equal(good.kbps, Math.round(fs.statSync(m.file).size * 8 / good.duration / 1000)); execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', m.file, '-f', 'null', '-']);
  assert.equal(b.relays.size, 0);
  missing = true; await assert.rejects(b.prepare('bad'), /preparation failed/); assert.equal(b.media.size, 1); assert.equal(b.pending.size, 0); assert.equal(b.relays.size, 0);
});
test('bitrate metadata distinguishes compressed averages from PCM rates and quality labels', () => {
  const { averageKbps, reportedKbps } = require('../eclipse-backend');
  assert.equal(averageKbps(1250000, 10), 1000);
  for (const args of [[0, 10], [100, 0], [NaN, 10], [100, Infinity]]) assert.equal(averageKbps(...args), 0);
  assert.equal(reportedKbps({ quality: '320kbps AAC' }), 320);
  assert.equal(reportedKbps({ quality: 'AAC 96 kbit/s' }), 96);
  assert.equal(reportedKbps({ quality: '24-bit / 96 kHz FLAC' }), 0);
  assert.equal(reportedKbps({ bitrate: 320000 }), 320);
});
function flacHeader() {
  const header = Buffer.alloc(42); header.write('fLaC'); header[4] = 0x80; header.writeUIntBE(34, 5, 3);
  header.writeBigUInt64BE((44100n << 44n) | (1n << 41n) | (15n << 36n) | 441000n, 18);
  return header;
}
test('direct FLAC derives bitrate from full Content-Range size, not the probe length', async t => {
  const b = fixture(t, async () => new Response(flacHeader(), { status: 206, headers: { 'Content-Type': 'audio/flac', 'Content-Range': 'bytes 0-41/1250000', 'Content-Length': '42' } }));
  b.request = async () => ({ url: 'https://cdn.example/audio.flac', codec: 'flac' });
  const info = await b.prepare('direct'); assert.equal(info.duration, 10); assert.equal(info.kbps, 1000);
});
test('AAC keeps its source bitrate after remuxing to a larger temporary FLAC', async t => {
  const b = fixture(t, async () => new Response('#EXTM3U\n', { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } }));
  b.request = async () => ({ url: 'https://cdn.example/audio.m3u8', manifest: 'hls', codec: 'aac', quality: '320kbps AAC' });
  b.remux = async (_url, file) => { const bytes = Buffer.alloc(1250000); flacHeader().copy(bytes); fs.writeFileSync(file, bytes); };
  const info = await b.prepare('aac'); assert.equal(info.duration, 10); assert.equal(info.kbps, 320);
});
