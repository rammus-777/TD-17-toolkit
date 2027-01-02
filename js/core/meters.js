/* =====================================================================
   meters.js — where the bar lines are, and where meter and tempo change
   ---------------------------------------------------------------------
   WHY THIS EXISTS
   The Toolkit used to give a song one meter, so "which bar is beat 40
   in?" was a division: 40 ÷ 4. That stops working as soon as one bar of
   7/8 sits among the 4/4 bars, because every bar after it starts half a
   beat earlier. `Bars` answers the question for both kinds of song, so the
   notation, the grid, the click and the loops can all ask it instead
   of each doing their own sums.

   HOW A SONG STORES IT
       song.meter  = [4, 4]                         the meter it starts in
       song.meters = [{ bar: 11, meter: [7, 8] },   from bar 12 on: 7/8
                      { bar: 12, meter: [4, 4] }]   from bar 13 on: 4/4
   `bar` counts from 0 here, because that makes the sums simpler. On screen
   bars count from 1. A song that never changes has no `meters` at all, so
   songs saved before this existed need no conversion.

   TEMPO CHANGES work the same way, next to the song's BPM:
       song.bpm    = 120                            the tempo it starts at
       song.tempos = [{ bar: 32, bpm: 150 }]        from bar 33 on: 150
   An entry can also have `gap`: this many seconds more (or, below zero,
   fewer) before its bar starts than the tempo before it says. Bands often
   take a breath before a new section, and without it the click would be
   off from there on. The beat just before the change is stretched to
   fill the gap.

   WHY CHANGES BELONG TO A BAR NUMBER, NOT TO A MOMENT IN THE SONG
   A chart or tab says "bar 12: 7/8". If you correct bar 12, the changes
   after it should stay at their printed bar numbers and slide along with the bar
   lines. Tied to moments in time, they'd end up in the middle of a bar.

   BEATS AND CELLS
   All positions in the app are counted in quarter notes ("beats"). A "cell"
   is the piece of a bar that gets its own division (16ths, triplets …):
   one quarter note, counted from the START OF THE BAR. A 7/8 bar is three
   and a half quarter notes, so it has three whole cells and a half one. The
   next bar's cells start right after it, halfway between two counts of the
   old grid. In 4/4 the cells are simply the beats.
   ===================================================================== */

import { Grid } from './tempomap.js';

const r6 = x => Math.round(x * 1e6) / 1e6;

/** How long a bar of this meter is, in quarter notes. 7/8 → 3.5 */
export const barLength = ([n, d]) => n * 4 / d;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
export const nameOfMeter = m => m.join('/');
/** The note values a meter can be counted in (the bottom number). */
export const DENOMS = [2, 4, 8, 16];
export const MAX_TOP = 32;
export const validMeter = ([n, d]) => Number.isInteger(n) && n >= 1 && n <= MAX_TOP && DENOMS.includes(d);

/**
 * One click of the metronome, in quarter notes: what a drummer would count.
 *   x/4: the quarter note, x/2: the half note
 *   6/8, 9/8, 12/8 …: the dotted quarter (three 8ths)
 *   5/8, 7/8 …: the 8th
 *   x/16: 8ths as well, because clicking every 16th is a buzz at fast tempos.
 *     An odd one, such as 7/16, ends with a short click. 6/16, 9/16 … count in
 *     dotted 8ths, like 6/8 does in dotted quarters.
 */
export function pulseOf([n, d]) {
  const three = n % 3 === 0 && n > 3;
  if (d === 8) return three ? 1.5 : 0.5;
  if (d === 16) return three ? 0.75 : 0.5;
  return 4 / d;
}

export class Bars {
  constructor(meter = [4, 4], changes = []) {
    // Stretches of bars in one meter: the first bar of each, and the beat it starts on.
    this.parts = [{ bar: 0, beat: 0, meter, len: barLength(meter) }];
    for (const c of changes || []) {
      const p = this.parts[this.parts.length - 1];
      this.parts.push({ bar: c.bar, beat: r6(p.beat + (c.bar - p.bar) * p.len), meter: c.meter, len: barLength(c.meter) });
    }
  }
  /** Does the meter change anywhere? */
  get varied() { return this.parts.length > 1; }

