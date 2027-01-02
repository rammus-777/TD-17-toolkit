/* =====================================================================
   spoken.js — a voice that says the sticking along with a pattern
   ---------------------------------------------------------------------
   WHAT IT DOES
   SpokenLayer listens in on the pattern player (PatternLayer in
   notation.js) and says each stroke as it's played: "right", "left",
   "right flam", "left drag" ... The Rudiments screen switches it on and off.

   WHICH HAND A FLAM IS NAMED AFTER
   The hand that plays the main stroke. A "right flam" is a soft left
   grace note, then a full right stroke (lR).
   https://www.masterclass.com/articles/how-to-play-flam-rudiments

   WHY NOT THE BROWSER'S BUILT-IN VOICE
   You can't tell it exactly when to speak, so it would always trail behind the
   drums. These words are sound files (sounds/voice/, made by
   tools/build_voice.py), played by the same clock as everything else.

   WHAT HAPPENS WHEN IT GETS FAST
   Every word exists in several lengths, and the longest that fits before the next
   stroke is used. When even the shortest doesn't fit:
     1. "right flam" becomes just "right": which hand matters most,
     2. then strokes are left out, starting with the ones between the counts.
   The screen says so when that happens (see `skipped` and `shortened`).
   ===================================================================== */

import { audio } from './audio.js';
import { RecordedSet } from './recorded.js';

/* The words. hits.json has, for each word, a row per length, longest first:
   [where it starts in the file, how long it is, when its vowel comes], in seconds. */
export const voice = new RecordedSet('voice');

const LEVEL = 0.8;       // how loud the voice is, next to the drums and the click (set by measuring)
const EPS = 1e-6;

/** What to call a stroke besides its hand, or null for a plain one. */
function kindOf(stroke, note) {
  if (stroke.beat > note.beat + EPS) return null;       // the second half of a diddle is a plain stroke
  return { f: 'flam', d: 'drag', m: 'malf' }[note.grace]
    || (note.buzz ? 'buzz' : note.backstick ? 'backstick' : note.sweep ? 'sweep' : null);
}

/**
 * Decide what to say at this tempo.
 *   pattern  { strokes, notes, length } (strokes from expand() in notation.js)
 *   pulse    length of one beat of the meter, in quarter notes
 *   bpm      tempo in quarter notes
 * Returns null while the words aren't loaded yet, otherwise
 *   words      [{ beat, word, row }]: when, which file, which length of it
 *   skipped    how many strokes there's no time to say
 *   shortened  kinds of strokes ("flam") that are only called by their hand
 */
export function planWords({ strokes, notes, length }, pulse, bpm) {
  const table = voice.table;
  if (!table) return null;
  const sec = 60 / bpm;                                  // seconds per quarter note
  const shortest = table.right.at(-1)[1];
  // Grace notes aren't said on their own: "right flam" covers both strokes.
  const main = strokes.filter(s => !s.grace);

  // Who gets a turn first? The beats, then the 8ths and 16ths between them, then the rest.
  const on = (beat, step) => Math.abs(beat / step - Math.round(beat / step)) < 1e-4;
  const rank = s => on(s.beat, pulse) ? 0 : on(s.beat, 0.5) ? 1 : on(s.beat, 0.25) ? 2 : 3;
  // The pattern loops, so the last stroke is also close to the first one.
  const apart = (a, b) => { const d = Math.abs(a - b); return Math.min(d, length - d) || length; };
  const said = [];
  for (const s of [...main].sort((a, b) => rank(a) - rank(b) || a.beat - b.beat)) {
    if (said.every(o => apart(o.beat, s.beat) * sec >= shortest - 0.001)) said.push(s);
  }
  said.sort((a, b) => a.beat - b.beat);

  const shortened = new Set();
  const words = said.map((s, i) => {
    const next = said[i + 1]?.beat ?? said[0].beat + length;
    const time = (next - s.beat) * sec + 0.001;
    const hand = s.hand === 'R' ? 'right' : 'left', kind = kindOf(s, notes[s.note]);
    const fits = word => table[word].find(row => row[1] <= time);
    let word = kind ? `${hand}-${kind}` : hand, row = fits(word);
    if (!row) { shortened.add(kind); word = hand; row = fits(word); }
    return { beat: s.beat, word, row };
  });
  return { words, skipped: main.length - said.length, shortened: [...shortened] };
}

/** The transport layer (see transport.js). `pattern`: the PatternLayer to follow. `click`: for the meter's beat. */
export class SpokenLayer {
  constructor(pattern, click) {
    this.pattern = pattern; this.click = click;
    this.on = false;
    this.playing = [];         // words scheduled or sounding: { src, gain, end }
  }

  /** Switch the voice on or off. Switching on fetches the words (about 0.2 MB) the first time. */
  set(on) {
    this.on = on;
    if (on) voice.load(); else this.reset();
  }

  /** Stop talking right away (also called by the transport when it stops). */
  reset() {
    for (const w of this.playing) w.src.stop();
    this.playing = [];
  }

  schedule(from, to, tr) {
    const p = this.pattern;
    if (!this.on || !p.strokes || !voice.table) return;
    // Work out the words again only when the pattern or the tempo has changed.
    if (this.strokes !== p.strokes || this.bpm !== tr.bpm) {
      this.plan = planWords(p, this.click.pulse, tr.bpm);
      this.strokes = p.strokes; this.bpm = tr.bpm;
    }
    // The same counting of repeats as PatternLayer.schedule().
    const first = Math.max(0, Math.floor((from - p.startBeat) / p.length)), last = Math.floor((to - p.startBeat) / p.length);
    for (let k = first; k <= last; k++) {
      for (const w of this.plan.words) {
        const beat = p.startBeat + k * p.length + w.beat;
        if (beat >= from - 1e-7 && beat < to - 1e-7) this.say(w, tr.timeAt(beat));
      }
    }
  }

  /** Say a word so that its VOWEL falls on time t: that's the moment we feel as "the beat" of a word. */
  say({ word, row: [start, length, vowel] }, t) {
    const ctx = audio.ctx;
    const late = Math.max(0, audio.now - (t - vowel));     // no time left for the whole word? Skip into it
    if (late >= length) return;
    const at = t - vowel + late;
    // One voice can't say two words at once: fade out the one before, if it's still going.
    this.playing = this.playing.filter(w => w.end > audio.now);
    for (const w of this.playing) if (w.end > at) { w.gain.gain.setTargetAtTime(0, at, 0.004); w.end = at + 0.03; w.src.stop(w.end); }
    const src = ctx.createBufferSource(); src.buffer = voice.buffers[word];
    const gain = ctx.createGain(); gain.gain.value = LEVEL;
    // Straight to the master: "Kit volume" and "Click volume" then change the balance with the voice.
    src.connect(gain).connect(audio.master);
    src.start(at, start + late, length - late);
    this.playing.push({ src, gain, end: at + length - late });
  }
}
