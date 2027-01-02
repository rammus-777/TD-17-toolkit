/* =====================================================================
   drumscore.js — a drum transcription as editable notes
   ---------------------------------------------------------------------
   A "score" is what the transcriber found, snapped to the song's beats,
   plus every edit you make. It's saved per song in IndexedDB
   ("<songId>:drums").

     score = {
       bpm, offset, meter    the song's beat grid when it was made
       map                   when each beat happens, if the band's tempo
                             drifts (see core/tempomap.js); otherwise absent
       feel: { 12: 3, … }    per beat: how it's divided (see FEELS);
                             a beat not listed is in 16ths (4)
       notes: [{
         id      a unique number
         s       the sound: a key of INSTRUMENTS (kick, snare, tomHigh …)
         b       where it is, in beats from beat 1 of bar 1 (0 = the first
                 downbeat; a pickup before it is negative). Snapped.
         t       where it is in the recording, in seconds
         p       where the transcriber heard it, in beats (unsnapped, but
                 allowing for the band being early or late there), so
                 changing a beat's feel can snap it again properly
         v       how hard, 0–1 (for playback)
         d       'accent' | 'ghost' | undefined
         ring    cymbals: undefined = let it ring, or a number of beats
                 after which it's choked
         pooled  true = a ghost note filled in by comparing repeated bars
                 (see ghosts.js), not one heard outright
         flam    1 = flam, 2 = drag (soft grace notes just before it)
         hand    'R' | 'L' (or 'F', 'B' for feet): the sticking, if known
         roll    { k: slashes through the stem, n: strokes, len: beats }
       }]
       low: true             accents on the lowest drum of a chord are drawn
                             under the staff, each drum having its own (the
                             scanner sets this for charts printed that way)
       spare: [notes]        filled-in ghost notes you've switched off
     }

   WHY SNAP PER BEAT
   Real drummers mix straight 16ths and triplets, sometimes in the same
   bar. So each beat gets its own division: whichever of 16ths, triplets,
   16th triplets or 32nds fits its hits best, with a small preference for
   the simpler ones (so a slightly rushed 16th isn't read as a 32nd).

   WHY FAST SONGS NEED MORE CARE
   People play 10 to 15 thousandths of a second early or late, at any
   tempo. At 80 BPM a 16th lasts 188 of those, so it hardly shows. At
   200 BPM it lasts 75, and the same looseness is enough to make a plain
   16th look like a 32nd. Two things help:
     1. Bands lean: for a few beats everybody is a little early, then a
        little late. lean() measures that and takes it out before snapping.
     2. What's left counts for more of a beat at a fast tempo, so there
        the preference for simple divisions is stronger (see strictness()).
   On made-up beats played as loosely as a real 200 BPM metal song, this
   took plain 16ths written as 16ths from 43% to 91%.
   ===================================================================== */

import { INSTRUMENTS, ALL_SOUNDS } from '../../core/kit.js';
import { Grid } from '../../core/tempomap.js';

/* How a beat can be divided. `cost` is a small penalty that keeps the
   snapping on simpler divisions unless the hits really need a finer one. */
export const FEELS = {
  4: { name: '16ths', cost: 0 },
  3: { name: 'Triplets', cost: 0.0012 },
  6: { name: '16th triplets', cost: 0.003 },
  8: { name: '32nds', cost: 0.004 },
  // Only from scanned charts: too rare to be worth guessing at in a recording.
  5: { name: 'Quintuplets', cost: 1 },
  7: { name: 'Septuplets', cost: 1 }
};
export const FEEL_ORDER = [4, 3, 6, 8];

const r6 = x => Math.round(x * 1e6) / 1e6;

