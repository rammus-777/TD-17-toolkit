/* =====================================================================
   wave.js — the song's waveform, with beats, loop and sections
   ---------------------------------------------------------------------
   Draws the shape of the song on a <canvas> (louder = taller), with:
     - bar lines (and fainter beat lines) when the BPM is known
     - the loop region (red tint) and named sections (labels on top)
     - the playhead
   Tap to jump there; drag to choose a loop. Zoom shows a window that
   follows the playhead, for picking short loops precisely on a phone.

   PEAKS: instead of keeping millions of samples around for drawing, we
   keep the loudest value of each little block of 441 samples (10 ms).
   ===================================================================== */

import { RATE, cssColor } from '../../core/audiofile.js';
const BLOCK = 441;

/** [Float32Array …] → Float32Array of peak levels per 10 ms. */
export function peaksOf(channels) {
  const n = Math.ceil(channels[0].length / BLOCK), out = new Float32Array(n);
  for (const ch of channels) {
    for (let i = 0; i < n; i++) {
      let m = 0;
      const end = Math.min(ch.length, (i + 1) * BLOCK);
      for (let j = i * BLOCK; j < end; j++) { const v = ch[j] < 0 ? -ch[j] : ch[j]; if (v > m) m = v; }
      if (m > out[i]) out[i] = m;
    }
  }
  return out;
}

export class Wave {
  /** canvas, { onSeek(sec), onLoop(a, b) } */
  constructor(canvas, handlers) {
    this.c = canvas; this.h = handlers;
    this.peaks = null; this.duration = 0;
    this.pos = 0; this.loop = { on: false, a: 0, b: 0 };
    this.beat = null; this.sections = [];
    this.zoom = 0;            // seconds shown; 0 = whole song
    this.view = [0, 0];
    this._drag = null;
    canvas.addEventListener('pointerdown', e => this._down(e));
    canvas.addEventListener('pointermove', e => this._move(e));
    canvas.addEventListener('pointerup', e => this._up(e));
    canvas.addEventListener('pointercancel', () => { this._drag = null; this.draw(); });
    this._ro = new ResizeObserver(() => this.draw()); this._ro.observe(canvas);
  }

  set(peaks, duration) { this.peaks = peaks; this.duration = duration; this.draw(); }

  // Which seconds are on screen.
  _window() {
    if (!this.zoom || this.zoom >= this.duration) return [0, this.duration];
    let a = this.view[0];
    // Keep the playhead in view: page along when it reaches 85 %.
    if (this.pos < a || this.pos > a + this.zoom * 0.85) a = Math.max(0, this.pos - this.zoom * 0.15);
    a = Math.min(a, this.duration - this.zoom);
    this.view = [a, a + this.zoom];
    return this.view;
  }

  _sec(e) {
    const r = this.c.getBoundingClientRect(), [a, b] = this._window();
    return a + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (b - a);
  }

  _down(e) { if (!this.peaks) return; this.c.setPointerCapture(e.pointerId); this._drag = { x: e.clientX, from: this._sec(e), to: null }; }
  _move(e) {
    if (!this._drag) return;
    if (Math.abs(e.clientX - this._drag.x) > 6) { this._drag.to = this._sec(e); this.draw(); }
  }
  _up(e) {
    const d = this._drag; this._drag = null;
    if (!d) return;
    if (d.to === null) this.h.onSeek?.(d.from);
    else this.h.onLoop?.(Math.min(d.from, d.to), Math.max(d.from, d.to));
    this.draw();
  }

  draw() {
    const c = this.c, dpr = devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!this.peaks) return;
    const [a, b] = this._window(), span = b - a || 1;
    const X = sec => (sec - a) / span * w;
    const ink = cssColor(c, '--wave', '#888'), red = cssColor(c, '--red', '#d4202a');
    const top = 16, mid = top + (h - top) / 2, amp = (h - top) / 2 - 2;

    // Loop region (or the one being dragged).
    const lp = this._drag?.to != null ? { a: Math.min(this._drag.from, this._drag.to), b: Math.max(this._drag.from, this._drag.to), on: true } : this.loop;
    if (lp.b > lp.a) {
      g.fillStyle = lp.on ? 'rgba(212,32,42,.16)' : 'rgba(128,128,128,.12)';
      g.fillRect(X(lp.a), top, X(lp.b) - X(lp.a), h - top);
    }
    // Beat and bar lines.
    if (this.beat) {
      const { bpm, bars, grid } = this.beat, bs = 60 / bpm;
      if (span / bs < w / 4) {
        const last = grid.beatAt(b);
        for (let n = bars.barAt(grid.beatAt(a)); bars.start(n) <= last; n++) {
          // Only bar lines when there are too many beats to tell apart.
          for (const { k } of span / bs > w / 10 ? [{ k: bars.start(n) }] : bars.cells(n)) {
            g.fillStyle = k === bars.start(n) ? 'rgba(128,128,128,.55)' : 'rgba(128,128,128,.22)';
            g.fillRect(Math.round(X(grid.secAt(k))), top, 1, h - top);
          }
        }
      }
    }
    // Where the tempo changes, so you can see whether it's in the right place.
    if (this.beat?.grid.knots) {
      g.font = '600 11px Barlow, system-ui, sans-serif'; g.textBaseline = 'bottom'; g.fillStyle = red;
      this.beat.grid.knots.forEach((k, i, all) => {
        if (!i || k.bpm === all[i - 1].bpm || k.sec < a || k.sec > b) return;
        g.fillRect(Math.round(X(k.sec)), top, 1, h - top); g.fillText(`♩=${Math.round(k.bpm)}`, X(k.sec) + 3, h);
      });
    }
    // The waveform: one bar per pixel, the loudest block under it.
    g.fillStyle = ink;
    const per = span * (RATE / BLOCK) / w;
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((a * RATE / BLOCK) + x * per), i1 = Math.max(i0 + 1, Math.floor((a * RATE / BLOCK) + (x + 1) * per));
      let m = 0;
      for (let i = i0; i < i1 && i < this.peaks.length; i++) if (this.peaks[i] > m) m = this.peaks[i];
      const y = Math.max(1, Math.sqrt(m) * amp);       // square root: quiet parts stay visible
      g.fillRect(x, mid - y, 1, y * 2);
    }
    // Sections: a tick and a label along the top.
    g.font = '600 11px Barlow, system-ui, sans-serif'; g.textBaseline = 'top';
    for (const s of this.sections) {
      if (s.start > b || s.end < a) continue;
      const x = X(s.start);
      g.fillStyle = 'rgba(128,128,128,.8)'; g.fillRect(Math.round(x), 0, 1, h);
      g.fillText(s.name, x + 3, 2);
    }
    // Playhead.
    g.fillStyle = red;
    g.fillRect(Math.round(X(this.pos)) - 1, 0, 2, h);
  }

  dispose() { this._ro.disconnect(); }
}
