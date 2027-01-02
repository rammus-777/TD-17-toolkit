/* =====================================================================
   tempomap.js — following a band that speeds up and slows down
   ---------------------------------------------------------------------
   WHY THIS EXISTS
   The Toolkit used to describe a song's tempo with two numbers: BPM, and
   when beat 1 happens. That's exact for music recorded to a click. A band
   playing together drifts: on one funk recording we checked, the chorus
   sits at 105 BPM and the verse pushes to 110. With one fixed tempo the
   bar lines are a whole beat out within a minute, and a perfectly heard
   drum part is then written in the wrong places.

   A "tempo map" is the cure: simply a list of when every beat happens.
       map = { first: -2, times: [0.31, 0.88, 1.44, …] }
   `first` is the number of the first beat in the list (beat 0 is beat 1 of
   bar 1; a pickup before it counts backward).

   The third kind is a song with tempo changes set by hand: 120 BPM, and
   from bar 33 on 150. Its tempo is steady between the changes, so it's
   described by "knots": the points where one straight stretch meets the
   next. core/meters.js works them out, because changes hang on bar numbers.

   Grid hides the difference. It answers "which beat is at 12.3 seconds?"
   and "when is beat 40?" for all three kinds of song, so no other part of
   the app needs to know which kind it has.

   trackBeats() makes a map from the drum hits the transcriber heard.
   ===================================================================== */

/** Converts between seconds and beats. Without a map or knots it's plain arithmetic. */
export class Grid {
  /** knots: [{ beat, sec, per: seconds per beat from here on, bpm: the tempo to show }], in order */
  constructor({ bpm, offset = 0, map = null, knots = null }) {
    this.bpm = bpm; this.offset = offset;
    this.map = map?.times?.length > 1 ? map : null;
    this.knots = knots?.length > 1 ? knots : null;
  }
  /** Does the tempo change anywhere? */
  get varied() { return !!(this.map || this.knots); }
  // The stretch that holds a beat or a moment (key: 'beat' or 'sec'). Before the first one, the first one counts.
  _knot(key, x) {
    const k = this.knots; let lo = 0, hi = k.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (k[m][key] <= x) lo = m; else hi = m - 1; }
    return k[lo];
  }
  beatAt(sec) {
    if (this.knots) { const k = this._knot('sec', sec); return k.beat + (sec - k.sec) / k.per; }
    if (!this.map) return (sec - this.offset) * this.bpm / 60;
    const { first, times: t } = this.map, n = t.length;
    // Before the first or after the last known beat: carry on at the nearest tempo.
    if (sec <= t[0]) return first + (sec - t[0]) / (t[1] - t[0]);
    if (sec >= t[n - 1]) return first + n - 1 + (sec - t[n - 1]) / (t[n - 1] - t[n - 2]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= sec) lo = m; else hi = m; }
    return first + lo + (sec - t[lo]) / (t[hi] - t[lo]);
  }
  secAt(beat) {
    if (this.knots) { const k = this._knot('beat', beat); return k.sec + (beat - k.beat) * k.per; }
    if (!this.map) return this.offset + beat * 60 / this.bpm;
    const { first, times: t } = this.map, n = t.length, k = beat - first;
    const i = Math.max(0, Math.min(n - 2, Math.floor(k)));
    return t[i] + (k - i) * (t[i + 1] - t[i]);
  }
  /** The tempo around one moment: the average over the nearest two bars or so,
      since single beats jitter too much to be worth showing. */
  bpmAt(sec) {
    if (this.knots) return this._knot('sec', sec + 1e-6).bpm;      // (a hair after, so that the first moment of a change shows the new tempo)
    if (!this.map) return this.bpm;
    const t = this.map.times, k = this.beatAt(sec) - this.map.first;
    const a = Math.max(0, Math.min(t.length - 9, Math.floor(k) - 4)), b = Math.min(t.length - 1, a + 8);
    return 60 * (b - a) / (t[b] - t[a]);
  }
}