export const beatsPerBar = meter => meter[0] * 4 / meter[1];
export const feelOf = (score, k) => score.feel[k] || 4;
// Seconds ↔ beats. The Grid is kept beside the score, not in it, so it isn't saved.
const grids = new WeakMap();
export function gridOf(score) {
  let g = grids.get(score);
  if (!g || g.bpm !== score.bpm || g.offset !== score.offset || g.map !== (score.map || null)) grids.set(score, g = new Grid(score));
  return g;
}
export const beatOfSec = (score, sec) => gridOf(score).beatAt(sec);
export const secOfBeat = (score, b) => gridOf(score).secAt(b);

/* =====================================================================
   FROM HITS TO A SCORE
   ===================================================================== */

/**
 * Hits from the transcriber → a new score on the song's grid.
 * Each hit: { t: seconds, s: sound, vel: how hard (the model's guess, 0–1),
 * loud: how loud the recording is at that moment }.
 */
export function fromHits(hits, { bpm, offset, meter, map }) {
  const score = { v: 1, bpm, offset, meter: meter || [4, 4], feel: {}, notes: [], made: Date.now() };
  if (map) score.map = map;
  /* Accents and ghost notes are relative: a ghost note is quiet compared
     with THIS song's usual snare hit, not with some fixed level. So find
     each sound's middle (median) hardness first. Snare and rimshot share
     one, since they're the same drum.
     For the snare, two clues are combined: the model's guess, which can
     pick one drum out of several, and the plain loudness, which is more
     sensitive. Together they found ghost notes better than either alone
     on hand-annotated recordings. For the rest only the guess is used: a
     hi-hat isn't loud just because a kick landed on the same beat. */
  const family = s => s === 'rimshot' ? 'snare' : s;
  const all = {}, mid = {};
  const hard = h => family(h.s) === 'snare' ? h.vel * Math.sqrt(h.loud) : h.vel;
  for (const h of hits) if (!h.pooled) (all[family(h.s)] ||= []).push(hard(h));
  for (const k in all) { const l = all[k].sort((x, y) => x - y); mid[k] = l[Math.floor(l.length / 2)]; }
  let id = 1;
  for (const h of hits) {
    if (h.pooled) {                       // filled in from repeats: a ghost note by definition
      const p = r6(beatOfSec(score, h.t));
      score.notes.push({ id: id++, s: h.s, t: h.t, p, b: p, v: 0.3, d: 'ghost', pooled: true });
      continue;
    }
    const rel = hard(h) / mid[family(h.s)];
    const p = r6(beatOfSec(score, h.t));
    score.notes.push({
      id: id++, s: h.s, t: h.t, p, b: p,
      v: Math.max(0.2, Math.min(1, 0.75 * rel)),
      d: rel > ACCENT ? 'accent' : rel < GHOST && CAN_GHOST.has(h.s) ? 'ghost' : undefined
    });
  }
  snapAll(score);
  return score;
}
// How far from the middle counts as an accent or a ghost note.
const ACCENT = 1.45, GHOST = 0.6;
const CAN_GHOST = new Set(['snare', 'congaHigh', 'congaLow', 'bongoHigh', 'bongoLow']);

/* =====================================================================
   SNAPPING
   ===================================================================== */

// Which beat a raw position belongs to (a hit a hair early counts for the next beat).
const beatIndex = p => Math.floor(p + 1 / 16);

/** Choose each beat's feel from its hits and snap every note. */
export function snapAll(score) {
  const strict = strictness(score.bpm), lag = lean(score, strict);
  for (const n of [...score.notes, ...(score.spare || [])]) n.p = r6(n.p - (lag.get(beatIndex(n.p)) || 0));
  score.feel = {};
  for (const [k, ns] of perBeat(score.notes)) {
    const f = bestFeel(ns.map(n => n.p - k), strict).f;
    if (f !== 4) score.feel[k] = f;
    for (const n of ns) n.b = snap(n.p, k, f);
  }
  dedupe(score);
}

// The notes of each beat: beat number → notes.
function perBeat(notes) {
  const out = new Map();
  for (const n of notes) { const k = beatIndex(n.p); if (!out.has(k)) out.set(k, []); out.get(k).push(n); }
  return out;
}

