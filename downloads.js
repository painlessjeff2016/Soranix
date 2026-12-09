/* Download songs (right-click a song > Download, My lists > Download, Import playlist > Download):
   songs are saved as audio files (M4A or MP3) with their title, artist, album, track number and
   cover written in, and a .m3u8 playlist next to them if you like.

   Two free programs do the work, run from here (never from the page):
   - yt-dlp (Unlicense) gets a song's audio from YouTube Music,
   - ffmpeg (GPL) writes the tags and the cover, and makes MP3s.
   Neither comes with Soranix: the first Download fetches them once from their official GitHub
   releases (yt-dlp/yt-dlp and yt-dlp/FFmpeg-Builds), checks each against the SHA-256 published in
   the same release, and keeps them in Soranix's own folder (tools). An ffmpeg already installed on
   the computer is used instead when there is one. yt-dlp can be updated from the Download window
   (it needs updating whenever YouTube changes something).

   SoundCloud songs are downloaded from SoundCloud itself (their soundcloud.com page), everything
   else from YouTube Music. When the artist allows downloads, SoundCloud's original file (WAV,
   FLAC, MP3...) is taken and kept as it is (Settings in the Download window: Original files).

   Only YouTube video ids (11 letters, digits, - and _) and soundcloud.com song pages reach yt-dlp,
   and every program gets its arguments as a list (no shell), so nothing in a song's name can run
   as a command. */
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');

