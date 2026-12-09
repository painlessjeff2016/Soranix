'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { EclipseGaplessPlayer } = require('../eclipse-gapless');
function context() {
  return { currentTime: 0, sampleRate: 48000, destination: {}, sources: [], resume: async () => {},
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    createBufferSource() { const s = { connect() {}, disconnect() {}, start(when, offset) { this.when = when; this.offset = offset; }, stop() { this.stopped = true; } }; this.sources.push(s); return s; },
  };
}
const entry = (id, frames = 48000) => ({ row: { id }, info: {}, buffer: { duration: frames / 48000 } });
test('next source is scheduled at the exact end sample, before any end callback', async () => {
  const c = context(), seen = [], p = new EclipseGaplessPlayer(c, { onTrack: e => seen.push(e.row.id) });
  await p.load(entry('first', 997)); p.setNext(entry('second', 1003));
  const [a, b] = c.sources;
  assert.ok(Math.abs((b.when - a.when) * 48000 - 997) < 1e-9);
  assert.equal(b.offset, 0); assert.deepEqual(seen, ['first']);
  c.currentTime = b.when + 0.001; p.sync(); assert.deepEqual(seen, ['first', 'second']);
  assert.equal(p.current.row.id, 'second');
});
test('pause stops both sources and resume reschedules the remaining samples', async () => {
  const c = context(), p = new EclipseGaplessPlayer(c);
  await p.load(entry('first')); p.setNext(entry('second')); c.currentTime = 0.28; p.pause();
  assert.equal(p.paused, true); assert.equal(p.currentTime, 0.25); assert.ok(c.sources.every(s => s.stopped));
  c.currentTime = 10; await p.play();
  const [a, b] = c.sources.slice(-2); assert.equal(a.offset, 0.25); assert.ok(Math.abs(b.when - a.when - 0.75) < 1e-12);
});
test('seek reschedules the next boundary and keeps a paused seek paused', async () => {
  const c = context(), p = new EclipseGaplessPlayer(c);
  await p.load(entry('first')); p.setNext(entry('second')); await p.seek(0.8);
  const [a, b] = c.sources.slice(-2); assert.equal(a.offset, 0.8); assert.ok(Math.abs(b.when - a.when - 0.2) < 1e-12);
  p.pause(); p.seek(0.3); assert.equal(p.currentTime, 0.3); assert.equal(p.paused, true);
});
test('changing or clearing the next item cancels its scheduled audio immediately', async () => {
  const c = context(), p = new EclipseGaplessPlayer(c); await p.load(entry('first'));
  p.setNext(entry('stale')); const stale = c.sources[1]; p.setNext(entry('replacement')); assert.equal(stale.stopped, true);
  const replacement = c.sources[2]; p.setNext(null); assert.equal(replacement.stopped, true); assert.equal(p.next, null);
});
test('pause during an asynchronous resume cannot start sound afterwards', async () => {
  const c = context(); let resume; c.resume = () => new Promise(resolve => { resume = resolve; });
  const p = new EclipseGaplessPlayer(c); const loading = p.load(entry('first')); p.pause(); resume(); await loading;
  assert.equal(c.sources.length, 0); assert.equal(p.paused, true);
});
test('end notification is emitted once and clearing releases both decoded buffers', async () => {
  const c = context(); let ends = 0; const p = new EclipseGaplessPlayer(c, { onEnded: () => ends++ });
  await p.load(entry('first')); c.currentTime = 2; p.sync(); p.sync(); assert.equal(ends, 1);
  p.clear(); assert.equal(p.current, null); assert.equal(p.next, null); assert.equal(p.paused, true);
});
function renderer(extra = {}) {
  const ctx = vm.createContext({ window: { desktop: { eclipse: async () => ({ duration: 3600, channels: 2 }) } },
    YT: { on: true, svc: 'ec' }, S: { now: [], plCur: 0, repeat: 0, shuffle: false }, QU: { items: [] }, AbortController, ...extra });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../eclipse.js'), 'utf8'), ctx); return ctx;
}
test('next-track selection honours repeat-one, queue priority and repeat-all', () => {
  const ctx = renderer(); vm.runInContext(`EC.meta={id:'current'};S.now=[{id:'one'},{id:'two'}];QU.items=[{id:'queued'}]`, ctx);
  assert.equal(vm.runInContext('ecNextPlan().row.id', ctx), 'queued');
  vm.runInContext('S.repeat=2', ctx); assert.equal(vm.runInContext('ecNextPlan().row.id', ctx), 'current');
  vm.runInContext('S.repeat=0;QU.items=[]', ctx); assert.equal(vm.runInContext('ecNextPlan().index', ctx), 1);
  vm.runInContext('S.plCur=1', ctx); assert.equal(vm.runInContext('ecNextPlan()', ctx), null);
  vm.runInContext('S.repeat=1', ctx); assert.equal(vm.runInContext('ecNextPlan().index', ctx), 0);
});
test('long recordings fall back before allocating an encoded or decoded audio buffer', async () => {
  const ctx = renderer({ fetch: () => { throw new Error('Must not fetch an oversized recording'); } });
  vm.runInContext('EC.gap={context:{sampleRate:48000}}', ctx);
  const prepared = await vm.runInContext(`ecDecode({id:'long',dur:3600000},new AbortController().signal)`, ctx);
  assert.equal(prepared.buffer, null);
});
test('the remembered Tido service is defined before application boot', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.ok(html.indexOf('src="eclipse-gapless.js"') < html.indexOf('src="eclipse.js"'));
  assert.ok(html.indexOf('src="eclipse.js"') < html.indexOf('src="app.js"'));
});
test('a superseded asynchronous load cannot start or promote the wrong track', async () => {
  const c = context(), resumes = [], seen = []; c.resume = () => new Promise(resolve => resumes.push(resolve));
  const p = new EclipseGaplessPlayer(c, { onTrack: entry => seen.push(entry.row.id) });
  const first = p.load(entry('old')), second = p.load(entry('new'));
  resumes[0](); await first; assert.equal(c.sources.length, 0); assert.deepEqual(seen, []);
  resumes[1](); await second; assert.equal(c.sources.length, 1); assert.deepEqual(seen, ['new']);
});
test('removing or moving the playing playlist row preserves its immediate successor', () => {
  const ctx = renderer();
  vm.runInContext(`EC.id='playing';EC.meta={uri:'eclipse:track:playing'};S.plCur=1;S.now=[{id:'before',uri:'before'},{id:'successor',uri:'successor'}]`, ctx);
  assert.equal(vm.runInContext('ecNextPlan().row.id', ctx), 'successor');
  vm.runInContext(`S.now=[{id:'playing',uri:'eclipse:track:playing'},{id:'successor',uri:'successor'}]`, ctx);
  assert.equal(vm.runInContext('ecNextPlan().row.id', ctx), 'successor');
});
test('play restarts the final track after reaching the end of the playlist', async () => {
  const c = context(), p = new EclipseGaplessPlayer(c); await p.load(entry('last'));
  c.currentTime = 2; p.sync(); assert.equal(p.paused, true); assert.equal(p.currentTime, 1);
  await p.play(); assert.equal(p.paused, false); assert.equal(p.current.offset, 0); assert.equal(c.sources.length, 2);
});