/**
 * A line for the shared clock to follow (see follow() in transport.js), for a song whose tempo
 * isn't the same throughout: when each beat will sound, as far ahead as you like.
 *   out, sec   at audio time `out`, the song is at `sec` seconds …
 *   rate       … and plays at this speed (1 = as recorded)
 *   lead       what comes just before that moment. At a loop's repeat: the second where the loop
 *              ends, so the last clicks keep the tempo they had. Otherwise it's a count-in, at
 *              the tempo the song comes in with.
 */
export function lineFor(grid, { out, sec, rate, lead = null }) {
  const b0 = grid.beatAt(sec), per = 60 / (grid.bpmAt(sec) * rate), end = lead == null ? 0 : grid.beatAt(lead);
  return {
    timeAt: b => b >= b0 - 1e-9 ? out + (grid.secAt(b) - sec) / rate
      : lead == null ? out - (b0 - b) * per : out - (lead - grid.secAt(end - (b0 - b))) / rate,
    beatAt: t => t >= out ? grid.beatAt(sec + (t - out) * rate)
      : lead == null ? b0 - (out - t) / per : b0 - (end - grid.beatAt(lead - (out - t) * rate))
  };
}

/* How much each sound says about where the beat is. Kick and snare carry
   the time; hi-hats fill in the gaps between. */
const WEIGHT = { kick: 1, snare: 1, rimshot: 1, crash: 1, sideStick: 0.8, hihat: 0.6, hihatHalf: 0.6, hihatOpen: 0.6, ride: 0.6, rideBell: 0.6, rideCrash: 1, tomCrossStick: 0.8 };

/**
 * Drum hits → when every beat happens.
 *   hits      [{ t, s, strength }] from the transcriber
 *   guess     { bpm, offset } from the tempo detector: the map stays within
 *             15% of this tempo
 *   duration  of the song, in seconds
 * Returns { map, low, high, drift } or null if there's too little to go on.
 * low/high: the slowest and fastest stretch, in BPM. drift: the furthest (in
 * beats) the music strays from the best single fixed tempo.
 *
 * HOW: every way of placing the beats is a path through the song, one step per
 * beat. A path earns points when its beats, and the 8ths and 16ths
 * between them, land on hits, and pays for changing speed. Working forward
 * through the song and remembering only the best way to reach each moment
 * finds the best path of all without trying them one by one ("dynamic programming").
 */
