/* Eclipse/Tido UI. All authentication and stream resolution happen in the main process. */
const EC = { status: null, a: null, id: '', meta: null, ended: false, loading: 0, request: 0, gap: null, cue: null, cueEpoch: 0, decodeTail: Promise.resolve() };
const ecOn = () => YT.on && YT.svc === 'ec';
const ecApi = (fn, ...args) => window.desktop.eclipse(fn, args);
function ecAudio() {
  if (EC.a) return EC.a;
  const a = EC.a = new Audio(); a.preload = 'auto'; a.crossOrigin = 'anonymous';
  a.addEventListener('ended', () => { EC.ended = true; ecAdvance(); });
  a.addEventListener('error', () => { if (EC.id) { libStatus('Tido audio failed. Retry the track or select another quality.'); S.paused = true; renderStatus(); } });
  return a;
}
const ecActiveAudio = () => EC.gap?.current ? EC.gap : ecAudio();
function ecGaplessAudio() {
  if (!EC.gap) {
    const context = window.__sxEq?.ctx || new AudioContext({ latencyHint: 'playback' });
    EC.gap = new EclipseGaplessPlayer(context, {
      connect: node => window.__sxEq?.attachNode ? window.__sxEq.attachNode(node) : node.connect(context.destination),
      onTrack: ecGaplessTrack,
      onEnded: () => { EC.ended = true; ecAdvance(); },
    });
  }
  return EC.gap;
}
function ecCancelNext() {
  EC.cueEpoch++; EC.cue?.controller.abort(); EC.cue = null; EC.gap?.setNext(null);
}
function ecNextKey() {
  return JSON.stringify([EC.id, S.plCur, S.shuffle, S.repeat, EC.status?.quality, QU.items.map(t => t.uri), S.now.map(t => t.uri)]);
}
function ecNextPlan() {
  if (S.repeat === 2) return { row: EC.meta, repeat: true };
  if (QU.items.length) return { row: QU.items[0], queue: true };
  if (S.shuffle && S.now.length) { const index = Math.floor(Math.random() * S.now.length); return { row: S.now[index], index }; }
  let index = S.plCur + 1;
  if (EC.meta?.uri && YT.queuedId !== EC.id && S.now[S.plCur]?.uri !== EC.meta.uri) {
    const moved = S.now.findIndex(row => row.uri === EC.meta.uri);
    index = moved >= 0 ? moved + 1 : S.plCur; // Removing the playing row shifts its successor into its place.
  }
  if (S.now[index]) return { row: S.now[index], index };
  if (S.repeat === 1 && S.now.length) return { row: S.now[0], index: 0 };
  return null;
}
async function ecDecode(row, signal) {
  const preference = EC.status?.quality;
  const info = await ecApi('prepare', row.id);
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const gap = ecGaplessAudio(), duration = info.duration || row.dur / 1000, channels = info.channels || 2;
  // Bound the two decoded buffers. Large/unknown recordings retain ordinary playback.
  const limit = 192 * 1024 * 1024;
  if (!duration || duration * channels * gap.context.sampleRate * 4 > limit) return { info, buffer: null, preference };
  const response = await fetch(location.origin + info.path, { signal });
  if (!response.ok) throw new Error('Tido audio could not be loaded.');
  const reader = response.body.getReader(), parts = []; let size = 0;
  for (;;) {
    const next = await reader.read(); if (next.done) break;
    size += next.value.byteLength;
    if (size > 128 * 1024 * 1024) { await reader.cancel(); return { info, buffer: null, preference }; }
    parts.push(next.value);
  }
  // Decoding is serialized: rapidly skipping cannot queue many large decodes.
  const work = EC.decodeTail.catch(() => {}).then(async () => {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const encoded = new Uint8Array(size); let at = 0;
    for (const part of parts) { encoded.set(part, at); at += part.length; }
    parts.length = 0;
    const buffer = await gap.context.decodeAudioData(encoded.buffer);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return { info, buffer: buffer.length * buffer.numberOfChannels * 4 <= limit ? buffer : null, preference };
  });
  EC.decodeTail = work.then(() => {}, () => {});
  return work;
}
function ecGaplessTrack(entry) {
  const busy = EC.refreshing; EC.refreshing = true;
  const plan = entry.plan || {};
  if (plan.queue && QU.items[0]?.uri === entry.row.uri) { QU.items.shift(); saveQueue(); renderQueue(); }
  if (plan.index !== undefined) S.plCur = plan.index;
  YT.queuedId = plan.queue ? entry.row.id : null; YT.queuedItem = plan.queue ? entry.row : null;
  EC.id = entry.row.id; EC.meta = entry.row; EC.sampleRate = entry.info.sampleRate; EC.kbps = entry.info.kbps || 0; S.kbps = EC.kbps;
  EC.ended = false; YT.st = null; YT.advancing = Date.now();
  if (EC.cue?.row.uri === entry.row.uri) { EC.cue.controller.abort(); EC.cue = null; }
  libStatus('Playing · ' + entry.info.quality + ' · gapless');
  // The next source is already playing. Refresh metadata without waiting for the poll.
  const active = EC.id;
  Promise.resolve(ytPlayer.getCurrentState()).then(state => { if (state && active === EC.id) onState(state); });
  EC.refreshing = busy; queueMicrotask(ecRefreshNext);
}
function ecAdvance() {
  if (!ecOn() || !EC.ended) return;
  // End-of-list repeat/queue/shuffle handling stays in the shared player.
  if (S.repeat === 2) { EC_LOCAL.seek(0); EC_LOCAL.play(); return; }
  ytPlayer.nextTrack();
}
function ecRefreshNext() {
  if (!ecOn() || !EC.gap?.current || EC.ended || EC.refreshing) return;
  EC.refreshing = true;
  try {
    EC.gap.sync();
    const key = ecNextKey();
    if (EC.cue?.key === key) return;
    ecCancelNext();
    const plan = ecNextPlan();
    if (!plan?.row || svcOfRow(plan.row) !== 'ec') return;
    const epoch = EC.cueEpoch, controller = new AbortController();
    const cue = EC.cue = { key, row: plan.row, plan, controller };
    // Repeat-one can reuse the current decoded samples.
    cue.promise = plan.row.uri === EC.meta.uri && EC.gap.current.preference === EC.status?.quality ? Promise.resolve({ buffer: EC.gap.current.buffer, info: EC.gap.current.info, preference: EC.gap.current.preference }) : ecDecode(plan.row, controller.signal);
    cue.promise.then(prepared => {
      if (epoch !== EC.cueEpoch || EC.cue !== cue || key !== ecNextKey()) return;
      if (prepared.buffer) EC.gap.setNext({ ...prepared, row: plan.row, plan });
    }).catch(error => {
      if (error.name !== 'AbortError' && epoch === EC.cueEpoch) libStatus('Next track is not ready for gapless playback; playback will continue when available.');
    });
  } finally { EC.refreshing = false; }
}
const EC_LOCAL = {
  async hello() { EC.status = await ecApi('status'); return { hasPlayer: true, signedIn: EC.status.signedIn }; },
  state() {
    const a = ecActiveAudio(), m = EC.meta;
    if (!a || !EC.id || !m) return { id: '', ps: -1 };
    return { id: EC.id, ps: EC.ended ? 0 : a.paused ? 2 : 1, pos: Math.round(a.currentTime * 1000),
      dur: isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration * 1000) : m.dur,
      title: m.name, artist: m.artist, album: m.album, art: m.imgLarge ? [{ url: m.imgLarge, size: 640 }] : [],
      signedIn: !!EC.status?.signedIn, kbps: EC.kbps || 0, khz: EC.sampleRate ? EC.sampleRate / 1000 : 0 };
  },
  async load(id, startMs = 0) {
    const generation = ++EC.loading, a = ecAudio();
    const cue = EC.cue?.row.id === id ? EC.cue : null;
    // Preserve an already decoded next track before cancelling its scheduled source.
    const preparedNext = cue?.promise;
    EC.gap?.clear(); ecCancelNext(); EC.loadController?.abort();
    const controller = EC.loadController = new AbortController();
    a.pause(); EC.id = ''; EC.ended = false; YT.st = null;
    const row = (YT.queuedItem?.id === id ? YT.queuedItem : null) || S.now.find(x => x.id === id);
    if (!row) throw new Error('This Tido track is no longer in the playlist.');
    libStatus('Preparing Tido audio…');
    let prepared;
    try { prepared = preparedNext ? await preparedNext : await ecDecode(row, controller.signal); }
    catch (error) {
      if (generation !== EC.loading || controller.signal.aborted) return;
      // A decoder unsupported by Web Audio can still use the normal media element.
      prepared = { info: await ecApi('prepare', id), buffer: null };
    }
    const info = prepared.info;
    if (generation !== EC.loading || !ecOn()) return;
    EC.id = id; EC.meta = row; EC.sampleRate = info.sampleRate; EC.kbps = info.kbps || 0; S.kbps = EC.kbps;
    if (prepared.buffer) {
      const gap = ecGaplessAudio(); gap.volume = S.vol / 100;
      await gap.load({ ...prepared, row, offset: startMs / 1000, plan: YT.queuedId === id ? { queue: true } : {} });
      audioListen('page'); return;
    }
    if (YT.queuedId === id && QU.items[0]?.id === id) { QU.items.shift(); saveQueue(); renderQueue(); }
    a.src = location.origin + info.path; a.volume = Math.max(0, Math.min(1, S.vol / 100));
    if (startMs) a.addEventListener('loadedmetadata', () => { if (generation === EC.loading) a.currentTime = startMs / 1000; }, { once: true });
    audioListen('page'); if (typeof eqPush === 'function') eqPush();
    await a.play();
    YT.advancing = Date.now(); libStatus('Playing · ' + [info.quality, info.bitDepth && info.bitDepth + '-bit', info.sampleRate && info.sampleRate / 1000 + ' kHz'].filter(Boolean).join(' · ') + ' · standard playback');
  },
  play() { EC.ended = false; return ecActiveAudio().play(); },
  pause() { EC.loading++; EC.loadController?.abort(); ecActiveAudio().pause(); },
  seek(ms) { if (EC.id) { EC.ended = false; ecActiveAudio().currentTime = Math.max(0, Number(ms) || 0) / 1000; } },
  vol(v) { ecActiveAudio().volume = Math.max(0, Math.min(1, Number(v) / 100)); },
  next() {},
  prev() { if ((ecActiveAudio().currentTime || 0) > 3) return EC_LOCAL.seek(0); if (S.plCur > 0) return playIndex(S.plCur - 1); return EC_LOCAL.seek(0); },
};
function ecRoute(fn, args) {
  return Promise.resolve().then(() => {
    if (fn in EC_LOCAL) return EC_LOCAL[fn](...args);
    if (fn === 'stop') { EC.loading++; EC.loadController?.abort(); EC.gap?.clear(); ecCancelNext(); EC.a?.pause(); return; }
    throw new Error('This operation is unavailable for Eclipse/Tido.');
  });
}
const ecArtists = r => (Array.isArray(r.artists) ? r.artists : [r.artist || r.albumArtist || '']).map(a => typeof a === 'string' ? a : a.name || a.title || '').filter(Boolean);
function ecRow(r, type = 'track', parent = {}) {
  const artists = ecArtists(r).length ? ecArtists(r) : ecArtists(parent);
  const img = r.artworkURL || r.image || r.cover || parent.artworkURL || '';
  const name = r.title || r.name || 'Untitled';
  return { type, id: String(r.id), uri: 'eclipse:' + type + ':' + r.id, name, title: name,
    artist: artists.join(', '), artists: artists.map(name => ({ id: '', name })),
    album: typeof r.album === 'string' ? r.album : r.album?.title || (type === 'track' ? parent.title || '' : ''),
    dur: (Number(r.duration) || 0) * 1000, img, imgLarge: img, sub: artists.join(', '), year: r.year || '',
    track: r.trackNumber || 0 };
}
function ecTreeHead() {
  $('#treehead').innerHTML = `<div class="th-top"><span class="th-title">Eclipse / Tido</span>${thToggles()}</div>`;
  thTogglesWire(); $('#q').placeholder = 'Search Tido';
}
function ecRenderTree() {
  const nodes = [['grp', 'Tido catalogue'], ['ec:search', 'Search music'], ['ec:saved', 'Saved albums (this PC)'], ['ec:liked', 'Saved songs (this PC)'],
    ['grp', 'Eclipse account'], ['ec:configure', 'Configure Tido addon'], ['ec:tools', 'Playback tools (FFmpeg)'], ['ec:import', 'Use GrooveDL account on this PC'],
    ...(EC.status?.signedIn ? [['ec:quality', 'Audio quality: ' + EC.status.quality], ['ec:login', 'Sign in again on Eclipse'], ['ec:logout', 'Sign out of Eclipse']] : [['ec:login', 'Sign in to Eclipse']]), ...mixTreeNodes()];
  $('#tree').innerHTML = nodes.map(([id, name]) => id === 'grp' ? `<div class="node grp">${esc(name)}</div>`
    : `<div class="node${L.node === id ? ' sel' : ''}" data-id="${id}">${esc(name)}</div>`).join('');
}
async function ecRefreshStatus() {
  EC.status = await ecApi('status'); YT.signedIn = EC.status.signedIn;
  $('#acct').classList.toggle('on', YT.signedIn); $('#acct').title = YT.signedIn ? 'Eclipse connected' : 'Sign in to Eclipse from the library'; ecRenderTree();
}
async function ecOpenNode(id) {
  L.node = id; ecRenderTree();
  try {
    if (id === 'ec:tools') {
      const status = await window.desktop.dl('status');
      if (status.ffmpeg) return libStatus('FFmpeg is ready for Tido playback.');
      if (status.need.ffmpeg < 0) return libStatus('Install FFmpeg with your package manager, then restart Soranix.');
      if (!await winConfirm(`Download FFmpeg (about ${status.need.ffmpeg} MB) into Soranix's own tools folder? No system installation is needed.`, { title: 'PLAYBACK TOOLS', ok: 'Download' })) return;
      libStatus('Downloading and checking FFmpeg…');
      await window.desktop.dl('install', 'ffmpeg'); return libStatus('FFmpeg is ready. Choose a Tido track to play.');
    }
    if (id === 'ec:import') {
      if (!await winConfirm('Copy the Tido addon settings and Eclipse login from GrooveDL on this PC? GrooveDL keeps its own settings.', { title: 'USE GROOVEDL ACCOUNT', ok: 'Use account' })) return;
      await ecApi('importGrooveDL'); await ecRefreshStatus(); return ecOpenNode('ec:search');
    }
    if (id === 'ec:liked') return setView({ node: id, kind: 'track', title: 'Saved Tido songs', sub: 'Saved on this PC', rows: LS.get('eclipseSongs', []), empty: 'Right-click a Tido song to save it here.' });
    if (id === 'ec:configure') {
      const values = await winDialog({ title: 'TIDO ADDON', message: 'Paste the Tido addon base or manifest URL from Eclipse.',
        fields: [{ label: 'Addon URL', type: 'url', required: true }], ok: 'Save' });
      if (!values) return;
      await ecApi('configure', values[0]); await ecRefreshStatus(); return ecOpenNode('ec:search');
    }
    if (id === 'ec:login') {
      libStatus('Sign in on Eclipse’s website in the window that opened. Soranix will reconnect automatically.');
      await ecApi('browserSignin');
      EC.loading++; EC.loadController?.abort(); EC.gap?.clear(); ecCancelNext(); EC.a?.pause();
      EC.id = ''; EC.meta = null; YT.st = null; YT.last = null; S.track = null; renderStatus();
      await ecRefreshStatus(); return ecOpenNode('ec:search');
    }
    if (id === 'ec:logout') {
      if (!await winConfirm('Sign out of Eclipse on this PC?', { title: 'ECLIPSE', ok: 'Sign out' })) return;
      EC.loading++; EC.loadController?.abort(); EC.gap?.clear(); ecCancelNext(); EC.a?.pause(); if (EC.a) { EC.a.removeAttribute('src'); EC.a.load(); }
      EC.id = ''; EC.meta = null; S.track = null; YT.st = null; YT.last = null;
      await ecApi('logout'); await ecRefreshStatus(); renderStatus(); return ecOpenNode('ec:search');
    }
    if (id === 'ec:quality') {
      const options = await ecApi('qualities');
      return setView({ node: id, kind: 'cards', title: 'Tido audio quality', sub: 'Applies to the next track. Availability depends on the recording.',
        rows: options.map(o => ({ type: 'ec-quality', id: o.value, name: o.label, artist: o.value === EC.status.quality ? 'Selected' : '' })),
        onCard: async row => { try { await ecApi('quality', row.id); await ecRefreshStatus(); await ecOpenNode(id); } catch (e) { libStatus(e.message); } } });
    }
    if (id === 'ec:saved') return setView({ node: id, kind: 'cards', title: 'Saved Tido albums', sub: 'Bookmarks saved on this PC', rows: LS.get('eclipseAlbums', []), onCard: ecOpenItem, empty: 'Open an album and choose Save album.' });
    $('#q').focus();
    return setView({ node: 'ec:search', kind: 'track', title: 'Eclipse / Tido', rows: [],
      empty: EC.status?.loadError || (!EC.status?.configured ? 'Choose Configure Tido addon in the sidebar, then sign in to Eclipse.' : !EC.status?.signedIn ? 'Sign in to Eclipse from the sidebar.' : 'Search for songs, artists, albums, or playlists above.') });
  } catch (e) { libStatus(e.message); showMsg('ECLIPSE: ' + e.message.toUpperCase(), 5000); }
}
async function ecSearch(query, tab = 'tracks', push = true) {
  query = String(query || '').trim(); if (!query) return ecOpenNode('ec:search');
  const view = { node: 'ec:search', title: 'Search: ' + query, kind: tab === 'tracks' ? 'track' : 'cards', rows: [], loading: true,
    tabs: [['tracks', 'Songs'], ['artists', 'Artists'], ['albums', 'Albums'], ['playlists', 'Playlists']], tabKey: tab,
    onTab: key => ecSearch(query, key, false), onCard: ecOpenItem };
  setView(view, push); L.q = query;
  const generation = ++EC.request;
  try {
    const data = await ecApi('search', query);
    if (generation !== EC.request) return;
    view.rows = (data[tab] || []).map(r => ecRow(r, { tracks: 'track', artists: 'artist', albums: 'album', playlists: 'playlist' }[tab]));
    view.empty = 'No results.';
  } catch (e) { view.empty = e.message; }
  view.loading = false; if (L.view === view) renderView();
}
async function ecOpenItem(row) {
  if (row.type === 'track') return playList([row]);
  const view = { node: 'ec:' + row.type + ':' + row.id, kind: row.type === 'artist' ? 'cards' : 'track', title: row.name, sub: row.artist || '', img: row.img, rows: [], loading: true, onCard: ecOpenItem };
  if (row.type === 'album') view.actions = [[LS.get('eclipseAlbums', []).some(a => a.id === row.id) ? 'Remove saved album' : 'Save album', () => {
    const old = LS.get('eclipseAlbums', []); LS.set('eclipseAlbums', old.some(a => a.id === row.id) ? old.filter(a => a.id !== row.id) : [...old, row]);
    ecOpenItem(row);
  }]];
  setView(view);
  try {
    const data = await ecApi(row.type, row.id);
    view.rows = row.type === 'artist' ? (data.albums || []).map(r => ecRow(r, 'album', data)) : (data.tracks || []).map(r => ecRow(r, 'track', data));
    view.empty = 'No releases or songs returned by Tido.';
  } catch (e) { view.empty = e.message; }
  view.loading = false; if (L.view === view) renderView();
}
async function ecStart() {
  YT.on = true; YT.svc = 'ec'; YT.ready = true; S.player = ytPlayer; S.deviceId = 'eclipse'; S.activated = true;
  QU.items = LS.get(W().queue, []); redTheme(); renderStatus();
  $('#login').style.display = 'none'; $('#libmain').style.display = '';
  ecTreeHead(); await ecRefreshStatus(); await ecOpenNode('ec:search');
  setInterval(ecRefreshNext, 250); mixResume(); switchDone('Eclipse / Tido');
}

function ecSongMenuItems(tracks) {
  const mine = tracks.filter(t => svcOfRow(t) === 'ec');
  if (!mine.length) return [];
  const old = LS.get('eclipseSongs', []), remove = mine.every(t => old.some(s => s.uri === t.uri));
  return [{ label: remove ? 'Remove saved songs (this PC)' : 'Save songs (this PC)', fn: () => {
    const selected = new Set(mine.map(t => t.uri));
    LS.set('eclipseSongs', remove ? old.filter(t => !selected.has(t.uri)) : [...old, ...mine.filter(t => !old.some(s => s.uri === t.uri))]);
    if (L.node === 'ec:liked') ecOpenNode('ec:liked');
  } }];
}
