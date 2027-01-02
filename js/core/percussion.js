/* =====================================================================
   percussion.js — Latin and hand percussion: names, notation and sounds
   ---------------------------------------------------------------------
   WHY RECORDED SAMPLES HERE, WHEN THE DRUM KITS ARE SYNTHESIZED
   A kick or a hi-hat can be faked well with a sine wave and some noise.
   A conga slap, a güiro scrape or a set of maracas can't: their character
   is in tiny details that are hard to build from scratch. So these are
   short recordings (about 420 KB in total, one FLAC file each).

   WHERE THE RECORDINGS COME FROM
   The FluidR3 GM sound bank by Frank Wen, released under the MIT license
   (see sounds/percussion/LICENSE.txt). tools/build_percussion.py made
   the files. The timbale shell (cáscara), which the bank doesn't have, is
   synthesized at the bottom of this file. The tumba, the muted congas and the
   cuica come from Virtuosity Drums (CC0), at several strengths: see recorded.js.

   WHY THE MUTED CONGAS ARE TUNED UP
   The library has one muted conga, on a drum that rings at 165 Hz when it's
   open. The Toolkit's congas ring at 293 Hz (high) and 260 Hz (low). So
   the same recording is played faster, once to match each of them. The
   tumba stays as recorded (139 Hz): it's the lowest drum of the family.

   HOW THEY'RE WRITTEN
   There is no single standard for writing all of these on one staff:
   books and arrangers each choose lines and print a key. So the Toolkit
   puts them on their own "Percussion" staff under the drum kit's, and
   labels every note with a short code (CH = high conga) plus a key.
   That way nothing depends on remembering which line is which.

   Each entry:
     name   shown in menus            short  the label under the note
     row    shorter name for the editing grid, where the full one won't fit
     key    line or space + notehead  midi   General MIDI drum note
     peak   playback loudness, set so the instruments sit well together
     rec    for the sounds from recorded.js: which recording, how loud and how fast
   ===================================================================== */

import { audio, voices, outBus, tone, noiseHit } from './audio.js';
import { RecordedSet } from './recorded.js';

export const PERCUSSION = {
  congaSlap:     { name: 'Conga slap',       short: 'CS', key: 'c/5/x2', midi: 62, peak: 0.8 },
  congaHigh:     { name: 'High conga',       short: 'CH', key: 'c/5',    midi: 63, peak: 0.85 },
  congaLow:      { name: 'Low conga',        short: 'CL', key: 'a/4',    midi: 64, peak: 0.85 },
  congaHighMute: { name: 'Muted high conga', row: 'High muted', short: 'HM', key: 'c/5/d2', midi: 62, peak: 0.7, rec: { from: 'congaMute', db: 7, rate: 293 / 165 } },
  congaLowMute:  { name: 'Muted low conga',  row: 'Low muted',  short: 'LM', key: 'a/4/d2', midi: 62, peak: 0.7, rec: { from: 'congaMute', db: 7, rate: 260 / 165 } },
  tumba:         { name: 'Tumba',            short: 'Tu', key: 'f/4',    midi: 64, peak: 0.85, rec: { from: 'tumba', db: 10.5 } },
  bongoHigh:     { name: 'High bongo',       short: 'BH', key: 'e/5',    midi: 60, peak: 0.75 },
  bongoLow:      { name: 'Low bongo',        short: 'BL', key: 'd/5',    midi: 61, peak: 0.75 },
  timbaleHigh:   { name: 'High timbale',     short: 'TH', key: 'f/5',    midi: 65, peak: 0.75 },
  timbaleLow:    { name: 'Low timbale',      short: 'TL', key: 'b/4',    midi: 66, peak: 0.75 },
  timbaleShell:  { name: 'Timbale shell (cáscara)', row: 'Cáscara', short: 'Sh', key: 'f/5/x2', midi: 37, synth: true },
  cowbell:       { name: 'Cowbell',          short: 'CB', key: 'g/5/t2', midi: 56, peak: 0.55 },
  agogoHigh:     { name: 'High agogo',       short: 'AH', key: 'b/5/t2', midi: 67, peak: 0.5 },
  agogoLow:      { name: 'Low agogo',        short: 'AL', key: 'a/5/t2', midi: 68, peak: 0.5 },
  claves:        { name: 'Claves',           short: 'Cv', key: 'a/5/x2', midi: 75, peak: 0.6 },
  woodblockHigh: { name: 'High wood block', row: 'High block',  short: 'WH', key: 'b/5/x2', midi: 76, peak: 0.6 },
  woodblockLow:  { name: 'Low wood block', row: 'Low block',   short: 'WL', key: 'g/5/x2', midi: 77, peak: 0.6 },
  guiroShort:    { name: 'Güiro, short',     short: 'GS', key: 'd/4/x2', midi: 73, peak: 0.55 },
  guiroLong:     { name: 'Güiro, long',      short: 'GL', key: 'd/4/d2', midi: 74, peak: 0.55 },
  maracas:       { name: 'Maracas',          short: 'Ma', key: 'e/4/x2', midi: 70, peak: 0.5 },
  cabasa:        { name: 'Cabasa',           short: 'Ca', key: 'f/4/x2', midi: 69, peak: 0.5 },
  shaker:        { name: 'Shaker',           short: 'Sk', key: 'g/4/x2', midi: 82, peak: 0.5 },
  tambourine:    { name: 'Tambourine',       short: 'Tb', key: 'd/4/t2', midi: 54, peak: 0.5 },
  triangle:      { name: 'Triangle, open', row: 'Triangle',   short: 'TO', key: 'c/6/t2', midi: 81, peak: 0.35 },
  triangleMute:  { name: 'Triangle, muted', row: 'Tri. muted',  short: 'TM', key: 'c/6/x2', midi: 80, peak: 0.35 },
  vibraslap:     { name: 'Vibraslap',        short: 'Vs', key: 'c/6/d2', midi: 58, peak: 0.5 },
  cuicaMute:     { name: 'Cuica, muted',     short: 'QM', key: 'b/4/x2', midi: 78, peak: 0.6, rec: { from: 'cuicaMute', db: 4 } },
  cuicaOpen:     { name: 'Cuica, open',      short: 'QO', key: 'b/4/t2', midi: 79, peak: 0.6, rec: { from: 'cuicaOpen', db: 4 } }
};
export const isPercussion = s => s in PERCUSSION;

