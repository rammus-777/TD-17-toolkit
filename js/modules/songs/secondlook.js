/* =====================================================================
   secondlook.js — was that hi-hat closed, half-open or open?
   ---------------------------------------------------------------------
   The drum models know two hi-hats, closed and open. A half-open one (the
   two cymbals touch loosely and sizzle) is written as one or the other.

   So once the hits are found, a small extra model takes a second look at
   each hi-hat hit. It can only RENAME a hit to half-open. It never adds,
   removes or moves one, so everything else in the drum part stays exactly
   as it was.

   What it sees: two pictures (the same 84 bands x 100 slices a second as
   the other models), each 0.6 seconds long:
     1. this hit;
     2. the AVERAGE of the song's hi-hat hits.
   The second one matters. Hi-hats differ a lot: one pair's half-open can
   ring like another pair's open. A listener soon knows how this song's
   hi-hat sounds and compares. The average lets the model do the same.
   ===================================================================== */

import { N_BANDS, FPS } from './transcribe-core.js';

export const BEFORE = 4, LENGTH = 60;      // slices: from 40 ms before the hit, 0.6 s in all
const AVERAGE_OF = 60;                     // this many hits, spread over the song, are plenty for an average
const HALF = 1, OPEN = 2;      // the model answers closed (0), half-open (1), open (2) or foot (3)
/* When to rename a hit, by what it was first taken for. `p` is the model's answer as
   shares that add up to 1.
   Closed: these are by far the most common, so a careless model would fill every song with
   half-open ones. It must be quite sure.
   Open: the first models put nearly every half-open hit here and hardly any closed one.
   So the question is only "half-open or open?", and the likelier of those two wins,
   unless the model thinks neither is likely.
   Both limits were chosen on test recordings, see tools/train/README.md. */
const RENAME = {
  hihat: p => p[HALF] > 0.65,
  hihatOpen: p => p[HALF] > p[OPEN] && p[HALF] > 0.25
};

/** Copy the picture around one hit into `out` at `at`. Slices outside the song stay 0 (silence). */
function cut(spec, frames, t, out, at) {
  const first = Math.round(t * FPS) - BEFORE;
  for (let k = Math.max(0, -first); k < LENGTH && first + k < frames; k++) {
    const from = (first + k) * N_BANDS;
    out.set(spec.subarray(from, from + N_BANDS), at + k * N_BANDS);
  }
}

/**
 * The hi-hat hits as pictures for the model, or null if there are none.
 * Returns { which, batches }: `which` the hits looked at, in order, and a function that
 * gives the picture data [n x 2 x LENGTH x N_BANDS] for hits a…b, so a long song doesn't need it all at once.
 */
export function hatPictures(hits, spec, frames) {
  const which = hits.filter(h => h.s in RENAME);
  if (!which.length) return null;
  const size = LENGTH * N_BANDS, average = new Float32Array(size), one = new Float32Array(size);
  const step = Math.max(1, Math.floor(which.length / AVERAGE_OF)), some = which.filter((_, i) => i % step === 0);
  for (const h of some) {
    one.fill(0); cut(spec, frames, h.t, one, 0);
    for (let i = 0; i < size; i++) average[i] += one[i] / some.length;
  }
  return { which, picture(a, b) {
    const data = new Float32Array((b - a) * 2 * size);
    for (let i = a; i < b; i++) { cut(spec, frames, which[i].t, data, (i - a) * 2 * size); data.set(average, ((i - a) * 2 + 1) * size); }
    return data;
  } };
}

/** Rename the hits the model is sure about. `scores` are its raw answers, 4 per hit. */
export function nameHats(which, scores) {
  which.forEach((h, i) => {
    const s = scores.subarray(i * 4, i * 4 + 4), top = Math.max(...s);
    // Softmax: turns raw scores into shares that add up to 1.
    const shares = Array.from(s, x => Math.exp(x - top)), sum = shares.reduce((a, b) => a + b, 0);
    if (RENAME[h.s](shares.map(x => x / sum))) h.s = 'hihatHalf';
  });
}