  // The stretch that holds a bar or a beat. (Halving the list each time: a song can have 50
  // changes, and the waveform asks this hundreds of times per picture.)
  // Everything before bar 1, such as a pickup, counts as the first meter.
  _find(key, x) {
    let lo = 0, hi = this.parts.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.parts[m][key] <= x) lo = m; else hi = m - 1; }
    return this.parts[lo];
  }
  /** The beat a bar starts on. */
  start(bar) { const p = this._find('bar', bar); return r6(p.beat + (bar - p.bar) * p.len); }
  len(bar) { return this._find('bar', bar).len; }
  meterOf(bar) { return this._find('bar', bar).meter; }
  /** The bar a beat falls in. A hair before a bar line (rounding) counts as on it. */
  barAt(beat) { const p = this._find('beat', beat + 1e-6); return p.bar + Math.floor((beat - p.beat) / p.len + 1e-6); }
  /** Like barAt, with how far into the bar: 11.5 is halfway through bar index 11. */
  pos(beat) { const b = this.barAt(beat); return b + Math.max(0, beat - this.start(b)) / this.len(b); }
  /** The cell a beat falls in: { k: the beat it starts on, len: 1, or less at the end of an odd bar, bar }. */
  cellAt(beat) {
    const bar = this.barAt(beat), s = this.start(bar), i = Math.max(0, Math.floor(beat - s + 1e-6));
    return { k: r6(s + i), len: r6(Math.min(1, this.len(bar) - i)), bar };
  }
  /** All the cells of one bar. */
  cells(bar) {
    const s = this.start(bar), L = this.len(bar), out = [];
    for (let i = 0; i < L - 1e-6; i++) out.push({ k: r6(s + i), len: r6(Math.min(1, L - i)), bar });
    return out;
  }
  /** The nearest beat you'd count: the start of this cell or of the next. Loops snap to these. */
  nearest(beat) { const c = this.cellAt(beat); return beat - c.k < c.len / 2 ? c.k : r6(c.k + c.len); }
  /** The nearest bar line. */
  nearestLine(beat) { const b = this.barAt(beat), s = this.start(b), e = this.start(b + 1); return beat - s < e - beat ? s : e; }
}

// Making a Bars or a Grid is cheap but they're asked for constantly, so each song and score keeps its last one.
const kept = new WeakMap(), keptGrids = new WeakMap();
/** The bars of a song or a score: anything with `meter` and maybe `meters`. */
export function barsOf(x) {
  const k = kept.get(x);
  if (k && k.meter === x.meter && k.meters === x.meters) return k.bars;
  const bars = new Bars(x.meter || [4, 4], x.meters);
  kept.set(x, { meter: x.meter, meters: x.meters, bars });
  return bars;
}

/**
 * The Grid of a song or a score: seconds to beats and back, whichever way its tempo is
 * described. (A song calls its map of beats `tempoMap`, a score calls it `map`.)
 */
export function gridFor(x) {
  const now = [x.bpm, x.offset || 0, x.tempoMap || x.map || null, x.tempos, x.meter, x.meters], k = keptGrids.get(x);
  if (k && now.every((v, i) => v === k.now[i])) return k.grid;
  const grid = new Grid({ bpm: now[0], offset: now[1], map: now[2], knots: x.tempos && knotsOf(x) });
  keptGrids.set(x, { now, grid });
  return grid;
}
// Tempo changes → the straight stretches between them (see Grid).
function knotsOf(x) {
  const bars = barsOf(x), out = [{ beat: 0, sec: x.offset || 0, per: 60 / x.bpm, bpm: x.bpm }];
  const add = (beat, per, bpm) => { const p = out[out.length - 1]; out.push({ beat, sec: p.sec + (beat - p.beat) * p.per, per, bpm }); };
  for (const c of x.tempos) {
    const beat = bars.start(c.bar), p = out[out.length - 1];
    if (c.gap) {
      // One beat is stretched or squeezed. To start much earlier, more of them are, so none gets shorter than half.
      const len = Math.min(beat - p.beat, Math.max(1, -c.gap / (p.per / 2)));
      add(beat - len, Math.max(p.per / 4, p.per + c.gap / len), p.bpm);
    }
    add(beat, 60 / c.bpm, c.bpm);
  }
  return out;
}

/**
 * Everything the players, the waveform and the editor need to know about a song's beats.
 * `grid` turns seconds into beats and back, `bars` turns beats into bars. song.tempoMap is only
 * there if the band speeds up and slows down (see tempomap.js), song.tempos if you set tempo changes.
 * Without a BPM there are no beats: null.
 */
export function beatInfo(song) {
  if (!song.bpm) return null;
  const meter = song.meter || [4, 4], offset = song.offset || 0, map = song.tempoMap || null;
  return { bpm: song.bpm, offset, meter, beatsPerBar: barLength(meter), map, bars: barsOf(song), grid: gridFor(song) };
}

/* =====================================================================
   CHANGING THE LIST
   These return { meter, meters } and leave what they're given alone.
   `meters` is undefined when there are no changes, so it isn't saved.
   ===================================================================== */

// In order, with changes that change nothing taken out.
function tidy(meter, list) {
  const out = []; let now = meter;
  for (const c of [...list].sort((a, b) => a.bar - b.bar)) if (!same(c.meter, now)) { out.push(c); now = c.meter; }
  return { meter, meters: out.length ? out : undefined };
}

