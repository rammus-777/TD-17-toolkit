/* =====================================================================
   scorelayer.js — plays a drum transcription on the shared clock
   ---------------------------------------------------------------------
   Like the metronome and pattern layers: the transport asks "what sounds
   between beat X and beat Y?" a little ahead of time, and this answers
   with the transcription's notes, in the chosen kit's sounds. The song
   player keeps the clock's beats equal to the song's beats, so the
   notes land with the recording at any speed and through loops.
   ===================================================================== */

import { audio, playHit } from '../../core/audio.js';
import { voiceFor } from '../../core/kit.js';
import { store } from '../../core/storage.js';

export class ScoreLayer {
  constructor() { this.score = null; this.on = false; this.from = -Infinity; }   // from: play nothing before this beat (a count-in)
  reset() {}
  schedule(from, to, tr) {
    const notes = this.score?.notes;
    if (!this.on || !notes?.length) return;
    // Notes are sorted by beat: find the first one at or after `from`.
    let lo = 0, hi = notes.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].b < from - 1e-9) lo = mid + 1; else hi = mid; }
    const kit = store.settings.kit || 'metal';
    for (let i = lo; i < notes.length && notes[i].b < to - 1e-9; i++) {
      const n = notes[i];
      const ring = n.ring != null ? tr.timeAt(n.b + n.ring) - tr.timeAt(n.b) : undefined;   // a choke, in seconds at the current speed
      if (n.b < this.from - 1e-6) continue;
      const voice = voiceFor(n.s, kit), v = n.v ?? 0.75, t = tr.timeAt(n.b);
      // A flam's (or drag's) soft grace notes come just ahead of the main stroke. They're
      // a fixed time ahead, not a fraction of a beat: that's how flams are played.
      for (let g = n.flam || 0; g > 0; g--) playHit(voice, Math.max(audio.now, t - 0.03 * g), v * 0.4);
      playHit(voice, t, v, ring);
      // Slashes through the stem: the note's length is filled with faster strokes.
      if (n.roll) for (let k = 1; k < n.roll.n; k++) playHit(voice, tr.timeAt(n.b + k * n.roll.len / n.roll.n), v * 0.7);
    }
  }
}