export function trackBeats(hits, guess, duration) {
  if (hits.length < 16 || !guess?.bpm) return null;
  const DT = 0.005, N = Math.ceil((duration + 1) / DT);      // work in steps of 5 ms
  // Hits as a curve with a small hill around each one. The hill has a sharp
  // tip (reward being exact) and a wide foot (so a near miss still pulls).
  const env = new Float32Array(N + 400);
  for (const h of hits) {
    const c = h.t / DT, w = (WEIGHT[h.s] ?? 0.4) * Math.min(1, 0.4 + (h.strength ?? 0.6));
    for (let i = Math.max(0, Math.round(c) - 16); i <= Math.round(c) + 16; i++) {
      const d = (i - c) * DT, v = w * (0.7 * Math.exp(-0.5 * (d / 0.012) ** 2) + 0.3 * Math.exp(-0.5 * (d / 0.03) ** 2));
      if (v > env[i]) env[i] = v;
    }
  }
  const p0 = 60 / guess.bpm / DT, lo = Math.round(p0 * 0.87), P = Math.round(p0 * 1.15) - lo + 1;
  // A beat's own spot counts most, then the 8th between, then the 16ths.
  const SUB = [[0, 1], [0.5, 0.6], [0.25, 0.35], [0.75, 0.35]];
  const best = new Float32Array(N * P).fill(-1e9), from = new Int8Array(N * P), FREE = 3 * p0;
  const start = hits[0].t / DT;
  for (let t = 0; t < N; t++) for (let p = 0; p < P; p++) {
    const len = lo + p, s = t - len;
    // Anywhere up to the first hits may be the first beat.
    let b = t <= start + FREE ? 0 : -1e9, f = 9;
    if (s >= 0) for (let d = -2; d <= 2; d++) {
      const q = p + d; if (q < 0 || q >= P) continue;
      const v = best[s * P + q] - 0.12 * Math.abs(d) - 0.05 * d * d;
      if (v > b) { b = v; f = d; }
    }
    let gain = 0;
    for (const [u, w] of SUB) gain += w * env[Math.round(t + u * len)];
    best[t * P + p] = b + gain - 0.35; from[t * P + p] = f;
  }
  // Read the best path backward from its best end.
  const last = hits[hits.length - 1].t / DT; let t = 0, p = 0, bv = -1e9;
  for (let i = Math.max(0, Math.round(last - 2 * p0)); i < Math.min(N, last + p0); i++) for (let q = 0; q < P; q++) if (best[i * P + q] > bv) { bv = best[i * P + q]; t = i; p = q; }
  let times = [];
  for (;;) { times.push(t * DT); const f = from[t * P + p]; if (f === 9) break; t -= lo + p; p += f; if (t < 0) break; }
  times.reverse();
  if (times.length < 12) return null;
  times = settle(times, hits);

  // Carry the beats on to both ends of the recording.
  const gap = (a, b) => (times[b] - times[a]) / (b - a), g0 = gap(0, Math.min(8, times.length - 1)), g1 = gap(Math.max(0, times.length - 9), times.length - 1);
  while (times[0] - g0 > -0.05) times.unshift(times[0] - g0);
  while (times[times.length - 1] + g1 < duration) times.push(times[times.length - 1] + g1);

  // The steadiest view of the tempo is over 8 beats at a time.
  const local = []; for (let i = 8; i < times.length; i += 4) local.push(480 / (times[i] - times[i - 8]));
  // The best single tempo is the straight line through all the beats; drift is the furthest anything gets from it.
  const n = times.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
  times.forEach((y, x) => { sx += x; sy += y; sxx += x * x; sxy += x * y; });
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx), icpt = (sy - slope * sx) / n;
  const drift = Math.max(...times.map((y, x) => Math.abs(y - icpt - slope * x))) / slope;
  return { map: { first: 0, times: times.map(x => Math.round(x * 1e4) / 1e4) }, low: Math.min(...local), high: Math.max(...local), bpm: 60 / slope, drift };
}

/** Fine-tune: each beat moves to where the hits around it say it is (a straight-line fit over about a bar either side). */
function settle(times, hits) {
  for (let round = 0; round < 2; round++) {
    const g = new Grid({ map: { first: 0, times } }), pts = [];
    for (const h of hits) {
      const b = g.beatAt(h.t), q = Math.round(b * 4) / 4;
      if (Math.abs(b - q) < 0.09) pts.push([q, h.t, WEIGHT[h.s] ?? 0.4]);
    }
    let a = 0;
    times = times.map((t0, k) => {
      while (a < pts.length && pts[a][0] < k - 3) a++;
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = a; i < pts.length && pts[i][0] <= k + 3; i++) {
        const [q, t, w0] = pts[i], x = q - k, w = w0 * (1 - Math.abs(x) / 3.5); n += w; sx += w * x; sy += w * t; sxx += w * x * x; sxy += w * x * t;
      }
      const den = n * sxx - sx * sx;
      if (n < 2 || den < 0.05) return t0;
      const t = (sy * sxx - sx * sxy) / den;
      return Math.abs(t - t0) < 0.06 ? t : t0;
    });
    for (let i = 1; i < times.length; i++) if (times[i] <= times[i - 1] + 0.05) return times;   // never let beats cross
  }
  return times;
}

