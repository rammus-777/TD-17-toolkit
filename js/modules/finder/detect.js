/* =====================================================================
   finder/detect.js — which techniques are in this drum part?
   ---------------------------------------------------------------------
   Input: a score (see songs/drumscore.js), from a recording or a scanned
   chart. Output: a list of "finds":

     { kind     what it is ('bomb', 'double-bass', 'roll', 'poly' …)
       keys     the practice items it belongs to, e.g.
                'technique:blast-beats:bomb' (same names as the practice log)
       sure     how far the notes can take us (see below)
       from,to  where, in beats (0 = the first downbeat)
       t0,t1    where, in seconds
       rate     the fastest stream's strokes per second
       ladder   the same speed as a tempo on that technique's speed ladder
       why      one plain sentence: what was heard }

   HOW SURE? THREE LEVELS, BECAUSE NOTES DON'T SHOW HANDS
     'clear'   the technique is DEFINED by which drums sound together, so
               the notes settle it. (Bomb blast: snare and cymbal together
               on 8ths over 16ths on the kick.) Only a wrong note could
               make this wrong.
     'likely'  the notes need a technique like this to be playable, but
               another is possible. (Gravity blast: one hand seems to play
               11 snare strokes a second while the other is on the hi-hat.)
     'fits'    the notes match, but several techniques sound exactly like
               that. (Paradiddles and single strokes with the same accents;
               swivel, heel-toe or plain strokes on the kick.)

   WHY STROKES PER SECOND, NOT BEATS
   Tempo detection often lands on half or double the real tempo, and then
   "16ths" become "8ths" or "32nds". Seconds don't lie, so speed rules use
   those. Only the rhythm patterns (gallops, rudiments, polyrhythms, your
   own techniques) look at beats.

   Everything here is plain calculation: no page, no sound, no saving. That
   makes it easy to test.
   ===================================================================== */

import { gridOf } from '../songs/drumscore.js';
import { barsOf } from '../../core/meters.js';

export const VERSION = 2;          // raise when the rules change, so saved results are worked out again

/* ---------- the limits, all in one place ----------
   Sources: Wikipedia "Blast beat": usually called a blast from 16ths at 180
   BPM (12 strokes a second). Guinness World Records: 1,334 single strokes
   in a minute with two hands (Keita Hattori, 2024), so about 11 a second for
   each hand. The rest are our own choices, tested on human-played
   grooves that contain no blasts (see DECISIONS.md). */
export const LIMITS = {
  blast: 12,         // strokes a second that count as a real blast
  slowBlast: 7.7,    // from here it's reported, but called slow (16ths at about 120: the first rung of the ladder)
  oneHand: 11,       // about the fastest anyone has played ordinary single strokes with one hand
  fastHand: 8.5,     // one hand faster than this is unusual without a rim or bounce technique
  doubleBass: 7.5,   // an unbroken kick stream from here on is called double bass (16ths at about 112)
  slowKicks: 5.2,    // a slower stream (16ths from about 80) counts too if it's twice as long, but one foot could play it
  kicks: 8,          // … if it's at least this many strokes long
  roll: 10           // hand strokes a second that count as a roll
};

const KICK = new Set(['kick']);
const SNARE = new Set(['snare', 'rimshot']);
const TOM = new Set(['tomHigh', 'tomMid', 'tomFloor']);
const CYMBAL = new Set(['crash', 'china', 'splash', 'ride', 'rideBell', 'rideCrash', 'hihat', 'hihatHalf', 'hihatOpen']);
const r2 = x => Math.round(x * 100) / 100;

/** The whole analysis. practice: what to look for (see catalog.js), for the parts that depend on your own list. */
export function analyze(score, practice = {}, opts = {}) {
  const ctx = prepare(score, opts);
  if (ctx.notes.length < 4) return [];
  const blast = blasts(ctx), gallop = gallops(ctx).filter(g => overlap(g, blast) < 0.5);
  const feet = doubleBass(ctx).filter(d => !partOf(d, blast, gallop));
  const finds = [...blast, ...feet, ...gallop, ...graces(ctx),
    // A blast's snare stream isn't a rudiment: the other hand is on a cymbal, even if the transcriber missed it.
    ...[...rolls(ctx), ...rudiments(ctx, practice.rudiments || [])].filter(f => f.sure === 'clear' || overlap(f, blast) < 0.4), ...grooves(ctx, practice.grooves || []), ...polys(ctx, practice.polys || [])];
  if (!ctx.known) for (const f of finds) unknownSpeed(f);
  for (const f of finds) { f.from = r2(f.from); f.to = r2(f.to); f.t0 = r2(f.t0); f.t1 = r2(f.t1); if (f.rate) f.rate = r2(f.rate); }
  return finds.filter(f => !f.drop).sort((a, b) => a.t0 - b.t0 || a.kind.localeCompare(b.kind));
}

