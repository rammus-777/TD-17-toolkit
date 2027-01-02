/* =====================================================================
   ghosts.js — finding ghost notes by comparing repeated bars
   ---------------------------------------------------------------------
   THE PROBLEM
   A ghost note is tapped so softly that, in one particular bar, a hi-hat or
   the rest of the band can bury it. The transcription model does react to
   it, but far too weakly to be told apart from noise.

   THE TRICK
   Grooves repeat. Noise is random, so it lands in a different place each
   time; a ghost note that belongs to the groove is there in every repeat.
   So for each bar we look up the other bars where the loud notes (kick,
   backbeat, hi-hat) are nearly the same, and average what the model felt at
   the same spot in all of them. What was too faint to trust once becomes
   clear over ten or twenty repeats.

   THE COST, and why the app marks these notes
   It's an educated guess: it writes the ghost notes of the GROOVE. If the
   drummer left one out in bar 23, this may still write it there. So each
   note found this way carries `pooled: true`, and the drum part has a
   button to take them all out.

   WHERE IT'S TURNED OFF
   Jazz. There the soft snare notes answer the soloist and are different in
   every bar, so "what happened in similar bars" says nothing. On the jazz
   songs we tested, it wrote hundreds of notes nobody played. Songs led by
   the ride cymbal, or in triplets, are therefore skipped.
   ===================================================================== */

import { Bars } from '../../core/meters.js';

const SNARES = ['snare', 'rimshot', 'sideStick'], HATS = ['hihat', 'hihatHalf', 'hihatOpen'], RIDES = ['ride', 'rideBell'];

/* Settings. They were chosen on ONE funk song with a published chart (where
   they found 4 in 5 of the missing ghost notes, and about 1 in 8 of the
   notes they added was wrong), then checked for harm on the 23 songs of MDB
   Drums. Expect somewhat worse on other songs. */
export const GHOSTS = {
  tau: 8,          // how alike two bars must be: each differing note divides a bar's say by e^(1/8)
  enough: 6,       // needs at least this many bars' worth of similar bars
  heard: 0.03,     // the note must have been heard outright, and softly, in at least this share of them…
  times: 1.5,      // …and about this many times
  line: -4.0,      // and in the bars where it was NOT heard, the model must still have felt this much (log-odds)
};

// Log-odds: turns "0.01 vs 0.04" into a fair distance, where plain
// averaging would let one loud bar drown out twenty quiet ones.
const odds = p => Math.log((p + 0.002) / (1.002 - Math.min(1, p)));

/**
 *   act     [frames x width] from the transcriber: how sure it is of each drum at each moment
 *   cols    which columns are snare sounds
 *   fps     frames per second
 *   hits    [{ t, s, … }] the hits already found
 *   grid    a Grid (tempomap.js): where the beats are
 *   song    a Bars (meters.js): where the bar lines are. Only bars of four beats are compared:
 *           in a song that changes meter, the others are left alone
 * Returns the extra hits: [{ t, s: 'snare', strength, pooled: true }].
 */
export function findGhosts(act, width, cols, fps, hits, grid, duration, song = new Bars(), set = GHOSTS) {
  const frames = act.length / width, sure = hits.filter(h => h.t >= 0);
  if (sure.length < 40) return [];
  const count = list => sure.reduce((n, h) => n + list.includes(h.s), 0);
  if (count(RIDES) > count(HATS)) return [];          // ride-led: most likely jazz (see the top)
  // Does this song divide the beat in 4 (16ths) or 3 (a shuffle)? Ask the
  // hits that fall between the beats and the 8ths, where the two differ.
  let four = 0, three = 0;
  for (const h of sure) { const f = grid.beatAt(h.t) % 1, u = (f + 1) % 1;
    for (const x of [0.25, 0.75]) if (Math.abs(u - x) < 0.045) four++;
    for (const x of [1 / 3, 2 / 3]) if (Math.abs(u - x) < 0.045) three++; }
  if (three > four) return [];
  const per = 4, SLOTS = 16;
  const starts = [], index = new Map(), from = grid.beatAt(0) - 0.04, to = grid.beatAt(duration);     // where each bar starts, and bar number → its place in the list
  for (let b = song.barAt(from); song.start(b + 1) <= to; b++) if (song.len(b) === 4 && song.start(b) >= from) { index.set(b, starts.length); starts.push(song.start(b)); }
  const bars = starts.length;
  if (bars < 8) return [];
  // A moment → its slot: counted over all those bars, or -1 if it's in none of them.
  const slotAt = t => { const b = Math.round(grid.beatAt(t) * per) / per, a = index.get(song.barAt(b)); return a === undefined ? -1 : a * SLOTS + (b - starts[a]) * per; };

  // For every slot of every bar: when it is, what the model felt, and what's already written.
  const n = bars * SLOTS, time = new Float32Array(n), felt = new Float32Array(n), has = new Uint8Array(n), look = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    time[i] = grid.secAt(starts[Math.floor(i / SLOTS)] + (i % SLOTS) / per);
    const c = Math.round(time[i] * fps); let m = 0;
    for (let f = Math.max(0, c - 3); f <= Math.min(frames - 1, c + 3); f++) for (const k of cols) m = Math.max(m, act[f * width + k]);
    felt[i] = odds(m);
  }
  // Which snare hits were soft? (Compared with this song's usual one, the same way drumscore.js does it.)
  const force = h => (h.vel ?? 0.5) * Math.sqrt(h.loud ?? 1), all = sure.filter(h => SNARES.includes(h.s)).map(force).sort((a, b) => a - b);
  const loud = all[Math.floor(all.length * 0.75)] || 1, soft = new Uint8Array(n);
  for (const h of sure) {
    const i = slotAt(h.t); if (i < 0) continue;
    if (SNARES.includes(h.s)) { has[i] = 1; if (force(h) < 0.7 * loud) soft[i] = 1; look[i * 3] = 1.4; }          // (counts double once squared)
    else if (h.s === 'kick') look[i * 3 + 1] = 1;
    else if (HATS.includes(h.s) || RIDES.includes(h.s)) look[i * 3 + 2] = 1;
  }

  const out = [], W = SLOTS * 3;
  for (let a = 0; a < bars; a++) {
    // How much each other bar resembles this one.
    const say = new Float32Array(bars); let total = 0;
    for (let b = 0; b < bars; b++) {
      let d = 0; for (let k = 0; k < W; k++) { const x = look[a * W + k] - look[b * W + k]; d += x * x; }
      total += say[b] = Math.exp(-d / set.tau);
    }
    if (total < set.enough) continue;                // a fill, or a part that isn't repeated
    for (let k = 0; k < SLOTS; k++) {
      const i = a * SLOTS + k; if (has[i]) continue;
      // Split the similar bars in two: those where a snare was heard at this
      // spot, and those where it wasn't. A real ghost note leaves a trace in
      // both; a stray hit in one bar leaves none in the others.
      let heard = 0, sum = 0, rest = 0;
      for (let b = 0; b < bars; b++) {
        if (b === a) continue;
        if (has[b * SLOTS + k]) heard += soft[b * SLOTS + k] ? say[b] : 0; else { sum += say[b] * felt[b * SLOTS + k]; rest += say[b]; }
      }
      if (heard < set.times || heard / total < set.heard || !rest) continue;
      const score = sum / rest;
      if (score > set.line) out.push({ t: time[i], s: 'snare', strength: Math.min(0.95, 0.5 + (score - set.line) * 0.4), pooled: true, score });
    }
  }
  return out;
}
