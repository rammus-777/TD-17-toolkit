/* =====================================================================
   scorelayer.js — plays a drum transcription on the shared clock
   ---------------------------------------------------------------------
   Like the metronome and pattern layers: the transport asks "what sounds
   between beat X and beat Y?" a little ahead of time, and this answers
   with the transcription's notes, in the chosen kit's sounds. The song
   player keeps the clock's beats equal to the song's beats, so the
   notes land with the recording at any speed and through loops.
   ===================================================================== */

import { playHit } from '../../core/audio.js';
import { voiceFor } from '../../core/kit.js';
import { store } from '../../core/storage.js';

export class ScoreLayer {
  constructor() { this.score = null; this.on = false; }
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
      const ring = n.ring != null ? n.ring * 60 / tr.bpm : undefined;   // a choke, in seconds at the current speed
      playHit(voiceFor(n.s, kit), tr.timeAt(n.b), n.v ?? 0.75, ring);
    }
  }
}
