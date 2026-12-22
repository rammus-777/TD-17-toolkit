/* =====================================================================
   poly.js — the polyrhythm layer (used by the Rhythm Lab)
   ---------------------------------------------------------------------
   "A against B" means: in the time of B even beats, play A even notes.
   3:2 = three notes spread evenly over two beats.

   The B layer is the beat: it follows the tempo in the metronome bar
   (one B note per quarter note). The A layer is spread across the same
   span, so a full cycle lasts B beats and both layers meet on its first
   note. Each layer has its own sound so you can tell them apart.
   ===================================================================== */

import { voices } from './audio.js';

const E = 1e-7;

export class PolyLayer {
  constructor() {
    this.a = 3; this.b = 2;
    this.on = false;
    this.muteA = false; this.muteB = false;
    this.soundA = 'clave'; this.soundB = 'woodblock';
    this.startBeat = 0;     // where the first cycle begins (after count-in)
    this.countIn = 0;       // beats of count-in before startBeat
  }
  get cycle() { return this.b; }   // in quarter notes
  reset() { this.on = false; }

  schedule(from, to, tr) {
    if (!this.on) return;
    // Count-in: B-layer clicks only, before the first cycle.
    if (this.countIn) {
      const c0 = this.startBeat - this.countIn;
      for (let k = Math.ceil(from - c0 - E); c0 + k < Math.min(to, this.startBeat) - E; k++) {
        if (k < 0 || c0 + k < from - E) continue;
        voices.clickAs(this.soundB, tr.timeAt(c0 + k), k === 0 ? 'bar' : 'beat');
      }
    }
    const layer = (count, sound, muted) => {
      if (muted) return;
      const step = this.cycle / count;
      for (let k = Math.max(0, Math.ceil((from - this.startBeat) / step - E)); this.startBeat + k * step < to - E; k++) {
        const b = this.startBeat + k * step;
        if (b < from - E) continue;
        voices.clickAs(sound, tr.timeAt(b), k % count === 0 ? 'bar' : 'beat');
      }
    };
    layer(this.b, this.soundB, this.muteB);
    layer(this.a, this.soundA, this.muteA);
  }

  /** Position inside the cycle, 0..1, or null before the start. */
  phase(beat) {
    if (!this.on || beat < this.startBeat) return null;
    return ((beat - this.startBeat) % this.cycle) / this.cycle;
  }
}

export const gcd = (x, y) => (y ? gcd(y, x % y) : x);
export const lcm = (x, y) => (x * y) / gcd(x, y);
