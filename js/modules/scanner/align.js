/* =====================================================================
   scanner/align.js — find where a scanned chart sits in a recording
   ---------------------------------------------------------------------
   A chart knows its bars but not when they happen. The transcription of a
   song knows when every hit happens. Lay one over the other and you find:

     - where the chart's first bar starts in the recording
     - whether the song's tempo is counted at the right speed. People and
       computers alike can hear 160 as 80, but the printed chart settles it:
       the notes only fit at the speed the chart is written in
     - which way through the repeats was really played (pages seldom say
       whether to take them again after a D.S.)

   HOW: try everything. For each speed and each way through the repeats, slide
   the chart along the recording one beat at a time and count the kicks and
   snares that land on a hit of the same drum. Only kick and snare, because
   those are what the transcriber hears best.

   Counting only "how many chart notes were heard" would favor places where the
   drummer plays a lot, since nearly anything fits there. So it also counts the
   other way around: how many of the recording's hits are in the chart. The
   score is the balance of the two (the "F-measure", the usual yardstick for
   comparing transcriptions).
   ===================================================================== */

import { Grid, mapFor, fitSteady } from '../../core/tempomap.js';
import { barsOf, gridFor } from '../../core/meters.js';

const DRUMS = { kick: 0, snare: 1, rimshot: 1 };
const STEP = 24;                    // places per beat to compare on: both 16ths (6) and triplets (8) fall exactly on one
const SPEEDS = [1, 2, 0.5];         // the song's own speed first: on a tie that one wins

/** Below this score, don't trust it. In tests two charts scored 0.96 and 0.61 on
    their own songs, and at most 0.38 on ten others. */
export const GOOD = 0.5;

/**
 * Lay a chart over a recording.
 *   charts    [{ notes, ... }]: the ways to play it, the preferred one first. notes: [{ s, b }], b in beats from the chart's first bar
 *   hits      [{ t, s }] heard in the recording, t in seconds
 *   song      { bpm, offset, tempoMap, tempos, meter, meters }
 *   duration  of the recording in seconds
 *   barLen    beats in the chart's first bar
 * Returns null if there's too little to compare, or
 *   { which, speed, score, heard, at, bar, bpm, offset, map, scores, off }
 *     which   index of the chart that fits best;  scores: the best score of each
 *     heard   share of the chart's kicks and snares that are in the recording (a recording can fade out before the chart
 *             ends: bars after that don't count against it)
 *     at      when the chart's first bar starts, in seconds
 *     bar     which bar of the song that is (from 0)
 *     bpm, offset, map: how the song should count its beats for this to fit
 *     off     (a song with tempo changes only) how many beats the chart's bar lines are after the song's
 */
export function lineUp(charts, hits, song, duration, barLen = 4) {
  const all = [...hits].sort((a, b) => a.t - b.t);        // (following the band needs the cymbals too)
  hits = all.filter(h => h.s in DRUMS);
  if (hits.length < 16 || !song.bpm) return null;
  let best = null, drifts = null; const scores = charts.map(() => 0);
  const compare = (g, speed, step = STEP, least = 0) => {
    const grid = song.tempos ? gridFor(song) : new Grid(g), heard = hits.map(h => ({ d: DRUMS[h.s], b: grid.beatAt(h.t) }));
    charts.forEach((c, which) => {
      const notes = onePerPlace(c.notes), fit = notes.length >= 16 && slide(notes, heard, grid.beatAt(duration), g.bpm, step);
      if (!fit || fit.score < least) return;
      scores[which] = Math.max(scores[which], fit.score);
      if (!best || fit.score > best.score + 0.005) best = { ...fit, which, speed, grid, g, ...(step < STEP && { from: fit.from + lean(notes, heard, fit.from) }) };
    });
  };
  // First as the song counts now. If nothing fits and it's counted at one fixed tempo, perhaps the band drifts: then follow it.
  // With tempo changes you set yourself, the song's beats and bars are taken as they are.
  for (const follow of song.tempoMap ? [true] : song.tempos ? [false] : [false, true]) for (const speed of song.tempos ? [1] : SPEEDS) {
    if (follow && !song.tempoMap && (best?.score >= GOOD || !(drifts ??= !!mapFor(all, { bpm: song.bpm, offset: song.offset || 0, meter: [4, 4] }, duration)))) break;      // (mapFor gives nothing for a song played to a click)
    const g = speedOf(song, speed, all, duration, follow); if (!g) continue;
    compare(g, speed);
  }
  // If you typed the tempo, nobody has said yet where the beats fall. Then find that from the hits, and as it's only roughly
  // right, slide the chart along in 32nds instead of beats, and then line it up exactly. Worth a try too if nothing fitted so far. More places
  // to try means more chances of a lucky match (up to 0.45 on ten wrong songs), so here it has to fit a bit better.
  if ((!song.offset || !(best?.score >= GOOD)) && !song.tempos && !song.tempoMap && !song.oneSet) for (const speed of SPEEDS) {
    const g = speedOf(song, speed, all, duration, false); if (!g) continue;
    const { bpm, offset } = fitSteady(all, g); compare({ bpm, offset, map: null }, speed, STEP / 8, GOOD + 0.05);
  }
  if (!best) return null;
  if (song.tempos) {
    // Those changes hang on the song's bar numbers, so nothing is renumbered: the chart starts at the nearest bar line.
    const bars = barsOf(song), line = bars.nearestLine(best.from);
    return { which: best.which, speed: 1, score: best.score, heard: best.heard, scores, at: best.grid.secAt(best.from), bar: bars.barAt(line), bpm: song.bpm,
      offset: song.offset || 0, map: null, off: best.from - line };
  }
  // Renumber the song's beats so the chart's bar lines are the song's bar lines. Bar 1 is the
  // first whole bar in the recording. (A quarter beat of slack: a song can start right on beat 1.)
  const { from, grid, g } = best, at = grid.secAt(from), bar = Math.floor((from - grid.beatAt(0) + 0.25) / barLen), move = bar * barLen - from;
  const map = g.map ? { ...g.map, first: g.map.first + move } : null;
  return { which: best.which, speed: best.speed, score: best.score, heard: best.heard, scores, at, bar, bpm: g.bpm,
    offset: Math.round(grid.secAt(-move) * 1000) / 1000, map };
}