/* A chart without a tempo: the pattern is there, but not how fast it goes. So no speeds,
   nothing that depends on speed alone, and nothing speed-related is certain. */
function unknownSpeed(f) {
  if (f.kind === 'gravity') f.drop = true;
  if (f.kind in BLASTS) { f.sure = 'fits'; f.why += ' It\'s only a blast beat if it\'s played fast, and the chart\'s tempo isn\'t known.'; }
  if (f.kind.startsWith('kick-')) { f.sure = 'fits'; f.why = f.why.split('.')[0] + '. Whether that takes two feet depends on the tempo.'; }
  delete f.rate; delete f.ladder; delete f.slow;
}

/* =====================================================================
   PREPARING
   ===================================================================== */

function prepare(score, { tempo = 0 } = {}) {
  /* A scanned chart has no recording, so no speed until you say so. Until then
     we assume 16ths at 180 ("if it's played fast") and mark the speeds as unknown. */
  const scan = !!score.scan, known = !scan || tempo > 0 || !!score.tempos;
  const secs = scan ? 60 / (tempo || 180) : 0;
  // (A chart with tempo changes does say how fast it goes: the seconds of its own grid count.)
  const timed = !scan || !!score.tempos, notes = score.notes.map(n => ({ ...n, t: timed ? n.t : n.b * secs })).sort((a, b) => a.t - b.t);
  const pick = set => dedupe(notes.filter(n => set.has(n.s)));
  return {
    score, notes, scan, known,
    kick: pick(KICK), snare: pick(SNARE), tom: pick(TOM), cym: pick(CYMBAL),
    // What the hands play on the drums, stroke by stroke: a note written as a roll is several strokes.
    hands: dedupe(notes.filter(n => SNARE.has(n.s) || TOM.has(n.s) || n.s === 'sideStick' || n.s === 'tomCrossStick')).flatMap(n => {
      const k = n.roll?.n || 1; if (k < 2) return [n];
      const beat = score.tempos ? 60 / gridOf(score).bpmAt(n.t) : scan ? secs : 60 / score.bpm;
      return Array.from({ length: k }, (_, i) => ({ ...n, b: n.b + i * n.roll.len / k, t: n.t + i * n.roll.len / k * beat, ...(i ? { flam: 0, d: undefined } : {}), hand: k > 2 ? null : n.hand }));
    })
  };
}

// Two sounds of one family at the same moment (crash + ride) count once. 25 ms is well under any real gap between strokes.
function dedupe(list) {
  const out = [];
  for (const n of list) { const last = out[out.length - 1]; if (last && n.t - last.t < 0.025) { if (n.v > last.v) out[out.length - 1] = { ...n, t: last.t }; } else out.push(n); }
  return out;
}

/* =====================================================================
   STREAMS: runs of evenly spaced hits
   ---------------------------------------------------------------------
   Think of tapping along: after a few hits you know when the next one is due,
   and you keep tapping even if one is missing. `due` is that inner tap and `p` the
   time between taps. A hit close to a tap belongs to the run and pulls the tap a
   little toward it. Comparing with the tap rather than with the hit before matters: real feet are
   uneven (on one metal recording the gaps go 70, 120, 70, 90 ms), and still
   every hit is near its tap.
   A tap without a hit is a hole. Too many holes end the run.
   ===================================================================== */

export function runs(list, { min, max = 30, atLeast, holes = 0.2 }) {
  const out = [], pMin = 1 / max, pMax = 1.12 / min;
  for (let i = 0; i < list.length - 1;) {
    let best = null;
    // The first gap may be an uneven one, so also try the average of the first two and four.
    for (const m of [1, 2, 4]) {
      if (i + m >= list.length) break;
      const p = (list[i + m].t - list[i].t) / m;
      if (p < pMin || p > pMax) continue;
      const r = follow(list, i, p, holes);
      if (r.at.length >= atLeast && (!best || r.at.length > best.at.length)) { r.rate = slope(r.at, r.hits); if (r.rate >= min && r.rate <= max) best = r; }
    }
    if (!best) { i++; continue; }
    const { at, hits, j } = best, z = hits[hits.length - 1];
    out.push({ a: i, b: j, n: at[at.length - 1] + 1, at, hits, heard: at.length, t0: list[i].t, t1: z.t, rate: best.rate, from: list[i].b, to: z.b });
    i = j;
  }
  return out;
}

/**
 * How far the hits are from a perfectly even stream, as a share of the gap (0 = machine-like).
 * Measured a dozen hits at a time, each with its own straight line, because a band that slowly
 * speeds up over half a minute is still playing evenly.
 */