/** Snap the notes in some beats again with a chosen feel (from where they were heard). */
export function resnapBeats(score, beats, feel) {
  for (const k of beats) {
    if (feel === 4) delete score.feel[k]; else score.feel[k] = feel;
  }
  const set = new Set(beats);
  for (const n of score.notes) {
    const k = beatIndex(n.p);
    if (set.has(k)) { n.b = snap(n.p, k, feel); n.t = secOfBeat(score, n.b); }
  }
  dedupe(score);
}

function snap(p, k, f) { return r6(k + Math.round((p - k) * f) / f); }

/* How much the simpler divisions are preferred at this tempo. Up to 120 BPM: as listed in FEELS.
   Above it, the same looseness in seconds is a bigger part of a beat, and the misfit is
   squared, so the preference grows with the square of the tempo to keep the two in balance. */
const strictness = bpm => Math.max(1, bpm / 120) ** 2;
/* A finer grid always has a line closer to a badly placed hit, so it "fits" better by luck alone,
   and the more hits a beat has the more that adds up. This evens it out. */
const LUCK = 0.0006;

/** The division that fits these hits best (positions within their beat), and how badly it still fits. */
function bestFeel(rel, strict) {
  let best = { f: 4, cost: Infinity };
  for (const f of FEEL_ORDER) {
    let cost = FEELS[f].cost * strict + (f > 4 ? LUCK * strict * rel.length * Math.log(f / 4) : 0);
    for (const r of rel) { const e = r - Math.round(r * f) / f; cost += e * e; }
    if (cost < best.cost - 1e-9) best = { f, cost };
  }
  return best;
}

/**
 * How far the band leans ahead of or behind the grid around each beat: beat → beats (+ = late).
 * For each beat, look at the nine beats around it and try 17 leans from 30 ms early to 30 ms late.
 * The one that lets those beats be written most neatly wins. Trying the real divisions, rather
 * than just averaging how late the hits are, matters for shuffles: their late second note
 * is part of the rhythm, and an average would take it for a band dragging.
 */
function lean(score, strict) {
  const AROUND = 4, STEPS = 8, KEEP = 4;               // KEEP: how much no lean at all is preferred
  const most = Math.min(0.1, 0.03 * score.bpm / 60);   // (0.1 beat at the most: a 32nd is 0.125)
  const beats = [...perBeat(score.notes)].map(([k, ns]) => ({ k, rel: ns.map(n => n.p - k) }));
  const cost = new Map(beats.map(({ k, rel }) => [k, Array.from({ length: 2 * STEPS + 1 }, (_, i) => {
    const d = most * (i / STEPS - 1);
    return bestFeel(rel.map(r => r - d), strict).cost;
  })]));
  const out = new Map();
  for (const { k } of beats) {
    let best = Infinity;
    for (let i = 0; i <= 2 * STEPS; i++) {
      const d = most * (i / STEPS - 1);
      let c = KEEP * d * d;
      for (let j = k - AROUND; j <= k + AROUND; j++) c += cost.get(j)?.[i] || 0;
      if (c < best) { best = c; out.set(k, d); }
    }
  }
  return out;
}

// Two hits of the same sound on the same spot: keep the louder one.
function dedupe(score) {
  const seen = new Map();
  for (const n of score.notes) {
    const key = n.s + '@' + n.b;
    const o = seen.get(key);
    if (!o) seen.set(key, n);
    else if (n.v > o.v) seen.set(key, n);
  }
  const keep = new Set(seen.values());
  score.notes = score.notes.filter(n => keep.has(n)).sort((a, b) => a.b - b.b || ALL_SOUNDS.indexOf(a.s) - ALL_SOUNDS.indexOf(b.s));
}

/** The song's tempo or first beat changed: put every note back where it was heard, on the new grid. */
export function regrid(score, { bpm, offset, meter, map }) {
  Object.assign(score, { bpm, offset, meter: meter || score.meter });
  if (map) score.map = map; else delete score.map;
  for (const n of [...score.notes, ...(score.spare || [])]) n.p = r6(beatOfSec(score, n.t));
  snapAll(score);
}