/**
 * Number the beats so that beat 0 is the first beat of a bar.
 * The kick usually marks "1", so the position in the bar with the most (and
 * strongest) kicks wins, with crashes as a second clue. It's only a guess, which is
 * why the song page lets you move beat 1.
 */
export function findOne(map, hits, beatsPerBar) {
  const g = new Grid({ map }), votes = new Array(beatsPerBar).fill(0);
  for (const h of hits) {
    const w = { kick: 1, crash: 2.5, snare: -0.3 }[h.s]; if (!w) continue;
    const b = g.beatAt(h.t), k = Math.round(b); if (Math.abs(b - k) > 0.12) continue;
    votes[((k % beatsPerBar) + beatsPerBar) % beatsPerBar] += w * (h.strength ?? 1);
  }
  return startAt(map, votes.indexOf(Math.max(...votes)), beatsPerBar);
}
/**
 * Renumber so a bar starts at `sec`. Nobody hits the spot exactly, so it moves to
 * the nearest beat. If that's clearly too far, the tracker must have followed the
 * 16ths between the beats, and the nearest 16th is used instead.
 */
export function setOne(map, sec, beatsPerBar) {
  return startAt(map, beatNear(map, sec), beatsPerBar);
}
// The beat at `sec`, in the map's own numbering (see setOne for the rounding).
function beatNear(map, sec) {
  const k = new Grid({ map }).beatAt(sec) - map.first, near = Math.round(k);
  return (Math.abs(k - near) < 0.17 ? near : Math.round(k * 4) / 4) + map.first;
}
/**
 * The same for a song whose meter changes. Its changes hang on bar numbers, so the
 * bars have to keep theirs: everything moves just far enough to bring the
 * nearest bar line to `sec`, or (if `line` is given) that beat number.
 *   bars   from core/meters.js
 */
export function setLine(map, sec, bars, line = null) {
  const k = beatNear(map, sec);
  return { ...map, first: map.first + (line ?? bars.nearestLine(k)) - k };
}
// Renumber so that beat `k` starts a bar, and bar 1 is the first whole bar of the recording.
function startAt(map, k, beatsPerBar) {
  const before = (((k - map.first) % beatsPerBar) + beatsPerBar) % beatsPerBar;   // beats before the first bar line
  return { ...map, first: before ? -before : 0 };
}
/** Move every beat earlier or later by the same amount. */
export const shiftMap = (map, sec) => ({ ...map, times: map.times.map(t => Math.round((t + sec) * 1e4) / 1e4) });
export const sameMap = (a, b) => (!a && !b) || (!!a && !!b && a.first === b.first && a.times.length === b.times.length && a.times[0] === b.times[0] && a.times.at(-1) === b.times.at(-1));

/**
 * How neatly do the hits sit on the 16ths of these beats? 1 = exactly, 0 = anywhere.
 * Think of each 16th as one turn of a clock face, and each hit as a hand pointing
 * at where in the turn it fell. If the hits are on the grid, the hands all
 * point the same way and their average is long; if not, they cancel out.
 * (On our test songs the right tempo scores 0.77 or more, a wrong one 0.15 or less.)
 */
export function neatness(map, hits) {
  const g = new Grid({ map }); let x = 0, y = 0;
  for (const h of hits) { const a = 2 * Math.PI * 4 * g.beatAt(h.t); x += Math.cos(a); y += Math.sin(a); }
  return hits.length ? Math.hypot(x, y) / hits.length : 0;
}

/** How much of the music comes back, on the same drum, `lag` beats later (0…1). */
function repeats(map, hits, lag) {
  const g = new Grid({ map }), seen = new Set(), at = [];
  for (const h of hits) { const k = Math.round(g.beatAt(h.t) * 4); at.push([k, h.s]); seen.add(k + h.s); }
  return at.filter(([k, s]) => seen.has(k + lag * 4 + s)).length / at.length;
}