function wobble(r) {
  const size = 12, parts = Math.max(1, Math.floor(r.hits.length / size));
  let sum = 0;
  for (let k = 0; k < parts; k++) {
    const from = k * size, to = k === parts - 1 ? r.hits.length : from + size;
    const hits = r.hits.slice(from, to), at = r.at.slice(from, to), n = hits.length;
    const mt = hits.reduce((s, h) => s + h.t, 0) / n, ma = at.reduce((s, x) => s + x, 0) / n;
    sum += hits.reduce((s, h, i) => s + Math.abs((h.t - mt) * r.rate - (at[i] - ma)), 0);
  }
  return sum / r.hits.length;
}

/** Tap along from hit i with gap p. Returns the hits that belong, and which tap each one is. */
function follow(list, i, p, holes) {
  const at = [0], hits = [list[i]]; const stray = []; let due = list[i].t, last = i;
  for (;;) {
    let found = null;
    // The next tap with a hit near it. A run that's well under way may miss two in a row.
    for (let k = 1; k <= (at.length >= 6 ? 3 : 2) && !found; k++) {
      const t = due + k * p, tol = Math.max(0.016, 0.3 * p);
      for (let x = last + 1; x < list.length && list[x].t <= t + tol; x++) if (list[x].t >= t - tol && (!found || Math.abs(list[x].t - t) < Math.abs(found.e))) found = { x, k, e: list[x].t - t };
    }
    if (!found) break;
    // Count holes among the last dozen taps only. Otherwise a long perfect stretch would
    // "pay for" a later part that isn't a stream at all. Hits between taps count against it too.
    const { x, k, e } = found, now = at[at.length - 1], missed = Math.min(now + 1, 12) - (at.length - at.findIndex(v => v >= now - 11));
    for (let y = last + 1; y < x; y++) stray.push(now);
    if (k > 1 && missed + k - 1 > holes * (Math.min(at.length, 10) + 2)) break;
    // Several strays close together: the music has changed to something twice as fast, so end where that began.
    if (stray.length > 2 && stray[stray.length - 3] > now - 8) { while (at.length > 1 && at[at.length - 1] > stray[stray.length - 3]) { at.pop(); hits.pop(); } last = list.indexOf(hits[hits.length - 1], i); break; }
    due += k * p + 0.35 * e; p += 0.06 * e / k; last = x;
    at.push(now + k); hits.push(list[x]);
  }
  return { at, hits, j: last };
}
// Strokes per second, from a straight line through all the hits: steadier than the first and last alone.
function slope(at, hits) {
  const n = at.length, mx = hits.reduce((s, h) => s + h.t, 0) / n, my = at.reduce((s, x) => s + x, 0) / n;
  let a = 0, b = 0; for (let i = 0; i < n; i++) { a += (hits[i].t - mx) * (at[i] - my); b += (hits[i].t - mx) ** 2; }
  return a / (b || 1);
}

const near = (list, t, tol) => {           // is there a hit within tol of t? (list is in time order)
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t - tol) lo = m + 1; else hi = m; }
  return lo < list.length && list[lo].t <= t + tol ? list[lo] : null;
};
const span = (a, b) => ({ from: a.b, to: b.b, t0: a.t, t1: b.t });
// Pieces of the same thing with less than `gap` seconds between them become one.
function join(finds, gap) {
  const out = [];
  for (const f of finds) {
    const l = out[out.length - 1];
    if (l && l.kind === f.kind && f.t0 - l.t1 <= gap && Math.abs(f.rate / l.rate - 1) < 0.12) { const w = l.t1 - l.t0, x = f.t1 - f.t0; l.rate = (l.rate * w + f.rate * x) / (w + x || 1); l.to = f.to; l.t1 = f.t1; l.n = (l.n || 0) + (f.n || 0); if (f.heard) l.heard += f.heard; if (l.slow && !f.slow) l.slow = false; }
    else out.push(f);
  }
  return out;
}

/* =====================================================================
   BLAST BEATS
   ---------------------------------------------------------------------
   Every blast has a steady snare. So: find the snare streams, then ask of
   each snare hit what the kick and the cymbal do ON it and HALFWAY to the next:

                     kick on / between     cymbal on / between
     traditional        no    yes              no    yes
     skank              no    yes              yes   yes
     hammer             yes   no               yes   (no)
     bomb               yes   yes              yes   (no)

   A gravity blast is a snare stream too fast for one ordinary hand while
   the other hand is busy on a cymbal.
   ===================================================================== */

const BLASTS = {
  traditional: { per: 2, text: 'Kick and snare take turns in one even stream.' },
  skank: { per: 2, text: 'Kick and snare take turns, with the cymbal on both.' },
  hammer: { per: 1, text: 'Kick and snare land together in an unbroken stream.' },
  bomb: { per: 2, text: 'The snare plays 8ths right on top of 16ths on the kick.' },
  blast: { per: 2, text: 'The snare keeps blasting in 8ths over a busy kick, but the kick\'s notes are too patchy to say which kind of blast it is.' }
};