module.exports = function setupDownloads({ ipcMain, app, shell, getWin, scLogin = async () => null }) {
  const IS_WIN = process.platform === 'win32', IS_MAC = process.platform === 'darwin';
  const TOOLS = path.join(app.getPath('userData'), 'tools');
  const SET_FILE = path.join(app.getPath('userData'), 'downloads.json');
  const bin = n => path.join(TOOLS, n + (IS_WIN ? '.exe' : ''));
  const UA = { 'User-Agent': 'Soranix-Downloads' };
  const YT_REL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
  const YT_ASSET = IS_WIN ? 'yt-dlp.exe' : IS_MAC ? 'yt-dlp_macos' : 'yt-dlp_linux';
  const FF_REL = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/';
  // (there's no official macOS build there: on a Mac, ffmpeg from Homebrew is used)
  const FF_ASSET = IS_WIN ? 'ffmpeg-master-latest-win64-gpl.zip' : IS_MAC ? null : 'ffmpeg-master-latest-linux64-gpl.tar.xz';
  const send = m => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send('dl-event', m); };

  // ---------------------------------------------------------------- settings
  const DEF = { folder: path.join(app.getPath('music'), 'Soranix'), format: 'm4a', m3u: true, original: true };
  let SET = { ...DEF };
  try { Object.assign(SET, JSON.parse(fs.readFileSync(SET_FILE, 'utf8'))); } catch {}
  const saveSet = () => { try { fs.writeFileSync(SET_FILE, JSON.stringify(SET)); } catch {} };

  // ---------------------------------------------------------------- running a program
  // run(file, args, onLine): resolves { code, out, err }; each stdout / stderr line goes to onLine
  const kids = new Set();
  function run(file, args, onLine, owner) {
    return new Promise((resolve, reject) => {
      let p;
      try { p = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return reject(e); }
      kids.add(p); owner?.kids.add(p);
      let out = '', err = '', bufO = '', bufE = '';
      const lines = (buf, chunk, keep) => {
        buf += chunk; const parts = buf.split(/\r?\n|\r/); const rest = parts.pop();
        for (const l of parts) { keep(l); if (onLine) try { onLine(l); } catch {} }
        return rest;
      };
      p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
      p.stdout.on('data', c => { bufO = lines(bufO, c, l => { out += l + '\n'; }); });
      p.stderr.on('data', c => { bufE = lines(bufE, c, l => { if (err.length < 20000) err += l + '\n'; }); });
      p.on('error', e => { kids.delete(p); owner?.kids.delete(p); reject(e); });
      p.on('close', code => { kids.delete(p); owner?.kids.delete(p); out += bufO; err += bufE; resolve({ code, out, err, killed: p.killed }); });
    });
  }

  // ---------------------------------------------------------------- the tools
  let ffPath = null;
  async function findFfmpeg() {
    if (ffPath && fs.existsSync(ffPath)) return ffPath;
    ffPath = null;
    if (fs.existsSync(bin('ffmpeg'))) return (ffPath = bin('ffmpeg'));
    // one already on the computer (PATH, or Homebrew's folders on a Mac)
    for (const c of ['ffmpeg', ...(IS_MAC ? ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'] : [])]) {
      try { const r = await run(c, ['-hide_banner', '-version']); if (r.code === 0 && /ffmpeg version/i.test(r.out)) return (ffPath = c); } catch {}
    }
    return null;
  }
  async function ytdlpVersion() {
    if (!fs.existsSync(bin('yt-dlp'))) return '';
    try { const r = await run(bin('yt-dlp'), ['--version']); return r.code === 0 ? r.out.trim().split('\n')[0] : ''; } catch { return ''; }
  }
  async function status() {
    const ff = await findFfmpeg();
    return {
      settings: { ...SET }, ytdlp: await ytdlpVersion(), ffmpeg: !!ff, ffmpegOwn: ff === bin('ffmpeg'),
      // what the first Download fetches (MB, roughly)
      need: { ytdlp: fs.existsSync(bin('yt-dlp')) ? 0 : (IS_WIN ? 23 : 40), ffmpeg: ff ? 0 : FF_ASSET ? (IS_WIN ? 200 : 65) : -1 },
    };
  }
  // a release file, checked against the SHA-256 listed in the release's own checksum file
  async function fetchChecked(base, asset, sumsName, dest, label) {
    const sums = await fetch(base + sumsName, { headers: UA });
    if (!sums.ok) throw new Error(`could not read ${label}'s fingerprints (${sums.status})`);
    const line = (await sums.text()).split('\n').find(l => l.trim().split(/\s+/).pop()?.replace(/^\*/, '') === asset);
    const expect = (line || '').trim().split(/\s+/)[0].toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expect)) throw new Error(`${label}'s release lists no fingerprint for ${asset}`);
    const r = await fetch(base + asset, { headers: UA });
    if (!r.ok || !r.body) throw new Error(`could not download ${label} (${r.status})`);
    const hash = crypto.createHash('sha256'), out = fs.createWriteStream(dest);
    const total = +r.headers.get('content-length') || 0;
    let got = 0, last = -1;
    for await (const chunk of r.body) {
      hash.update(chunk); got += chunk.length;
      if (!out.write(chunk)) await new Promise(res => out.once('drain', res));
      const pct = total ? Math.floor(got * 100 / total) : 0;
      if (pct !== last) { last = pct; send({ type: 'tool', name: label, pct, mb: Math.round(got / 1048576) }); }
    }
    await new Promise((res, rej) => out.end(e => (e ? rej(e) : res())));
    if (hash.digest('hex') !== expect) { fs.rmSync(dest, { force: true }); throw new Error(`${label} didn't match its published fingerprint, so it wasn't kept`); }
  }
  let installing = null;
  function install(force) {
    if (!installing) installing = (async () => {
      fs.mkdirSync(TOOLS, { recursive: true });
      if (force !== 'ffmpeg' && (force === 'ytdlp' || !fs.existsSync(bin('yt-dlp')))) {
        const tmp = bin('yt-dlp') + '.new';
        await fetchChecked(YT_REL, YT_ASSET, 'SHA2-256SUMS', tmp, 'yt-dlp');
        if (!IS_WIN) fs.chmodSync(tmp, 0o755);
        fs.renameSync(tmp, bin('yt-dlp'));
      }
      if (!await findFfmpeg()) {
        if (!FF_ASSET) throw new Error('ffmpeg is needed: install it with Homebrew (brew install ffmpeg), then try again');
        const work = fs.mkdtempSync(path.join(TOOLS, 'ff-'));
        try {
          const arc = path.join(work, FF_ASSET);
          await fetchChecked(FF_REL, FF_ASSET, 'checksums.sha256', arc, 'ffmpeg');
          send({ type: 'tool', name: 'ffmpeg', pct: 100, unpack: true });
          // Windows 10 and 11 come with tar, which also opens .zip files
          const tar = IS_WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
          const r = await run(tar, IS_WIN ? ['-xf', arc, '-C', work] : ['-xJf', arc, '-C', work]);
          if (r.code !== 0) throw new Error('could not unpack ffmpeg: ' + r.err.trim().split('\n').pop());
          const inner = path.join(work, FF_ASSET.replace(/\.(zip|tar\.xz)$/, ''), 'bin', IS_WIN ? 'ffmpeg.exe' : 'ffmpeg');
          if (!fs.existsSync(inner)) throw new Error('the ffmpeg download had no ffmpeg in it');
          fs.copyFileSync(inner, bin('ffmpeg'));
          if (!IS_WIN) fs.chmodSync(bin('ffmpeg'), 0o755);
          ffPath = null;
        } finally { fs.rmSync(work, { recursive: true, force: true }); }
      }
      return status();
    })().finally(() => { installing = null; });
    return installing;
  }

  // ---------------------------------------------------------------- file names
  const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
  const safeName = s => {
    let n = String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
    if (n.length > 150) n = n.slice(0, 150).trim();
    return !n ? 'Untitled' : RESERVED.test(n) ? '_' + n : n;
  };
  const isUnder = (child, parent) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

  // ---------------------------------------------------------------- one song
  const lastError = text => {
    const l = String(text).split('\n').map(x => x.trim()).filter(Boolean);
    return (l.filter(x => /^ERROR:/.test(x)).pop() || l.pop() || 'it failed').replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]{11}:\s*)?/, '').slice(0, 300);
  };
  async function getCover(url, dest) {
    if (!/^https:\/\//i.test(String(url || ''))) return false;
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return false;
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length < 500 || b.length > 15 * 1048576) return false;
      fs.writeFileSync(dest, b); return true;
    } catch { return false; }
  }
  // SoundCloud: the artist's own file when they allow downloads (yt-dlp's "download" format) comes
  // in whatever they uploaded (WAV, FLAC, AIFF, MP3...) and is kept as it is
  const ORIGINAL_EXTS = ['flac', 'wav', 'aiff', 'aif', 'mp3', 'm4a', 'ogg', 'opus'];
  const TAGGABLE = new Set(['mp3', 'm4a', 'flac']);
  // Your SoundCloud login goes to yt-dlp in a cookie file (never on its command line, where other
  // programs could read it), only for SoundCloud songs, in a folder of its own that's deleted
  // when the download ends.
  async function scCookieFile(job) {
    if (job.scCookies !== undefined) return job.scCookies;
    job.scCookies = null;
    const tok = await scLogin().catch(() => null);
    if (!tok || !/^[\w.\-~+/=]+$/.test(tok)) return null;
    job.scDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-sc-'));
    const f = path.join(job.scDir, 'cookies.txt');
    fs.writeFileSync(f, '# Netscape HTTP Cookie File\n.soundcloud.com\tTRUE\t/\tTRUE\t' + (Math.floor(Date.now() / 1000) + 86400) + '\toauth_token\t' + tok + '\n', { mode: 0o600 });
    return (job.scCookies = f);
  }
  async function oneSong(job, it, i) {
    const say = m => send({ type: 'song', job: job.id, i, ...m });
    const ext = job.format === 'mp3' ? 'mp3' : 'm4a';
    const base = safeName(`${it.artist || 'Unknown artist'} - ${it.title || it.id || 'Untitled'}`);
    const page = it.sc || 'https://www.youtube.com/watch?v=' + it.id;
    const original = !!(it.sc && job.original);
    // already in the folder (with an original file: in any of the kinds it can be)
    const there = (original ? [ext, ...ORIGINAL_EXTS] : [ext]).map(e => base + '.' + e).find(f => fs.existsSync(path.join(job.dir, f)));
    if (there) { job.files[i] = { file: there, it }; return say({ state: 'exists', file: there }); }
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'soranix-dl-'));
    try {
      say({ state: 'downloading', pct: 0 });
      // SoundCloud sends MP3 (128 kbps) or Opus; AAC where it has it. The best of those, so an
      // M4A / MP3 that matches is kept as it is instead of being converted a second time.
      const fmt = it.sc ? (original ? 'download/' : '') + 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio'
        : ext === 'm4a' ? 'bestaudio[ext=m4a]/bestaudio' : 'bestaudio';
      const args = ['--ignore-config', '--no-playlist', '--no-warnings', '--no-mtime', '--no-part', '-f', fmt,
        '-o', path.join(work, 'a.%(ext)s'), '--no-simulate',
        '--print', 'after_move:SXJ %(.{filepath,format_id,format_note,abr,ext,genre,upload_date})j',
        '--progress', '--newline', '--progress-template', 'download:SXP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
        ...(job.ff && job.ff !== 'ffmpeg' ? ['--ffmpeg-location', job.ff] : []),
        ...(original && await scCookieFile(job) ? ['--cookies', job.scCookies] : []),
        page];
      let lastPct = -1, r, info = null;
      // (SoundCloud's "too many requests": one wait and one more try, not a hammering)
      for (let tries = 0; ; tries++) {
        info = null;
        r = await run(bin('yt-dlp'), args, l => {
          if (l.startsWith('SXJ ')) { try { info = JSON.parse(l.slice(4)); } catch {} return; }
          const m = l.match(/^SXP (\d+) (\S+) (\S+)/); if (!m) return;
          const total = +m[2] || +m[3] || 0, pct = total ? Math.min(99, Math.floor(+m[1] * 100 / total)) : 0;
          if (pct !== lastPct) { lastPct = pct; say({ state: 'downloading', pct }); }
        }, job);
        if (job.cancelled) throw new Error('cancelled');
        if (r.code === 0 || tries || !/\b429\b|too many requests/i.test(r.err + r.out)) break;
        say({ state: 'waiting', note: 'SoundCloud asked to slow down' });
        for (let k = 0; k < 30 && !job.cancelled; k++) await new Promise(res => setTimeout(res, 1000));
        if (job.cancelled) throw new Error('cancelled');
        say({ state: 'downloading', pct: 0 }); lastPct = -1;
      }
      const src = info?.filepath && fs.existsSync(info.filepath) ? info.filepath : null;
      if (r.code !== 0 || !src) throw new Error(lastError(r.err || r.out));
      // a Go+ song's 30-second preview is not the song: refused, never saved as if it were
      if (/preview/i.test(`${info.format_id || ''} ${info.format_note || ''}`)) throw new Error('SoundCloud only gives a 30-second preview of this song (Go+)');
      const srcExt = path.extname(src).slice(1).toLowerCase();
      const isOriginal = info.format_id === 'download';
      const outExt = isOriginal ? srcExt : ext;
      const name = base + '.' + outExt;
      const note = (isOriginal ? 'original ' + srcExt.toUpperCase() : info.abr ? `${Math.round(info.abr)} kbps${srcExt === outExt || (srcExt === 'mp4' && outExt === 'm4a') ? '' : ' (converted)'}` : '')
        + (!isOriginal && original && it.orig && !job.scCookies ? '; the original file needs you signed in to SoundCloud' : '');
      fs.mkdirSync(job.dir, { recursive: true });
      if (isOriginal && !TAGGABLE.has(srcExt)) {
        // WAV, AIFF...: the artist's file exactly as they uploaded it
        fs.copyFileSync(src, path.join(job.dir, name));
        job.files[i] = { file: name, it };
        return say({ state: 'done', file: name, note });
      }
      say({ state: 'tagging' });
      const cover = path.join(work, 'cover.img');
      const hasCover = await getCover(it.cover, cover)
        || (it.sc && /-original\./.test(it.cover) && await getCover(it.cover.replace('-original.', '-t500x500.'), cover))
        || (!it.sc && (await getCover(`https://i.ytimg.com/vi/${it.id}/maxresdefault.jpg`, cover) || await getCover(`https://i.ytimg.com/vi/${it.id}/hqdefault.jpg`, cover)));
      const year = it.year || String(info.upload_date || '').slice(0, 4);
      const meta = [['title', it.title], ['artist', it.artist], ['album_artist', it.albumArtist || it.artist], ['album', it.album || job.name || ''],
        ['track', it.n ? String(it.n) : ''], ['genre', it.genre || info.genre || ''], ['date', /^\d{4}$/.test(year) ? year : ''],
        ['comment', it.sc || 'https://music.youtube.com/watch?v=' + it.id]]
        .filter(([, v]) => v).flatMap(([k, v]) => ['-metadata', `${k}=${String(v).slice(0, 500)}`]);
      // the sound is copied as it is whenever it's already in the kind asked for
      const same = srcExt === outExt || (outExt === 'm4a' && srcExt === 'mp4');
      const out = path.join(work, 'out.' + outExt);
      const fa = ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, ...(hasCover ? ['-i', cover] : []), '-map', '0:a:0',
        ...(hasCover ? ['-map', '1:v:0', '-c:v', 'mjpeg', '-q:v', '3', '-filter:v', "crop='min(iw,ih)':'min(iw,ih)',scale=600:600", '-disposition:v:0', 'attached_pic'] : []),
        ...(same ? ['-c:a', 'copy'] : outExt === 'mp3' ? ['-c:a', 'libmp3lame', '-q:a', '0'] : ['-c:a', 'aac', '-b:a', '256k']),
        ...(outExt === 'mp3' ? ['-id3v2_version', '3'] : []), ...(outExt === 'm4a' ? ['-movflags', '+faststart'] : []), ...meta, out];
      const f = await run(job.ff, fa, null, job);
      if (job.cancelled) throw new Error('cancelled');
      if (f.code !== 0 || !fs.existsSync(out)) throw new Error('ffmpeg: ' + lastError(f.err));
      fs.copyFileSync(out, path.join(job.dir, name));
      job.files[i] = { file: name, it };
      say({ state: 'done', file: name, note });
    } catch (e) {
      say({ state: job.cancelled ? 'cancelled' : 'error', error: String(e?.message || e) });
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  }

  // ---------------------------------------------------------------- a download (a list of songs)
  const jobs = new Map();
  async function runJob(job) {
    let next = 0;
    const worker = async () => {
      while (!job.cancelled && next < job.items.length) { const i = next++; await oneSong(job, job.items[i], i); }
    };
    await Promise.all([worker(), worker()]);   // two songs at a time
    for (let i = next; i < job.items.length; i++) send({ type: 'song', job: job.id, i, state: 'cancelled' });
    // the .m3u8 playlist: every song of the list that's in the folder, in the list's order
    let m3u = '';
    if (job.m3u && job.name && !job.cancelled) {
      const done = job.files.filter(Boolean);
      if (done.length) {
        m3u = safeName(job.name) + '.m3u8';
        const body = '#EXTM3U\n' + done.map(({ file, it }) => `#EXTINF:${Math.round((it.dur || 0) / 1000) || -1},${it.artist} - ${it.title}\n${file}`).join('\n') + '\n';
        try { fs.writeFileSync(path.join(job.dir, m3u), body, 'utf8'); } catch { m3u = ''; }
      }
    }
    if (job.scDir) fs.rmSync(job.scDir, { recursive: true, force: true });
    jobs.delete(job.id);
    send({ type: 'end', job: job.id, cancelled: !!job.cancelled, dir: job.dir, m3u });
  }
  let jobN = 0;
  async function start(d) {
    const ff = await findFfmpeg();
    if (!fs.existsSync(bin('yt-dlp')) || !ff) throw new Error('yt-dlp and ffmpeg are not ready yet');
    const s = v => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
    // a YouTube video id, or a SoundCloud song's page
    const SC_PAGE = /^https:\/\/soundcloud\.com\/[\w%.~-]+\/[\w%.~-]+(\/s-[\w-]+)?$/;
    const items = (Array.isArray(d?.items) ? d.items : []).filter(x => /^[\w-]{11}$/.test(String(x?.id || '')) || SC_PAGE.test(String(x?.sc || ''))).slice(0, 5000).map(x => ({
      id: /^[\w-]{11}$/.test(String(x.id || '')) ? String(x.id) : '', sc: SC_PAGE.test(String(x.sc || '')) ? String(x.sc) : '', title: s(x.title), artist: s(x.artist), albumArtist: s(x.albumArtist), album: s(x.album), n: Math.max(0, Math.floor(+x.n || 0)),
      dur: Math.max(0, +x.dur || 0), cover: /^https:\/\//i.test(String(x.cover || '')) ? String(x.cover).slice(0, 2000) : '',
      genre: s(x.genre).slice(0, 80), year: /^\d{4}$/.test(String(x.year || '')) ? String(x.year) : '', orig: !!x.orig,
    }));
    if (!items.length) throw new Error('no songs to download');
    const name = s(d?.name);
    const root = SET.folder;
    const dir = name ? path.join(root, safeName(name)) : root;
    fs.mkdirSync(dir, { recursive: true });
    const job = { id: ++jobN, items, name, dir, ff, format: SET.format, m3u: !!SET.m3u, original: SET.original !== false, files: [], cancelled: false, kids: new Set() };
    jobs.set(job.id, job);
    setImmediate(() => runJob(job));
    return { job: job.id, dir };
  }

  ipcMain.handle('dl', async (_e, fn, arg) => {
    if (fn === 'status') return status();
    if (fn === 'install') return install(['ytdlp', 'ffmpeg'].includes(arg) ? arg : '');
    if (fn === 'set') {
      if (arg && (arg.format === 'm4a' || arg.format === 'mp3')) SET.format = arg.format;
      if (arg && typeof arg.m3u === 'boolean') SET.m3u = arg.m3u;
      if (arg && typeof arg.original === 'boolean') SET.original = arg.original;
      saveSet(); return { ...SET };
    }
    if (fn === 'pick-folder') {
      const { dialog } = require('electron');
      const w = getWin();
      const r = await dialog.showOpenDialog(w && !w.isDestroyed() ? w : undefined, { title: 'Download songs to', defaultPath: SET.folder, properties: ['openDirectory', 'createDirectory'] });
      if (!r.canceled && r.filePaths[0]) { SET.folder = r.filePaths[0]; saveSet(); }
      return { ...SET };
    }
    // opens the download folder, or a folder inside it (a playlist's)
    if (fn === 'open') {
      const p = path.resolve(String(arg || SET.folder));
      if (p !== path.resolve(SET.folder) && !isUnder(p, path.resolve(SET.folder))) throw new Error('not a download folder');
      fs.mkdirSync(p, { recursive: true });
      return shell.openPath(p);
    }
    if (fn === 'start') return start(arg);
    if (fn === 'cancel') {
      const job = jobs.get(+arg); if (!job) return false;
      job.cancelled = true;
      for (const k of job.kids) { try { k.kill(); } catch {} }
      return true;
    }
    throw new Error('unknown download call');
  });
  app.on('before-quit', () => {
    for (const k of kids) { try { k.kill(); } catch {} }
    for (const j of jobs.values()) if (j.scDir) { try { fs.rmSync(j.scDir, { recursive: true, force: true }); } catch {} }
  });
};
