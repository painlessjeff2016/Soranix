/* Eclipse/Tido UI. All authentication and stream resolution happen in the main process. */
const EC = { status: null, a: null, id: '', meta: null, ended: false, loading: 0, request: 0 };
const ecOn = () => YT.on && YT.svc === 'ec';
const ecApi = (fn, ...args) => window.desktop.eclipse(fn, args);
function ecAudio() {
  if (EC.a) return EC.a;
  const a = EC.a = new Audio(); a.preload = 'auto'; a.crossOrigin = 'anonymous';
  a.addEventListener('ended', () => { EC.ended = true; });
  a.addEventListener('error', () => { if (EC.id) { libStatus('Tido audio failed. Retry the track or select another quality.'); S.paused = true; renderStatus(); } });
  return a;
}
const EC_LOCAL = {
  async hello() { EC.status = await ecApi('status'); return { hasPlayer: true, signedIn: EC.status.signedIn }; },
  state() {
    const a = EC.a, m = EC.meta;
    if (!a || !EC.id || !m) return { id: '', ps: -1 };
    return { id: EC.id, ps: EC.ended ? 0 : a.paused ? 2 : 1, pos: Math.round(a.currentTime * 1000),
      dur: isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration * 1000) : m.dur,
      title: m.name, artist: m.artist, album: m.album, art: m.imgLarge ? [{ url: m.imgLarge, size: 640 }] : [],
      signedIn: !!EC.status?.signedIn, khz: EC.sampleRate ? EC.sampleRate / 1000 : 0 };
  },
  async load(id, startMs = 0) {
    const generation = ++EC.loading, a = ecAudio();
    a.pause(); EC.id = ''; EC.ended = false; YT.st = null;
    const row = (YT.queuedItem?.id === id ? YT.queuedItem : null) || S.now.find(x => x.id === id);
    if (!row) throw new Error('This Tido track is no longer in the playlist.');
    libStatus('Preparing Tido audio…');
    const info = await ecApi('prepare', id);
    if (generation !== EC.loading || !ecOn()) return;
    EC.id = id; EC.meta = row; EC.sampleRate = info.sampleRate;
    a.src = location.origin + info.path; a.volume = Math.max(0, Math.min(1, S.vol / 100));
    if (startMs) a.addEventListener('loadedmetadata', () => { if (generation === EC.loading) a.currentTime = startMs / 1000; }, { once: true });
    audioListen('page'); if (typeof eqPush === 'function') eqPush();
    await a.play();
    YT.advancing = Date.now(); libStatus('Playing · ' + [info.quality, info.bitDepth && info.bitDepth + '-bit', info.sampleRate && info.sampleRate / 1000 + ' kHz'].filter(Boolean).join(' · '));
  },
  play() { EC.ended = false; return EC.a?.play(); },
  pause() { EC.loading++; EC.a?.pause(); },
  seek(ms) { if (EC.a && EC.id) { EC.ended = false; EC.a.currentTime = Math.max(0, Number(ms) || 0) / 1000; } },
  vol(v) { ecAudio().volume = Math.max(0, Math.min(1, Number(v) / 100)); },
  next() {},
  prev() { if ((EC.a?.currentTime || 0) > 3) return EC_LOCAL.seek(0); if (S.plCur > 0) return playIndex(S.plCur - 1); return EC_LOCAL.seek(0); },
};
function ecRoute(fn, args) {
  return Promise.resolve().then(() => {
    if (fn in EC_LOCAL) return EC_LOCAL[fn](...args);
    if (fn === 'stop') { EC.loading++; EC.a?.pause(); return; }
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
    ...(EC.status?.signedIn ? [['ec:quality', 'Audio quality: ' + EC.status.quality], ['ec:logout', 'Sign out of Eclipse']] : [['ec:login', 'Sign in to Eclipse']]), ...mixTreeNodes()];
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
      const values = await winDialog({ title: 'ECLIPSE LOGIN', message: 'Sign in with your Eclipse account. Your password is used for this request only.',
        fields: [{ label: 'Email', type: 'email', required: true }, { label: 'Password', type: 'password', required: true, preserveWhitespace: true }], ok: 'Sign in' });
      if (!values) return;
      try { await ecApi('signin', values[0], values[1]); } finally { values.fill(''); }
      await ecRefreshStatus(); return ecOpenNode('ec:search');
    }
    if (id === 'ec:logout') {
      if (!await winConfirm('Sign out of Eclipse on this PC?', { title: 'ECLIPSE', ok: 'Sign out' })) return;
      EC.loading++; EC.a?.pause(); if (EC.a) { EC.a.removeAttribute('src'); EC.a.load(); }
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
  setInterval(ytWatch, 500); mixResume(); switchDone('Eclipse / Tido');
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