function blasts(ctx) {
  const { snare, kick, cym } = ctx, out = [];
  for (const run of runs(snare, { min: 3.2, max: 22, atLeast: 6 })) {
    const p = 1 / run.rate, tol = Math.min(0.03, Math.max(0.018, p * 0.2));
    const hits = run.hits;
    const marks = hits.map((h, i) => {
      const next = hits[i + 1] && hits[i + 1].t - h.t < 1.5 * p ? hits[i + 1].t : h.t + p, mid = (h.t + next) / 2;
      return { k0: near(kick, h.t, tol) ? 1 : 0, k1: near(kick, mid, tol) ? 1 : 0, c0: near(cym, h.t, tol) ? 1 : 0, c1: near(cym, mid, tol) ? 1 : 0, ghost: h.d === 'ghost' };
    });
    // Ghost notes are background, not a blast.
    if (marks.filter(m => m.ghost).length > 0.35 * marks.length) continue;
    // Look at 9 snare hits at a time, so a pattern that changes halfway is split in the right place.
    const labels = marks.map((_, i) => {
      const w = marks.slice(Math.max(0, i - 4), i + 5), m = k => w.reduce((s, x) => s + x[k], 0) / w.length;
      const k0 = m('k0'), k1 = m('k1'), c0 = m('c0'), c1 = m('c1');
      if (run.rate > LIMITS.fastHand) {
        // One hand on every stroke? Only if the other is busy: a cymbal on about every second one.
        return c0 >= 0.3 && c0 <= 0.75 && k0 > 0.25 ? 'gravity' : null;
      }
      if (k0 < 0.3 && k1 > 0.65) return c0 > 0.6 && c1 > 0.6 ? 'skank' : 'traditional';
      if (k0 > 0.65 && k1 > 0.65) return 'bomb';
      if (k0 > 0.7 && k1 < 0.3) return 'hammer';
      return run.rate > 5 && k0 + k1 > 0.7 ? 'blast' : null;
    });
    const parts = [];
    for (let i = 0; i < labels.length;) {
      let j = i; while (j + 1 < labels.length && labels[j + 1] === labels[i]) j++;
      if (labels[i] && j - i + 1 >= 5) parts.push([labels[i], i, j]);
      i = j + 1;
    }
    for (const [kind, i, j] of parts) {
      const one = slope(run.at.slice(i, j + 1), hits.slice(i, j + 1)) || run.rate;
      const f = { kind, ...span(hits[i], hits[j]), n: j - i + 1 };
      if (kind === 'gravity') {
        const very = run.rate >= LIMITS.oneHand;
        Object.assign(f, { rate: run.rate, ladder: run.rate * 15, sure: very ? 'likely' : 'fits', keys: ['technique:blast-beats:gravity'],
          why: very ? 'The snare runs faster than one hand can normally play while the other hand keeps a cymbal going. A one-handed (gravity) roll is the usual way to do that.'
            : 'The snare keeps a fast stream while the other hand keeps a cymbal going. That can be a gravity roll, but a very fast hand could do it with ordinary strokes.' });
      } else {
        const d = BLASTS[kind];
        // `rate` counts the fastest stream: kick and snare together in a traditional blast, the feet in a bomb blast, the unison in a hammer blast.
        const rate = one * d.per, same16 = kind === 'hammer' ? rate * 2 : rate;
        if (same16 < (kind === 'skank' ? 6.6 : LIMITS.slowBlast)) continue;
        Object.assign(f, { rate, ladder: same16 * 15, sure: kind === 'blast' ? 'likely' : 'clear', slow: same16 < LIMITS.blast * 0.97,
          keys: (kind === 'blast' ? ['traditional', 'bomb', 'hammer'] : [kind]).map(k => `technique:blast-beats:${k}`), why: d.text });
        // Above 210 BPM the transcriber can lose most of a gravity blast's snare strokes, and what's left looks just like this.
        if (kind === 'traditional' && rate > 14 && !ctx.scan) { f.sure = 'likely'; f.maybe = ['technique:blast-beats:gravity']; f.why += ' At this speed a gravity blast with missing snare notes would look the same.'; }
      }
      out.push(f);
    }
  }
  // At least about a bar, once neighboring pieces are joined.
  return join(out, 0.6).filter(f => f.n >= 7);
}

/* =====================================================================
   DOUBLE BASS
   ---------------------------------------------------------------------
   An unbroken kick stream, fast and long. Nothing in the sound says which
   foot played what, or how the feet moved, so foot techniques (swivel,
   heel-toe, slide) only ever "fit".
   ===================================================================== */

const FEET = ['heel-up', 'swivel-both', 'heel-toe', 'slide', 'swivel-one'].map(v => 'technique:foot-technique:' + v);