/**
 * The tempo detector's classic mistake is to count a beat that's 2/3 or 3/4 as fast as the
 * real one (or 3/2, 4/3). In Latin music it's easy to see why: a clave or a tumbao is full
 * of notes three 8ths apart, and those make a convincing beat of their own.
 * So if NOTHING lines up at the tempo we were given, try those four.
 * Returns a better trackBeats() result, or null to keep the one we have.
 */
function otherTempo(hits, song, duration, now, bpb) {
  if (neatness(now.map, hits) >= 0.35) return null;      // it fits well enough: leave it alone
  let best = null, top = 0.6;
  for (const x of [3 / 2, 4 / 3, 3 / 4, 2 / 3]) {
    const r = trackBeats(hits, { ...song, bpm: song.bpm * x }, duration), fit = r ? neatness(r.map, hits) : 0;
    // A song in triplets also looks neat at 3/2 of its tempo, and mustn't be changed.
    // The bars tell them apart: at the right tempo the music repeats every bar, and
    // at the wrong one it repeats after a bar of the tempo we started with.
    const old = Math.round(bpb * r?.bpm / song.bpm * 4) / 4;
    if (fit > top && repeats(r.map, hits, bpb) > repeats(r.map, hits, old)) {
      // The faster tempos go first, and a slower one has to be clearly better: half the
      // right tempo always looks a bit neater, because its 16ths are twice as far apart.
      best = r; top = fit + 0.15;
    }
  }
  return best;
}

/**
 * Is a tempo the app worked out itself counted at the right speed?
 *
 * TWICE AS FAST. Ask people to tap along to fast metal and many will tap at half speed, and
 * so does the detector: it prefers tempos near 120. But a blast beat at 200 BPM
 * counted as 100 comes out as a page full of 32nds, and its triplets don't fit the
 * grid at all. The clue is in the drums: if a good share of the kick, snare and tom
 * hits fall on the 32nds BETWEEN the 16ths, the beat is being counted too slowly.
 * (On a metal album with printed tempos, about 4 in 10 do when the tempo is halved.
 * Funk and rock ghost notes sit on the 16ths.)
 * Also tries the 2/3 and 3/4 mistakes, see otherTempo().
 *
 * Never use this on a tempo someone typed in.
 * Returns the corrected { bpm, offset }, or null if the tempo is fine.
 */
