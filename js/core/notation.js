/* =====================================================================
   notation.js — the Toolkit's shared notation format, and its player
   ---------------------------------------------------------------------
   THE PATTERN LANGUAGE
   Exercises are written as short text, one token per written note:

       [grace] HAND [marks] / DURATION [t] [.]

     grace     f = flam (one grace note, other hand)
               d = drag (two grace notes, other hand)
               m = "malf", a reversed flam: grace note just AFTER the stroke
     HAND      R or L   ( - for a rest )
     marks     >  accent        ~  diddle (written once, played twice)
               z  buzz stroke   g  ghost note
               b  backstick (hit with the butt end: X notehead)
               s  sweep/swipe (stick brushed across the head)
     DURATION  4 quarter, 8 eighth, 16 sixteenth, 32 thirty-second
     t         triplet (three in the time of two)
     q         quintuplet (five in the time of four)
     .         dotted (one and a half times as long)
     |         bar line (optional, only for readability)

   Examples:   "R>/16 L/16 R/16 R/16"  paradiddle, accent on the first note
               "fR>/8t L/8t R/8t"      flam accent in eighth-note triplets
               "R~/16 L~/16 R>/8"      five-stroke roll

   WHY A TEXT FORMAT
   It's short enough to read and type by hand, which matters for the
   scanner later: a photo becomes this text, you check it, the Toolkit
   plays it. Every module (rudiments, techniques, songs) uses the same
   format, so they all get notation, playback and scoring for free.

   NOTES vs STROKES
   A "note" is what's written. A "stroke" is what your stick does: one
   diddled note = two strokes, one flam = a grace stroke + the main stroke.
   parse() reads notes; expand() turns notes into strokes for playback and
   (later) for checking your playing over MIDI.
   ===================================================================== */

import { audio, voices } from './audio.js';

const TOKEN = /^([fdm]?)([RL-])([>~zgbs]*)\/(4|8|16|32)([tq]?)(\.?)$/;

/** Turn pattern text into a list of notes with their position in beats. */
export function parse(src) {
  const notes = [];
  let beat = 0;
  for (const tok of src.trim().split(/\s+/)) {
    if (tok === '|') continue;
    const m = TOKEN.exec(tok);
    if (!m) throw new Error(`Can't read "${tok}" in the pattern`);
    const [, grace, hand, marks, code, trip, dot] = m;
    let dur = 4 / Number(code);          // quarter = 1 beat
    if (dot) dur *= 1.5;
    if (trip === 't') dur *= 2 / 3;
    if (trip === 'q') dur *= 4 / 5;
    notes.push({
      i: notes.length,
      beat: round(beat), dur: round(dur),
      code, dotted: !!dot, triplet: trip === 't', tuplet: trip === 't' ? 3 : trip === 'q' ? 5 : 0,
      rest: hand === '-', hand: hand === '-' ? null : hand,
      grace: grace || null,
      accent: marks.includes('>'), diddle: marks.includes('~'),
      buzz: marks.includes('z'), ghost: marks.includes('g'),
      backstick: marks.includes('b'), sweep: marks.includes('s')
    });
    beat += dur;
  }
  return { notes, length: round(beat) };
}

// Thirds don't add up exactly in floating point (1/3+1/3+1/3 = 0.999...),
// so positions are rounded to a fine grid.
const round = x => Math.round(x * 1e6) / 1e6;
const other = h => (h === 'R' ? 'L' : 'R');

/* Loudness of each kind of stroke (0..1). Accent vs normal vs ghost is
   the biggest difference, like the stick heights your Afro 6/8 book gives. */
export const VEL = { accent: 1, normal: 0.6, ghost: 0.22, grace: 0.28, diddle2: 0.5 };

/** Turn notes into individual strokes.
    beat: when (in beats), dt: tiny offset in seconds (grace notes come a
    few milliseconds early), hand, vel, note: index of the written note. */