function doubleBass(ctx) {
  const list = runs(ctx.kick, { min: LIMITS.slowKicks, max: 24, atLeast: LIMITS.kicks - 1 })
    /* A broken pattern (x.xx x.xx) can pass for an even stream at three quarters of the speed, but
       only badly. Uneven feet reach about 0.14; anything worse isn't a stream. */
    .filter(r => r.n >= (r.rate < LIMITS.doubleBass ? 2 : 1) * LIMITS.kicks && wobble(r) < 0.16).map(r => {
    const slow = r.rate < LIMITS.doubleBass;
    // How many strokes share a beat tells 16ths from triplets, even when the tempo is half or double.
    const per = ctx.scan ? (r.n - 1) / (r.to - r.from) : r.rate * 60 / gridOf(ctx.score).bpmAt((r.t0 + r.t1) / 2);
    const trip = [3, 6, 12, 1.5].some(x => Math.abs(per / x - 1) < 0.07);
    /* A short burst that's uneven, or whose speed doesn't divide the beat, may be a broken
       pattern or have notes missing, so don't sound certain about it. Charts print exact beats. */
    const grid = [1.5, 2, 3, 4, 6, 8, 12].some(x => Math.abs(per / x - 1) < 0.08);
    const shaky = !slow && !ctx.scan && r.n < 14 && (!grid || wobble(r) > 0.11);
    return { kind: trip ? 'kick-triplets' : 'kick-16ths', sure: slow ? 'fits' : shaky ? 'likely' : 'clear', from: r.from, to: r.to, t0: r.t0, t1: r.t1, n: r.n, heard: r.heard, rate: r.rate,
      ladder: trip ? r.rate * 10 : r.rate * 15, keys: [`technique:double-bass:${trip ? 'triplets' : 'sixteenths'}`], maybe: FEET,
      why: `An unbroken stream of ${trip ? 'triplets' : 'even notes'} on the kick.${slow ? ' Slow enough that one foot could play it.' : ''}${shaky ? ' It\'s a short burst and not quite even, so the exact rhythm is a guess.' : ''}` };
  });
  /* Kick patterns made of 16ths with single gaps (x.xx xxxx x.xx). Either it's written that
     way or the transcriber missed a few, so "likely". At least two thirds of the 16ths must be there. */
  const full = join(list, 0.45), loose = runs(ctx.kick, { min: LIMITS.doubleBass, max: 20, atLeast: 9, holes: 0.34 })
    .filter(r => wobble(r) < 0.16 && r.heard >= 0.66 * r.n && r.heard / (r.t1 - r.t0) > 6.5)
    .map(r => ({ kind: 'kick-gaps', sure: 'likely', from: r.from, to: r.to, t0: r.t0, t1: r.t1, n: r.n, heard: r.heard, rate: r.rate, ladder: r.rate * 15, keys: ['technique:double-bass:sixteenths'], maybe: FEET,
      why: 'Fast 16ths on the kick with short gaps in between. The gaps may be part of the pattern, or notes the transcriber missed.' }))
    .filter(r => overlap(r, full) < 0.5);
  return [...full, ...join(loose, 0.45)].sort((a, b) => a.t0 - b.t0);
}

/* In most blasts the kick is a steady 8th-note stream too. At those speeds that's part of
   the blast, not double bass as well (a bomb blast's 16ths are both). And a gallop
   looks like a stream with every fourth note missing. */
const overlap = (f, list) => list.reduce((s, x) => s + Math.max(0, Math.min(x.t1, f.t1) - Math.max(x.t0, f.t0)), 0) / (f.t1 - f.t0 || 1);
const partOf = (d, blast, gallop) => (d.rate < 10 || d.kind === 'kick-gaps') && overlap(d, blast.filter(b => b.kind !== 'bomb')) > 0.6 || d.heard < 0.85 * d.n && overlap(d, gallop) > 0.4;

/** One 8th and two 16ths, over and over, on the kick. */
function gallops(ctx) {
  const k = ctx.kick, out = [];
  for (let i = 0; i + 3 < k.length;) {
    // Start from one perfect group: long, short, short, where long is twice short.
    const [a, b, c] = [k[i + 1].t - k[i].t, k[i + 2].t - k[i + 1].t, k[i + 3].t - k[i + 2].t]; let s = (a + b + c) / 4;
    const slack = Math.max(0.014, 0.22 * s);
    // Slower than 16ths at 80 (the bottom of the ladder) it's just a kick pattern.
    if (s > 0.19 || Math.abs(a - 2 * s) > slack || Math.abs(b - s) > slack || Math.abs(c - s) > slack) { i++; continue; }
    // Then predict each following group from the last. One wrong note per group is forgiven, but not twice in a row.
    let at = k[i + 3].t, groups = 1, bad = 0, wrong = 0, end = i + 3;
    for (;;) {
      const tol = Math.min(0.03, 0.3 * s), h = [0, 2, 3, 4].map(x => near(k, at + x * s, tol)), err = h.slice(0, 3).filter(x => !x).length + (near(k, at + s, tol) ? 1 : 0);
      if (err > 1 || err && bad || !h[3] && err) break;
      bad = err; wrong += err; groups++;
      if (h[3]) { const t = (h[3].t - at) / 4; s += 0.3 * (t - s); at = h[3].t; end = k.indexOf(h[3]); } else at += 4 * s;
    }
    if (groups >= 4 && wrong <= groups / 3) { const g = (k[end].t - k[i].t) / (4 * Math.round((k[end].t - k[i].t) / (4 * s))); out.push({ kind: 'gallop', sure: 'clear', ...span(k[i], k[end]), n: groups * 3 + 1, rate: 1 / g, ladder: 15 / g, keys: ['technique:double-bass:gallop'], maybe: FEET, why: 'One 8th and two 16ths on the kick, repeated.' }); i = end; }
    else i++;
  }
  return join(out, 0.5);
}

