'use strict';
// Two decoded tracks, one audio clock. Sources are scheduled before the boundary;
// JavaScript callbacks update metadata only and never determine the audio join.
class EclipseGaplessPlayer {
  constructor(context, { connect = node => node.connect(context.destination), onTrack = () => {}, onEnded = () => {} } = {}) {
    this.context = context; this.gain = context.createGain(); connect(this.gain);
    this.onTrack = onTrack; this.onEnded = onEnded; this.generation = 0; this.current = null; this.next = null; this._paused = true; this._volume = 1;
  }
  get paused() { return this._paused; }
  get duration() { return this.current?.buffer.duration || 0; }
  get currentTime() {
    this.sync(); const c = this.current; if (!c) return 0;
    return Math.min(c.buffer.duration, c.offset + (this._paused ? 0 : Math.max(0, this.context.currentTime - c.start)));
  }
  set currentTime(value) { this.seek(value); }
  get volume() { return this._volume; }
  set volume(value) { this._volume = Math.max(0, Math.min(1, Number(value) || 0)); this.gain.gain.value = this._volume; }
  stopSource(entry) { if (entry?.source) { entry.source.onended = null; try { entry.source.stop(); } catch {} entry.source.disconnect(); entry.source = null; } }
  source(entry, when) {
    const source = this.context.createBufferSource(); source.buffer = entry.buffer; source.connect(this.gain);
    entry.source = source; entry.start = when;
    source.onended = () => { if (entry === this.current && source === entry.source && !this._paused) this.sync(true); };
    source.start(when, entry.offset);
  }
  boundary() { const c = this.current; return c ? c.start + c.buffer.duration - c.offset : 0; }
  sync(ended = false) {
    if (!this.current || this._paused) return;
    if (!ended && this.context.currentTime < this.boundary()) return;
    if (this.next?.source) {
      const old = this.current; this.current = this.next; this.next = null; this.stopSource(old);
      this.onTrack(this.current);
      // A delayed main-thread callback must not leave stale metadata for a short track.
      this.sync();
    } else if (!this.current.finished) {
      this.current.finished = true; this.current.offset = this.current.buffer.duration;
      this._paused = true; this.stopSource(this.current); this.onEnded(this.current);
    }
  }
  offset(buffer, seconds) {
    const rate = buffer.sampleRate || this.context.sampleRate;
    return Math.max(0, Math.min(buffer.duration, Math.round((Number(seconds) || 0) * rate) / rate));
  }
  async load(entry) {
    this.clear(); this.current = { ...entry, offset: this.offset(entry.buffer, entry.offset), finished: false };
    const selected = this.current;
    await this.play();
    if (this.current === selected && !this._paused) this.onTrack(selected);
  }
  async play() {
    if (!this.current) return;
    const generation = ++this.generation;
    await this.context.resume();
    if (generation !== this.generation || !this.current || !this._paused) return;
    this._paused = false;
    const rate = this.context.sampleRate;
    const when = Math.ceil((this.context.currentTime + 0.03) * rate) / rate;
    if (this.current.offset >= this.current.buffer.duration) this.current.offset = 0;
    this.current.finished = false; this.source(this.current, when);
    if (this.next) this.source(this.next, this.boundary());
  }
  pause() {
    this.generation++;
    if (this._paused) return;
    const offset = this.currentTime;
    this.stopSource(this.current); this.stopSource(this.next);
    if (this.current) this.current.offset = this.offset(this.current.buffer, offset);
    this._paused = true;
  }
  seek(seconds) {
    if (!this.current) return;
    const paused = this._paused; this.pause();
    this.current.offset = this.offset(this.current.buffer, seconds); this.current.finished = false;
    if (!paused) return this.play();
  }
  setNext(entry) {
    this.sync(); this.stopSource(this.next); this.next = entry ? { ...entry, offset: 0, finished: false } : null;
    if (this.next && this.current && !this._paused && !this.current.finished) this.source(this.next, this.boundary());
  }
  clear() { this.generation++; this.stopSource(this.current); this.stopSource(this.next); this.current = null; this.next = null; this._paused = true; }
}
if (typeof module !== 'undefined') module.exports = { EclipseGaplessPlayer };