/* =====================================================================
   EDITING (each returns nothing; the editor keeps undo snapshots)
   ===================================================================== */

const nextId = score => score.notes.reduce((m, n) => Math.max(m, n.id), 0) + 1;

export function setSound(score, ids, s) {
  for (const n of score.notes) if (ids.has(n.id)) { n.s = s; if (!INSTRUMENTS[s]?.cymbal) delete n.ring; }
  dedupe(score);
}
export function setDynamic(score, ids, d) {
  for (const n of score.notes) if (ids.has(n.id)) {
    n.d = d || undefined;
    n.v = d === 'accent' ? 1 : d === 'ghost' ? 0.3 : 0.75;
  }
}
export function setRing(score, ids, beats) {
  for (const n of score.notes) if (ids.has(n.id) && INSTRUMENTS[n.s]?.cymbal) {
    if (beats == null) delete n.ring; else n.ring = beats;
  }
}
export function setFlam(score, ids, count) { for (const n of score.notes) if (ids.has(n.id)) { if (count) n.flam = count; else delete n.flam; } }
/** Change the tempo of a score that isn't tied to a recording (a scanned chart): the beats stay, the times move. */
export function retempo(score, bpm) {
  score.bpm = bpm;
  for (const n of score.notes) n.t = secOfBeat(score, n.b);
}
/** Move notes by whole steps of their beat's feel (−1 = one step earlier). */
export function move(score, ids, steps) {
  for (const n of score.notes) if (ids.has(n.id)) {
    const k = Math.floor(n.b + 1e-6), f = feelOf(score, k);
    let b = r6(n.b + steps / f);
    // Landed in another beat: snap to that beat's feel.
    const k2 = Math.floor(b + 1e-6);
    if (k2 !== k) b = snap(b, k2, feelOf(score, k2));
    n.b = b; n.p = b; n.t = secOfBeat(score, b);
  }
  dedupe(score);
}
export function remove(score, ids) { score.notes = score.notes.filter(n => !ids.has(n.id)); }
export function add(score, s, b) {
  b = r6(b);
  if (score.notes.some(n => n.s === s && Math.abs(n.b - b) < 1e-6)) return null;
  const n = { id: nextId(score), s, b, p: b, t: secOfBeat(score, b), v: 0.75 };
  score.notes.push(n);
  dedupe(score);
  return n.id;
}

/** Switch the filled-in ghost notes (see ghosts.js) off or back on. */
export function setPooled(score, on) {
  if (on) { for (const n of score.spare || []) n.b = snap(n.p, beatIndex(n.p), feelOf(score, beatIndex(n.p))); score.notes.push(...(score.spare || [])); delete score.spare; }
  else { score.spare = score.notes.filter(n => n.pooled); score.notes = score.notes.filter(n => !n.pooled); }
  dedupe(score);
}

/** Ids of every note of one sound, optionally only between two beats. */
export function idsOfSound(score, s, from = -Infinity, to = Infinity) {
  return new Set(score.notes.filter(n => n.s === s && n.b >= from - 1e-6 && n.b < to - 1e-6).map(n => n.id));
}

/* =====================================================================
   NOTATION: bars of the score → notes for render.js
   ===================================================================== */

// How high a sound sits on the staff, from its key ("g/5/x2" → octave 5, note g).
const height = n => { const [k, o] = (INSTRUMENTS[n.s]?.key || 'c/5').split('/'); return +o * 7 + 'cdefgab'.indexOf(k[0]); };

const CODE = { 1: ['16', false], 2: ['8', false], 3: ['8', true], 4: ['4', false] };

/**
 * Bars [fromBar, toBar) → { pattern: { notes, length }, ids: [[noteIds] per pattern note] }
 * Bar 0 starts at beat 0 (the song's first downbeat).
 * `want` picks which notes to include (default: all of them).
 */