/* =====================================================================
   ROLLS AND GRACE NOTES
   ===================================================================== */

const STROKES = { 4: ['single-stroke-four'], 5: ['five-stroke-roll'], 7: ['seven-stroke-roll', 'single-stroke-seven'], 9: ['nine-stroke-roll'],
  11: ['eleven-stroke-roll'], 13: ['thirteen-stroke-roll'], 15: ['fifteen-stroke-roll'], 17: ['seventeen-stroke-roll'] };
const rud = ids => ids.map(x => 'rudiment:' + x);

function rolls(ctx) {
  const out = [], h = ctx.hands;
  // Counted rolls (five strokes, seven strokes …) need every stroke heard; long open ones may have a hole.
  const min = ctx.known ? LIMITS.roll : 18;             // no tempo: only 32nds and faster are surely a roll
  const exact = runs(h, { min, max: 30, atLeast: 4, holes: 0 }), open = runs(h, { min, max: 30, atLeast: 7, holes: 0.12 });
  const list = [...exact.map(r => ({ ...r, exact: true })), ...open];
  for (const r of list) {
    const hits = r.hits, p = 1 / r.rate, tol = Math.min(0.03, 0.3 * p);
    // A hand that's on a cymbal isn't rolling.
    if (hits.filter(x => near(ctx.cym, x.t, tol)).length > 0.25 * hits.length + 1) continue;
    const before = r.a ? h[r.a].t - h[r.a - 1].t : 9, after = r.b + 1 < h.length ? h[r.b + 1].t - h[r.b].t : 9;
    const gaps = hits.slice(1).map((x, i) => x.t - hits[i].t), even = Math.max(...gaps) < 1.7 * Math.min(...gaps) + 0.005;
    const counted = r.exact && even && before > 1.7 * p && after > 1.7 * p && STROKES[r.n];
    if (r.exact ? !counted : r.n < 8 || out.some(f => f.count && f.t0 < r.t1 && f.t1 > r.t0)) continue;
    const long = r.n >= 8 ? ['single-stroke-roll', 'double-stroke-open-roll'] : [];
    const sticks = sticking(hits);
    let keys = rud([...(counted || []), ...long]), sure = 'fits', why = `${r.n} even strokes on the snare and toms.`;
    if (sticks) {                      // a chart that prints the sticking answers the question
      const single = /^(RL)+R?$|^(LR)+L?$/.test(sticks), double = /^(R{1,2}|L{1,2})(LL|RR)+[LR]?$/.test(sticks) && !single;
      if (single) { keys = rud(r.n >= 8 ? ['single-stroke-roll'] : r.n === 4 ? ['single-stroke-four'] : r.n === 7 ? ['single-stroke-seven'] : []); sure = 'clear'; }
      else if (double) { keys = rud([...(counted || []).filter(x => !x.startsWith('single')), 'double-stroke-open-roll']); sure = 'clear'; }
      else continue;
      why = `${r.n} even strokes, with the sticking printed: ${sticks.slice(0, 12)}${sticks.length > 12 ? '…' : ''}`;
      if (!keys.length) continue;
    } else why += ' The sound can\'t tell single strokes from doubles.';
    out.push({ kind: 'roll' + (counted ? r.n : ''), count: counted ? r.n : 0, sure, ...span(hits[0], hits[hits.length - 1]), n: r.n, rate: r.rate, ladder: r.rate * 15, keys, why });
  }
  return out;
}
const sticking = hits => hits.every(x => x.hand === 'R' || x.hand === 'L') ? hits.map(x => x.hand).join('') : null;

/** Flams and drags, wherever they're written. (The transcriber doesn't hear them yet; charts show them.) */
function graces(ctx) {
  return ctx.notes.filter(n => n.flam).map(n => ({ kind: n.flam > 1 ? 'drag' : 'flam', sure: 'clear', ...span(n, n), n: 1, keys: rud([n.flam > 1 ? 'drag' : 'flam']), why: n.flam > 1 ? 'Two grace notes before the stroke.' : 'One grace note before the stroke.' }));
}