export function rightSpeed(hits, song, duration) {
  const drums = hits.filter(h => ['kick', 'snare', 'rimshot', 'tomHigh', 'tomMid', 'tomFloor'].includes(h.s));
  if (drums.length < 60) return null;
  // First suppose it was recorded to a click. If the hits ignore the detected tempo
  // completely but line up at 3/2 of it (or 4/3 …), that settles it.
  const fits = x => fitSteady(hits, { bpm: song.bpm * x, offset: song.offset || 0 });
  let base = fits(1), grid, moved = false;
  if (base.v < 0.1) for (const x of [3 / 2, 4 / 3, 3 / 4, 2 / 3]) { const f = fits(x); if (f.v > 0.2 && f.v > base.v + 0.1) { base = f; moved = true; } }     // faster ones first: a slower one must be clearly better
  // Slowed down to a crawl? Then it's the same beat counted in half notes: 110, not 55.
  if (moved && base.bpm < 70) { const f = fitSteady(hits, { bpm: base.bpm * 2, offset: song.offset || 0 }); if (f.v > 0.2) base = f; }
  if (isSteady(hits, base)) grid = new Grid(base);
  else {
    // Not to a click: follow the beat instead.
    const r = trackBeats(hits, song, duration); if (!r) return null;
    const other = otherTempo(hits, song, duration, r, song.meter ? song.meter[0] * 4 / song.meter[1] : 4);
    grid = new Grid({ map: (other || r).map }); base = { ...base, bpm: other ? other.bpm : song.bpm }; moved = false;      // (mapFor() corrects this kind itself)
  }
  // Twice as fast? Two clues are needed: many hits fall between the 16ths, and the hits
  // as a whole also sit neatly on a grid that's twice as fine. (Loose shuffles can look like that too, so not if triplets fit better.)
  // Neatness on the finer grid is always spoiled by how loosely people play, and more so at a fast tempo. So it
  // only has to beat the coarse grid, or reach 60% of what's possible when hits are about 18 ms off (as on a metal album).
  const neat = n => { let x = 0, y = 0; for (const h of drums) { const a = 2 * Math.PI * n * grid.beatAt(h.t); x += Math.cos(a); y += Math.sin(a); } return { v: Math.hypot(x, y) / drums.length, turn: Math.atan2(y, x) / (2 * Math.PI) }; };
  const now = neat(4), finer = neat(8);
  let on = 0, between = 0;
  for (const h of drums) { const x = grid.beatAt(h.t) * 8 - 2 * now.turn, k = Math.round(x); if (Math.abs(x - k) < 0.25) { on++; if (k % 2) between++; } }
  const possible = Math.exp(-2 * (Math.PI * 8 * 0.018 * base.bpm / 60) ** 2);
  // (Not above 130: real songs over 260 are too rare to be worth the risk.)
  if (base.bpm <= 130 && between / on > 0.2 && neat(3).v < Math.max(now.v, finer.v) && finer.v > Math.min(now.v, 0.6 * possible)) { base = fitSteady(hits, { bpm: base.bpm * 2, offset: song.offset || 0 }); moved = true; }
  return moved ? { bpm: base.bpm, offset: base.offset } : null;
}

/**
 * Fine-tune a steady tempo: of all tempos within half a percent, the one where the
 * hits sit most neatly on the 16ths. Doubling a tempo also doubles its rounding
 * error, and at 200 BPM a tenth of a BPM adds up to a whole 16th within a song.
 */
export function fitSteady(hits, { bpm, offset }) {
  let best = { v: -1 };
  for (let b = bpm * 0.995; b <= bpm * 1.005; b += 0.01) { const c = clock(hits, b); if (c.v > best.v) best = { ...c, b }; }
  // Clicks are nearly always set to a whole number, so prefer that if it fits as well (199.98 is really 200).
  const whole = Math.round(best.b);
  if (Math.abs(best.b - whole) <= 0.05) { const c = clock(hits, whole); if (c.v > 0.97 * best.v) best = { ...c, b: whole }; }
  // Keep beat 1 where it was, moved onto the nearest 16th.
  const step = 15 / best.b, k = Math.round(offset / step - best.turn);
  return { bpm: Math.round(best.b * 100) / 100, offset: Math.max(0, Math.round((k + best.turn) * step * 1000) / 1000), v: best.v };
}
// The clock-face average of neatness() below, for a fixed tempo. v: how long it is, turn: where in a 16th it points.
function clock(hits, bpm) {
  let x = 0, y = 0;
  for (const h of hits) { const a = 2 * Math.PI * 4 * h.t * bpm / 60; x += Math.cos(a); y += Math.sin(a); }
  return { v: hits.length ? Math.hypot(x, y) / hits.length : 0, turn: Math.atan2(y, x) / (2 * Math.PI) };
}

/**
 * Fine-tune one stretch of a song with tempo changes. You typed or tapped about `bpm`, starting
 * around `at`: which tempo within 2%, and which exact start, put the hits most neatly on
 * the 16ths? The start moves by half a 16th at the most, so get that close first.
 *   hits  only those of this stretch
 * Returns { bpm, at, v: how neatly it fits, 0 to 1 }, or null with too few hits to tell.
 */