/* ---------- loading ---------- */

const buffers = {};          // sound name → decoded recording
let loading = null;
const strengths = new RecordedSet('percussion');      // the ones with several strengths

/** Fetch and decode the recordings, once. Safe to call as often as you like. */
export function loadPercussion() {
  strengths.load();
  if (loading) return loading;
  // An offline context can decode audio without waiting for a tap on the
  // page, which the real one (audio.ctx) may need.
  const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const dec = new AC(1, 1, 44100);
  loading = Promise.all(Object.entries(PERCUSSION).filter(([, p]) => !p.synth && !p.rec).map(async ([k]) => {
    const res = await fetch(new URL(`../../sounds/percussion/${k}.flac`, import.meta.url));
    if (!res.ok) throw new Error(`${k}: ${res.status}`);
    buffers[k] = await dec.decodeAudioData(await res.arrayBuffer());
  })).catch(err => { loading = null; console.warn('Percussion sounds not loaded:', err); });   // try again next time
  return loading;
}

/* ---------- voices ----------
   One voice per instrument, named "perc:<name>", used by playHit() just
   like the kit's drums. */
for (const [k, p] of Object.entries(PERCUSSION)) {
  if (p.synth) continue;
  if (p.rec) {
    voices['perc:' + k] = (t, v) => {
      if (!strengths.play(p.rec.from, t, v, p.rec)) tone(t, 'triangle', 700, 500, v * 0.3, 0.05);    // still loading
    };
    continue;
  }
  voices['perc:' + k] = (t, v) => {
    const buf = buffers[k];
    if (!buf) {                       // still loading: a plain tick keeps the rhythm audible
      loadPercussion(); tone(t, 'triangle', 700, 500, v * 0.3, 0.05); return;
    }
    const ctx = audio.ctx;
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = audio.tune;   // custom kits can tune a sound up or down (1 = as recorded)
    // A softer hit isn't just quieter, it's duller: close a low-pass filter
    // a little as the hit gets softer.
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3500 + 16500 * Math.min(1, v);
    const g = ctx.createGain(); g.gain.value = p.peak * v;
    src.connect(lp).connect(g).connect(outBus());
    src.start(t);
  };
}

/* Cáscara: the stick on the metal side of the timbale. A bright, dry
   click with a short metallic ring. */
voices['perc:timbaleShell'] = (t, v) => {
  noiseHit(t, 'bandpass', 5200, v * 0.9, 0.018);
  for (const [hz, a, d] of [[1180, 0.28, 0.06], [2730, 0.24, 0.05], [4310, 0.18, 0.035]]) tone(t, 'sine', hz, 0, v * a, d);
};