/* =====================================================================
   RUDIMENTS WITH A SHAPE: accents, grace notes or an uneven rhythm
   ---------------------------------------------------------------------
   Each rudiment (catalog.js) is a list of strokes: when, accented or not,
   how many grace notes, which hand. We slide it along the hands' part and
   stretch it to fit, because the same rudiment can be written in 8ths or
   16ths. A match needs the rhythm, the accents and the grace notes. If the
   chart prints the sticking, that has to match too, and then it's certain.
   Rudiments that are only a plain even stream have no shape of their own: those
   need printed sticking, or are covered by rolls().
   ===================================================================== */

const SCALES = [0.25, 0.375, 0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2, 3, 4];
const OFF = 0.02;           // beats: how far a snapped note may be from its place

function rudiments(ctx, list) {
  const line = ctx.hands.map(n => ({ n, b: n.b, t: n.t, acc: n.d === 'accent', g: Math.min(2, n.flam || 0), hand: n.hand }));
  const out = [];
  for (const r of list) {
    const q = r.strokes, m = q.length;
    if (m < 2) continue;
    for (let i = 0; i + m <= line.length;) {
      let best = null;
      for (const s of SCALES) {
        let cyc = 0, hands = null, wrong = 0, j = i;
        for (;;) {                                            // how many times in a row does it fit?
          if (j + m > line.length) break;
          const base = line[i].b + cyc * r.length * s; let ok = true, h = hands, bad = 0;
          for (let k = 0; k < m && ok; k++) {
            const x = line[j + k], y = q[k];
            if (Math.abs(x.b - base - y.beat * s) > OFF || x.g !== y.g) ok = false;
            else if (x.acc !== y.acc) bad++;
            if (ok && x.hand) { const same = x.hand === y.hand ? 'same' : 'other'; if (h && h !== same) ok = false; h = h || same; }
          }
          // Nothing extra may sit inside the last stroke's length.
          const end = base + r.length * s, next = line[j + m];
          if (ok && next && next.b < end - OFF) ok = false;
          // Accents from a recording are only estimates, so one in eight may be off. On a chart they're printed.
          if (!ok || bad > (ctx.scan ? 0 : m / 8)) break;
          hands = h; wrong += bad; cyc++; j += m;
        }
        if (cyc && (!best || cyc > best.cyc)) best = { cyc, s, hands, j, wrong };
      }
      const printed = best && line.slice(i, best.j).every(x => x.hand);
      // Accents alone are weak evidence, so they have to come round twice. So does any rhythm of fewer than 4 strokes.
      const need = printed ? 1 : r.shape === 'grace' && m >= 3 ? 1 : 2;
      if (best && best.cyc >= need && (r.shape || printed)) {
        const part = line.slice(i, best.j), step = (part[part.length - 1].t - part[0].t) / Math.max(1e-6, part[part.length - 1].b - part[0].b);
        const busy = part.filter(x => near(ctx.cym, x.t, 0.02)).length;       // a hand on a cymbal can't be playing this
        const gaps = []; for (let k = 1; k < m; k++) gaps.push(q[k].beat - q[k - 1].beat);
        const rate = 1 / (Math.min(...gaps.filter(g => g > 0)) * best.s * step);
        // Slower than 3 strokes a second nearly everything matches something.
        if (busy <= 0.15 * part.length && (rate >= 3 || printed)) {
          out.push({ kind: 'rud:' + r.key, name: r.name, sure: printed ? 'clear' : 'fits', ...span(part[0].n, part[part.length - 1].n), n: part.length, rate, ladder: 60 / (step * best.s), keys: [r.key],
            why: printed ? 'Rhythm, accents and the printed sticking all match.' : `Same rhythm${r.shape === 'grace' ? ', accents and grace notes' : r.shape === 'accent' ? ' and accents' : ''}. ${ctx.scan ? 'The chart doesn\'t print' : 'A recording doesn\'t show'} the sticking.` });
        }
        i = best.j;
      } else i++;
    }
  }
  return out;
}

/* =====================================================================
   YOUR OWN TECHNIQUES: a grid, compared with the song
   ---------------------------------------------------------------------
   Slide the grid along the song in steps of half a beat and count: of the
   notes the grid wants, how many are there, and how many others are in the way? Only
   drums the grid uses count, so a crash on top doesn't matter.
   ===================================================================== */

const LANE = { crash: ['crash', 'china', 'splash', 'rideCrash'], ride: ['ride', 'rideBell'], hihat: ['hihat', 'hihatHalf', 'hihatOpen'], cymbal: [...CYMBAL], snare: [...SNARE], kick: ['kick'], hhfoot: ['hhfoot'] };