/** The song's beats, counted at another speed. follow: beat by beat, as the band plays, or at one fixed tempo. */
function speedOf(song, x, hits, duration, follow) {
  const own = { bpm: song.bpm, offset: song.offset || 0, map: song.tempoMap || null };
  if (x === 1 && !!own.map === follow) return own;                                // leave what's there alone: you may have set it by hand
  const bpm = Math.round(song.bpm * x * 100) / 100;
  if (bpm < 35 || bpm > 320) return null;
  // Follow the band again at this speed. Splitting the old beats in two would assume
  // that every second half-beat is exactly in the middle.
  const map = follow && mapFor(hits, { bpm, offset: own.offset, meter: [4, 4] }, duration, null, true);
  if (follow && !map) return null;
  const mid = map && Math.round(600 * (map.times.length - 1) / (map.times[map.times.length - 1] - map.times[0])) / 10;      // the average tempo, for the song page
  return { bpm: map ? mid : bpm, offset: own.offset, map };
}

/** Kicks and snares, each place once. */
function onePerPlace(notes) {
  const seen = new Map();
  for (const n of notes) if (n.s in DRUMS) seen.set(`${DRUMS[n.s]}:${Math.round(n.b * STEP)}`, { d: DRUMS[n.s], k: Math.round(n.b * STEP) });
  return [...seen.values()];
}

/** How far the hits are from the notes they match, in beats: the middle value, so a few wrong matches don't matter. */
function lean(notes, heard, from) {
  const off = [];
  for (const { d, k } of notes) {
    let near = 1; for (const h of heard) if (h.d === d) { const x = h.b - from - k / STEP; if (Math.abs(x) < Math.abs(near)) near = x; }
    if (Math.abs(near) < 0.15) off.push(near);
  }
  return off.length ? off.sort((a, b) => a - b)[off.length >> 1] : 0;
}

/** Slide the chart along, a beat at a time (or another `step`); the best place wins, the earliest on a tie. */
function slide(notes, heard, end, bpm, step) {
  // How far off a hit may be: 50 ms, but never more than half a 16th, or neighbors would count.
  const slack = Math.max(1, Math.round(Math.min(0.05 * bpm / 60, 0.125) * STEP)), before = 16 * STEP;     // (the recording may start up to 4 bars into the chart)
  const size = Math.ceil(Math.max(end, 0) * STEP) + 2 * before, at = [0, 1].map(() => new Uint8Array(size)), sum = new Uint32Array(size + 1);
  for (const { d, b } of heard) {
    const k = Math.round(b * STEP) + before; if (k < 0 || k >= size) continue;
    sum[k + 1]++;
    for (let j = Math.max(0, k - slack); j <= Math.min(size - 1, k + slack); j++) at[d][j] = 1;
  }
  for (let i = 0; i < size; i++) sum[i + 1] += sum[i];
  const clip = k => Math.max(0, Math.min(size, k)), lo = Math.min(...notes.map(n => n.k)), hi = Math.max(...notes.map(n => n.k));
  let best = null;
  for (let o = 0; o < size - before; o += step) {
    let hit = 0; for (const { d, k } of notes) if (at[d][o + k]) hit++;
    const inside = sum[clip(o + hi + slack + 1)] - sum[clip(o + lo - slack)];          // the recording's hits during the chart
    const score = 2 * hit / (notes.length + Math.max(inside, hit));
    if (!best || score > best.score + 1e-9) best = { score, heard: hit / Math.max(1, notes.filter(({ k }) => o + k >= before && o + k < size - before).length), from: (o - before) / STEP };
  }
  return best;
}