export function expand(notes) {
  const strokes = [];
  for (const n of notes) {
    if (n.rest) continue;
    const vel = n.accent ? VEL.accent : n.ghost ? VEL.ghost : VEL.normal;
    if (n.grace === 'f') strokes.push({ beat: n.beat, dt: -0.03, hand: other(n.hand).toLowerCase(), vel: VEL.grace, note: n.i, grace: true });
    if (n.grace === 'm') strokes.push({ beat: n.beat, dt: 0.035, hand: other(n.hand).toLowerCase(), vel: VEL.grace, note: n.i, grace: true });
    if (n.grace === 'd') {
      strokes.push({ beat: n.beat, dt: -0.07, hand: other(n.hand).toLowerCase(), vel: VEL.grace, note: n.i, grace: true });
      strokes.push({ beat: n.beat, dt: -0.04, hand: other(n.hand).toLowerCase(), vel: VEL.grace * 0.9, note: n.i, grace: true });
    }
    if (n.diddle) {
      strokes.push({ beat: n.beat, hand: n.hand, vel, note: n.i });
      strokes.push({ beat: round(n.beat + n.dur / 2), hand: n.hand, vel: n.accent ? VEL.normal : VEL.diddle2, note: n.i });
    } else {
      strokes.push({ beat: n.beat, hand: n.hand, vel, note: n.i, buzz: n.buzz, dur: n.dur,
                     inst: n.backstick ? 'stick' : n.sweep ? 'sweep' : 'sn' });
    }
  }
  return strokes.sort((a, b) => a.beat - b.beat || (a.dt || 0) - (b.dt || 0));
}

/** Swap every R and L in pattern text (used for "lead with left"). */
export function swapHands(src) {
  return src.replace(/(^|\s)([fdm]?)([RL])/g, (m, sp, g, h) => sp + g + (h === 'R' ? 'L' : 'R'));
}

/** Sticking as text, e.g. "lR L R | rL R L", for display under the notation. */
export function stickingText(strokes) {
  return strokes.map(s => s.hand).join(' ').replace(/([lr]) ([RL])/g, '$1$2');
}

/* =====================================================================
   PatternLayer — plays a pattern on the transport, looping.
   startBeat: where the first repetition begins (after any count-in).
   onLoop(k): called as repetition k starts (used by the speed trainer).
   ===================================================================== */
export class PatternLayer {
  constructor() { this.clear(); }
  set(pattern, startBeat) {
    // Kit grooves arrive with their strokes already worked out (kit.js).
    this.strokes = pattern.strokes || expand(pattern.notes);
    this.notes = pattern.notes;
    this.length = pattern.length;
    this.startBeat = startBeat;
    this.lastLoop = -1;
  }
  clear() { this.strokes = null; this.notes = null; this.onLoop = null; }
  reset() { this.clear(); }
  get playing() { return !!this.strokes; }

  schedule(from, to, tr) {
    if (!this.strokes) return;
    const L = this.length, E = 1e-7;
    const k0 = Math.max(0, Math.floor((from - this.startBeat) / L));
    const k1 = Math.floor((to - this.startBeat) / L);
    for (let k = k0; k <= k1; k++) {
      const base = this.startBeat + k * L;
      if (k > this.lastLoop && base < to - E) { this.lastLoop = k; this.onLoop?.(k); }
      for (const s of this.strokes) {
        const b = base + s.beat;
        if (b < from - E || b >= to - E) continue;
        // Grace notes are a few ms early; never schedule in the past (the
        // browser refuses negative or past times on some paths).
        const when = Math.max(tr.timeAt(b) + (s.dt || 0), audio.now);
        if (s.buzz) voices.snBuzz(when, s.vel, s.dur * 60 / tr.bpm);
        else (voices[s.inst] || voices.sn)(when, s.vel);
      }
    }
  }

  /** Where are we? { countIn: true } before the start, otherwise the loop
      number and the position inside the pattern (in beats). */
  position(beat) {
    if (!this.strokes) return null;
    if (beat < this.startBeat) return { countIn: true, left: this.startBeat - beat };
    const rel = beat - this.startBeat;
    return { loop: Math.floor(rel / this.length), pos: rel % this.length };
  }
}