export function fitPart(hits, bpm, at) {
  if (hits.length < 16) return null;
  const from = hits.map(h => ({ ...h, t: h.t - at })), fit = b => ({ ...clock(from, b), b });
  let best = { v: -1 };
  for (let i = -200; i <= 200; i++) { const c = fit(bpm * (1 + i / 10000)); if (c.v > best.v) best = c; }
  // A click is nearly always set to a whole number: prefer that if it fits as well.
  const whole = fit(Math.round(best.b));
  if (Math.abs(whole.b - best.b) < 0.3 && whole.v > 0.97 * best.v) best = whole;
  return { bpm: Math.round(best.b * 100) / 100, at: at + best.turn * 15 / best.b, v: best.v };
}

/**
 * Was this recorded to a click at exactly this tempo? Then every stretch of the song
 * places its hits at the same spot of the grid, however loosely they're played. So compare
 * how neat the whole song is with how neat its 10-second pieces are on
 * their own. To a click they're nearly the same (0.76 or more on a metal album); with a band
 * that drifts, the pieces are neat but disagree with each other, so the whole is less neat
 * (0.67 or less on a live Latin album).
 *
 * It matters because following the beat through a fast, complex song isn't safe: the
 * tracker slipped by a few beats in several of that album's songs, mostly where the rhythm changed.
 */
function isSteady(hits, { bpm }) {
  const pieces = new Map(); for (const h of hits) { const k = Math.floor(h.t / 10); if (!pieces.has(k)) pieces.set(k, []); pieces.get(k).push(h); }
  let n = 0, sum = 0;
  for (const p of pieces.values()) if (p.length >= 20) { n += p.length; sum += clock(p, bpm).v * p.length; }
  return n > 0 && pieces.size >= 3 && clock(hits, bpm).v > 0.7 * sum / n;
}

/**
 * Should this song use a tempo map? Only when a fixed tempo really drifts
 * away from it: by more than a fifth of a beat (most of a 16th) at some point.
 * Songs recorded to a click keep their single number. What counts is the gap
 * GROWING. A gap that stays the same just means two opinions about where the
 * beat is, and on test recordings the fixed tempo was usually right about that.
 *   hits       from the transcriber (or the notes of a saved transcription)
 *   song       { bpm, offset, meter }
 *   one        when beat 1 is, if that's known; otherwise it's guessed. In a song with meter
 *              changes (song.meters) it's exactly bar 1, so the changes stay on their bars
 * Returns the map to store with the song ({ first, times, low, high }, and bpm if
 * the song's BPM was wrong), or null.
 */
export function mapFor(hits, song, duration, one = null, always = false) {
  if (!always && isSteady(hits, song)) return null;
  let r = trackBeats(hits, song, duration); if (!r) return null;
  const bpb = song.meter ? song.meter[0] * 4 / song.meter[1] : 4, fixed = new Grid(song);
  const other = otherTempo(hits, song, duration, r, bpb);
  if (other) r = other;
  // How far is each tracked beat from where the fixed tempo puts it? Averaged
  // over 8 beats, so one loosely played bar doesn't count as drifting.
  const from = hits[0].t, to = hits[hits.length - 1].t, off = [];
  r.map.times.forEach((t, i) => { if (t > from && t < to) off.push(fixed.beatAt(t) - i); });
  const calm = off.slice(7).map((_, i) => off.slice(i, i + 8).reduce((a, b) => a + b) / 8);
  const mid = [...calm].sort((a, b) => a - b)[calm.length >> 1], worst = Math.max(0, ...calm.map(x => Math.abs(x - mid)));
  if (!always && worst < 0.2) return null;
  const map = song.meters ? setLine(r.map, one ?? song.offset ?? 0, null, 0)
    : one == null && Number.isInteger(bpb) ? findOne(r.map, hits, bpb) : setOne(r.map, one ?? song.offset ?? 0, bpb);
  // `bpm` is only there when the song's own BPM turned out to be wrong: the caller should correct it.
  return { ...map, low: Math.round(r.low), high: Math.round(r.high), ...(other && { bpm: Math.round(r.bpm * 10) / 10 }) };
}