export function notation(score, fromBar, toBar, want = () => true) {
  const bpb = beatsPerBar(score.meter);
  const b0 = fromBar * bpb, b1 = toBar * bpb;
  const inRange = score.notes.filter(n => n.b >= b0 - 1e-6 && n.b < b1 - 1e-6 && want(n));
  const notes = [], ids = [];
  const push = (beat, code, dotted, tuplet, chord) => {
    const keys = [...new Set(chord.map(n => INSTRUMENTS[n.s]?.key || 'c/5'))];
    // Which accent belongs above and which below? Only for charts that print them separately.
    const lowest = score.low && keys.length > 1 ? chord.reduce((a, n) => height(n) < height(a) ? n : a) : null;
    const graced = chord.find(n => n.flam), rolled = chord.find(n => n.roll);
    // Pattern beats are counted from the first bar shown.
    notes.push({
      i: notes.length, beat: r6(beat - b0), code, dotted, tuplet, rest: !chord.length,
      keys: chord.length ? keys : undefined,
      accent: chord.some(n => n.d === 'accent' && n !== lowest),
      accentLow: lowest?.d === 'accent',
      grace: graced ? (graced.flam > 1 ? 'd' : 'f') : undefined, roll: rolled?.roll.k, hand: chord.find(n => n.hand)?.hand,
      ghost: chord.length > 0 && chord.every(n => n.d === 'ghost'),
      open: chord.some(n => INSTRUMENTS[n.s]?.open),
      choke: chord.some(n => n.ring != null && !INSTRUMENTS[n.s]?.open),     // (a hi-hat closing isn't a choke)
      labels: [...new Set(chord.map(n => INSTRUMENTS[n.s]?.short).filter(Boolean))],
      dur: code === '4' ? 1 : 0.5
    });
    ids.push(chord.map(n => n.id));
  };
  for (let k = Math.floor(b0); k < b1; k++) {
    const f = feelOf(score, k);
    const slots = Array.from({ length: f }, () => []);
    for (const n of inRange) {
      const rel = n.b - k;
      if (rel >= -1e-6 && rel < 1 - 1e-6) slots[Math.min(f - 1, Math.round(rel * f))].push(n);
    }
    const onsets = slots.map((s, i) => s.length ? i : -1).filter(i => i >= 0);
    if (!onsets.length) { push(k, '4', false, 0, []); continue; }
    if (f === 4) {
      // Straight 16ths: each note lasts until the next one (rests where nothing starts the beat).
      if (onsets[0] > 0) { const [c, dot] = CODE[onsets[0]]; push(k, c, dot, 0, []); }
      onsets.forEach((o, j) => {
        const len = (onsets[j + 1] ?? 4) - o;
        const [c, dot] = CODE[len];
        push(k + o / 4, c, dot, 0, slots[o]);
      });
    } else {
      // Triplets, 16th triplets and 32nds: one symbol per step.
      const code = f === 3 ? '8' : f === 8 ? '32' : '16';
      for (let i = 0; i < f; i++) push(k + i / f, code, false, f === 3 || f === 6 ? 3 : f === 8 ? 0 : f, slots[i]);
    }
  }
  return { pattern: { notes, length: b1 - b0 }, ids };
}

/**
 * The same bars as one or two staves: the drum kit, and (if the song has
 * any) Latin percussion on its own staff with a key. Two staves because
 * congas and toms would otherwise fight over the same lines.
 */
export function staves(score, fromBar, toBar) {
  const perc = n => !!INSTRUMENTS[n.s]?.perc;
  const used = [...new Set(score.notes.filter(perc).map(n => n.s))];
  const out = [];
  if (!used.length || score.notes.some(n => !perc(n))) out.push(notation(score, fromBar, toBar, n => !perc(n)));
  if (used.length) {
    const key = ALL_SOUNDS.filter(s => used.includes(s)).map(s => `${INSTRUMENTS[s].short} = ${INSTRUMENTS[s].name}`).join(' · ');
    out.push({ ...notation(score, fromBar, toBar, perc), title: 'Percussion', key });
  }
  return out;
}