/**
 * Use meter `m` from `bar` (counted from 0) on.
 *   count  for this many bars, then back to what those bars had before.
 *          0 = until the next change, or the end of the song
 */
export function setMeter(x, bar, m, count = 0) {
  bar = Math.max(0, bar);                           // a pickup belongs to bar 1
  const end = bar + count, after = barsOf(x).meterOf(end);
  let meter = x.meter || [4, 4];
  const list = (x.meters || []).filter(c => c.bar !== bar && !(c.bar > bar && c.bar < end));
  if (count && !list.some(c => c.bar === end)) list.push({ bar: end, meter: after });
  if (bar === 0) meter = m; else list.push({ bar, meter: m });
  return tidy(meter, list);
}
/** Take out the change at `bar`: the meter before it carries on. */
export const removeMeter = (x, bar) => tidy(x.meter || [4, 4], (x.meters || []).filter(c => c.bar !== bar));
/** Move everything `by` bars later (used when a chart starts at a later bar of the song). `beats` is how far that is. */
export function shiftMeters(x, by) {
  const from = barsOf(x), list = (x.meters || []).map(c => ({ bar: c.bar + by, meter: c.meter }));
  return { ...tidy(from.meterOf(Math.max(0, -by)), list.filter(c => c.bar > 0)),
    beats: by > 0 ? by * from.len(0) : -from.start(-by) };
}
export const sameMeters = (a, b) => same(a.meter || [4, 4], b.meter || [4, 4]) && JSON.stringify(a.meters || []) === JSON.stringify(b.meters || []);

/* ---------- the same for tempo: these return { bpm, tempos } ---------- */

export const MIN_BPM = 20, MAX_BPM = 400;
const r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;
/** The tempo of a bar, in quarter notes per minute. */
export function tempoOf(x, bar) { let bpm = x.bpm; for (const c of x.tempos || []) if (c.bar <= bar) bpm = c.bpm; return bpm; }
// In order, without changes that change nothing. (One with a gap does something, even at the same tempo.)
function tidyTempos(bpm, list) {
  const out = []; let now = bpm;
  for (const c of [...list].sort((a, b) => a.bar - b.bar)) if (c.bpm !== now || c.gap) { const { gap, ...rest } = c; out.push(gap ? c : rest); now = c.bpm; }
  return { bpm, tempos: out.length ? out : undefined };
}
/** Use this tempo from `bar` (counted from 0) on. `count`: for this many bars, then back to what it was. 0 = until the next change. */
export function setTempo(x, bar, bpm, count = 0) {
  bar = Math.max(0, bar); bpm = r2(bpm);
  const end = bar + count, after = tempoOf(x, end), all = x.tempos || [], gap = all.find(c => c.bar === bar)?.gap;
  const list = all.filter(c => c.bar !== bar && !(c.bar > bar && c.bar < end));
  if (count && !list.some(c => c.bar === end)) list.push({ bar: end, bpm: after });
  if (bar > 0) list.push({ bar, bpm, gap });
  return tidyTempos(bar ? x.bpm : bpm, list);
}
export const removeTempo = (x, bar) => tidyTempos(x.bpm, (x.tempos || []).filter(c => c.bar !== bar));
/** Make the change at `bar` start exactly at `sec` in the recording. */
export function startTempoAt(x, bar, sec) {
  const off = sec - gridFor(x).secAt(barsOf(x).start(bar));
  return tidyTempos(x.bpm, (x.tempos || []).map(c => c.bar === bar ? { ...c, gap: r3((c.gap || 0) + off) } : c));
}
/** Move everything `by` bars later (a chart that starts at a later bar of the song). */
export const shiftTempos = (x, by) => tidyTempos(tempoOf(x, Math.max(0, -by)), (x.tempos || []).map(c => ({ ...c, bar: c.bar + by })).filter(c => c.bar > 0));
/**
 * The whole song counted `f` times as fast (2 or 1/2). Nothing moves in the recording, so a change
 * at beat 64 is at beat 128 now. `exact` is false if one didn't land on a bar line: it's then on the nearest.
 */
export function speedTempos(x, f) {
  const bars = barsOf(x); let exact = true;
  const list = (x.tempos || []).map(c => { const b = bars.start(c.bar) * f, line = bars.nearestLine(b); if (Math.abs(line - b) > 1e-3) exact = false; return { ...c, bar: Math.max(1, bars.barAt(line)), bpm: r2(c.bpm * f) }; });
  return { ...tidyTempos(r2(x.bpm * f), list), exact };
}
export const sameTempos = (a, b) => JSON.stringify(a.tempos || []) === JSON.stringify(b.tempos || []);