function grooves(ctx, list) {
  const out = [];
  for (const g of list) {
    const lanes = Object.keys(g.lanes).filter(k => LANE[k] && g.lanes[k].length);
    const total = lanes.reduce((s, k) => s + g.lanes[k].length, 0);
    if (total < 4 || lanes.length < 1) continue;
    let best = [];
    for (const s of [1, 2, 0.5]) {
      const L = g.length * s, found = [];
      const have = lanes.map(k => { const set = new Set(LANE[k]); return [...new Set(ctx.notes.filter(n => set.has(n.s)).map(n => Math.round(n.b * 48)))].sort((a, b) => a - b); });
      const sets = have.map(h => new Set(h)), want = lanes.map(k => g.lanes[k].map(b => Math.round(b * s * 48)));
      const first = Math.floor(ctx.notes[0].b), last = ctx.notes[ctx.notes.length - 1].b;
      for (let at = first; at + L <= last + 1;) {
        const A = Math.round(at * 48), E = A + Math.round(L * 48); let hit = 0, extra = 0;
        lanes.forEach((_, k) => { for (const w of want[k]) if (sets[k].has(A + w)) hit++; let c = 0; for (const x of have[k]) if (x >= A && x < E) c++; extra += c; });
        const score = 2 * hit / (total + extra || 1);
        if (score >= 0.86) { found.push({ at, score }); at += L; } else at += Math.min(0.5, L);
      }
      if (found.length > best.length) { best = found; best.L = L; best.s = s; }
    }
    const parts = [];
    for (const f of best) { const l = parts[parts.length - 1]; if (l && Math.abs(f.at - l.end) < 1e-6) { l.end += best.L; l.times++; } else parts.push({ from: f.at, end: f.at + best.L, times: 1 }); }
    for (const p of parts) {
      if (p.times * total < 8) continue;                     // too little to mean anything
      const inside = ctx.notes.filter(n => n.b >= p.from - 0.01 && n.b < p.end - 0.01), a = inside[0], z = inside[inside.length - 1];
      const beat = (z.t - a.t) / Math.max(1e-6, z.b - a.b);
      out.push({ kind: 'groove:' + g.key, name: g.name, sure: 'clear', from: p.from, to: p.end, t0: a.t, t1: z.t, n: inside.length, ladder: 60 / (beat * best.s), keys: [g.key], why: `The drums match your pattern${p.times > 1 ? `, ${p.times} times in a row` : ''}.` });
    }
  }
  return out;
}

/* =====================================================================
   POLYRHYTHMS
   ---------------------------------------------------------------------
   A against B: one limb plays evenly, A notes in the time of B beats,
   while something else marks the beats. We need two whole cycles, or any
   syncopated bar would count.
   ===================================================================== */

function polys(ctx, list) {
  const bars = barsOf(ctx.score);                       // (after an odd bar, beats fall on halves)
  const out = [], layers = { kick: ctx.kick, snare: ctx.snare, toms: ctx.tom, cymbal: ctx.cym };
  const NAMES = { kick: 'the kick', snare: 'the snare', toms: 'the toms', cymbal: 'the cymbals' };
  for (const { a, b, key } of list) {
    const step = b / a; if (Math.abs(step % 1) < 1e-6 || Math.abs(1 / step % 1) < 1e-6) continue;
    for (const [name, hits] of Object.entries(layers)) for (let i = 0; i < hits.length - 1;) {
      let j = i; const B = h => h.p ?? h.b;                 // where it was really played, not where it was snapped to
      while (j + 1 < hits.length && Math.abs(B(hits[j + 1]) - B(hits[i]) - (j + 1 - i) * step) < 0.09 && Math.abs(hits[j + 1].b - hits[j].b - step) < 0.13) j++;
      const n = j - i + 1, cycles = (n - 1) / a;
      if (cycles >= 2 && n >= 6 && Math.abs(hits[i].b - bars.nearest(hits[i].b)) < 0.05) {
        const beats = Math.floor(hits[j].b - hits[i].b + 1e-6) + 1;
        const other = Object.entries(layers).filter(([o]) => o !== name).map(([o, l]) => [o, Array.from({ length: beats }, (_, k) => l.some(x => Math.abs(x.b - bars.nearest(hits[i].b) - k) < 0.05)).filter(Boolean).length / beats]).sort((x, y) => y[1] - x[1])[0];
        if (other[1] >= 0.8) {
          out.push({ kind: 'poly:' + key, name: `${a} against ${b}`, sure: 'clear', ...span(hits[i], hits[j]), n, ladder: 60 * (hits[j].b - hits[i].b) / (hits[j].t - hits[i].t), keys: [key], why: `${NAMES[name][0].toUpperCase()}${NAMES[name].slice(1)} ${name === 'toms' || name === 'cymbal' ? 'play' : 'plays'} ${a} even notes in every ${b} beats, while ${NAMES[other[0]]} ${other[0] === 'toms' || other[0] === 'cymbal' ? 'mark' : 'marks'} the beat.` });
          i = j; continue;
        }
      }
      i++;
    }
  }
  return out;
}