/* =====================================================================
   MIDI FILE (for Ableton or any DAW)
   ===================================================================== */

/**
 * The score as a Standard MIDI File (type 0, drums on channel 10), with
 * the song's tempo and time signature. Time 0 is the start of the
 * recording, so it lines up with the audio when both start at bar 1.
 */
export function toMidi(score, name = 'Drums') {
  const PPQ = 480;
  const grid = gridOf(score), lead = -grid.beatAt(0);   // beats before the first downbeat
  const ev = [];
  for (const n of score.notes) {
    const inst = INSTRUMENTS[n.s]; if (!inst) continue;
    const tick = Math.max(0, Math.round((n.b + lead) * PPQ));
    const vel = Math.max(1, Math.min(127, Math.round(n.v * 127)));
    const early = Math.round(0.03 * PPQ / (grid.secAt(n.b + 1) - grid.secAt(n.b)));      // 30 ms, in ticks
    for (let g = n.flam || 0; g > 0; g--) { const at = Math.max(0, tick - g * early); ev.push([at, 0x99, inst.midi, Math.max(1, Math.round(vel * 0.4))], [at + Math.max(1, early >> 1), 0x89, inst.midi, 0]); }
    if (n.roll) for (let k = 1; k < n.roll.n; k++) { const at = tick + Math.round(k * n.roll.len / n.roll.n * PPQ); ev.push([at, 0x99, inst.midi, Math.max(1, Math.round(vel * 0.7))], [at + 20, 0x89, inst.midi, 0]); }
    const len = n.ring != null ? Math.max(1, Math.round(n.ring * PPQ)) : PPQ / 8;
    ev.push([tick, 0x99, inst.midi, vel], [tick + len, 0x89, inst.midi, 0]);
  }
  const bytes = [];
  const vlq = x => { const out = [x & 0x7f]; while ((x >>= 7)) out.unshift((x & 0x7f) | 0x80); bytes.push(...out); };
  const meta = (type, data) => { vlq(0); bytes.push(0xff, type); vlq(data.length); bytes.push(...data); };
  meta(0x03, [...new TextEncoder().encode(name)]);
  const tempoBytes = beatSec => { const us = Math.round(1e6 * beatSec); return [(us >> 16) & 255, (us >> 8) & 255, us & 255]; };
  meta(0x51, tempoBytes(grid.secAt(-lead + 1) - grid.secAt(-lead)));
  // A band that drifts: a new tempo on every beat, so the notes stay with the recording.
  if (score.map) {
    const end = score.notes.length ? score.notes[score.notes.length - 1].b + 1 : 0;
    for (let k = Math.ceil(-lead); k <= end; k++) ev.push([Math.max(0, Math.round((k + lead) * PPQ)), 0x51, tempoBytes(grid.secAt(k + 1) - grid.secAt(k))]);
  }
  const [num, den] = score.meter;
  meta(0x58, [num, Math.round(Math.log2(den)), 24, 8]);
  // In time order; at the same moment tempo changes first, then note-offs, then note-ons.
  const order = { 0x51: 0, 0x89: 1, 0x99: 2 };
  ev.sort((a, b) => a[0] - b[0] || order[a[1]] - order[b[1]]);
  let last = 0;
  for (const [tick, status, note, vel] of ev) {
    vlq(tick - last); last = tick;
    if (status === 0x51) bytes.push(0xff, 0x51, 3, ...note); else bytes.push(status, note, vel);
  }
  vlq(0); bytes.push(0xff, 0x2f, 0x00);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 255, PPQ & 255];
  const len = bytes.length;
  const track = [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255];
  return new Blob([new Uint8Array([...head, ...track, ...bytes])], { type: 'audio/midi' });
}
