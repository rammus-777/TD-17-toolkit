/* =====================================================================
   kit.js — drum-kit patterns as a step grid
   ---------------------------------------------------------------------
   The rudiment language (notation.js) describes one drum. Grooves like
   blast beats use several drums at once, so they're written as a grid,
   one line per instrument, one character per step, like a drum machine:

       grid: '16'                          each step is a 16th note
       lanes: {
         cymbal: 'x.x.x.x.x.x.x.x.',
         snare:  '.x.x.x.x.x.x.x.x',
         kick:   'x.x.x.x.x.x.x.x.'
       }
       hands:  'R L R L R L R L '          optional sticking, per step

   Characters:  x = hit   X = accent   g = ghost   . = nothing
   Grids:       '8'  '16'  '32'  or '16t' (16th-note triplets)

   WHY A GRID HERE
   It's how drummers think about grooves ("kick on 1, snare on 2..."),
   it's easy to edit by tapping cells, and every lane lines up exactly.
   It turns into the same notes/strokes the rest of the Toolkit uses, so
   the notation renderer and the player work unchanged.
   ===================================================================== */

import { PERCUSSION } from './percussion.js';
import './recorded.js';                // adds the Acoustic kit's voices

/* The instruments. `key` is where the note sits on the staff (standard
   drum-set notation: kick in the bottom space, snare 3rd space, cymbals
   as x noteheads above). `voice` is the sound in audio.js. */
export const INSTRUMENTS = {
  crash:    { name: 'Crash',          key: 'a/5/x2', voice: 'crash',    midi: 49, cymbal: true },
  china:    { name: 'China',          key: 'c/6/x2', voice: 'china',    midi: 52, cymbal: true },
  splash:   { name: 'Splash',         key: 'b/5/x2', voice: 'splash',   midi: 55, cymbal: true },
  ride:     { name: 'Ride',           key: 'f/5/x2', voice: 'ride',     midi: 51, cymbal: true },
  rideBell: { name: 'Ride bell',      key: 'f/5/d2', voice: 'rideBell', midi: 53, cymbal: true },
  // The ride struck like a crash, with the shoulder of the stick on its edge (in the Acoustic kit, a
  // flat ride). Books write it in different ways; a circled x on the ride's line is our choice. MIDI
  // note 59 is "Ride Cymbal 2" in General MIDI, and the ride's edge on the TD-17.
  rideCrash:{ name: 'Ride, crashed',  key: 'f/5/cx', voice: 'rideCrash', midi: 59, cymbal: true },
  hihat:    { name: 'Hi-hat',         key: 'g/5/x2', voice: 'hh',       midi: 42 },
  hihatOpen:{ name: 'Open hi-hat',    key: 'g/5/x2', voice: 'hhOpen',   midi: 46, cymbal: true, open: true },
  // Half open: an "ø" above the note. MIDI has no note for it, so it's saved as an open hi-hat.
  hihatHalf:{ name: 'Half-open hi-hat', row: 'Half-open hat', key: 'g/5/x2', voice: 'hhHalf', midi: 46, cymbal: true, half: true },
  cymbal:   { name: 'Cymbal',         key: 'f/5/x2', voice: 'ride',     midi: 51, cymbal: true },   // "whichever cymbal you blast on"
  tomHigh:  { name: 'High tom',       key: 'e/5',    voice: 'tomBasicHigh',  midi: 48 },
  tomMid:   { name: 'Mid tom',        key: 'd/5',    voice: 'tomBasicMid',   midi: 45 },
  snare:    { name: 'Snare',          key: 'c/5',    voice: 'sn',       midi: 38 },
  // Rimshot: a slash through the notehead. Side stick (cross-stick): an x.
  // Both on the snare's space, as in the usual percussion notation key.
  rimshot:  { name: 'Rimshot',        key: 'c/5/sf', voice: 'rimshot',  midi: 40 },
  sideStick:{ name: 'Side stick (stick click)', row: 'Side stick', key: 'c/5/x2', voice: 'sideStick', midi: 37 },
  // The stick laid across a tom and clicked on its rim. One sound for all toms, so it sits in the middle tom's
  // place, with the x that means the same on the snare. MIDI has no note for it either: it's saved as side stick.
  tomCrossStick: { name: 'Tom cross-stick', row: 'Tom x-stick', key: 'd/5/x2', voice: 'tomCrossStick', midi: 37 },
  tomFloor: { name: 'Floor tom',      key: 'a/4',    voice: 'tomBasicFloor', midi: 43 },
  kick:     { name: 'Kick',           key: 'f/4',    voice: 'bd',       midi: 36 },
  hhfoot:   { name: 'Hi-hat foot',    key: 'd/4/x2', voice: 'hf',       midi: 44 }
};
export const LANE_ORDER = ['crash', 'ride', 'hihat', 'cymbal', 'snare', 'kick', 'hhfoot'];
// Latin and hand percussion (percussion.js) are instruments too, with the
// same voice in every kit.
for (const [k, p] of Object.entries(PERCUSSION)) INSTRUMENTS[k] = { ...p, voice: 'perc:' + k, perc: true };
// Every kit sound, top of the staff to the bottom (the transcription editor's rows and menu).
export const KIT_SOUNDS = ['china', 'crash', 'splash', 'ride', 'rideBell', 'rideCrash', 'hihat', 'hihatHalf', 'hihatOpen', 'tomHigh', 'tomMid', 'tomCrossStick', 'snare', 'rimshot', 'sideStick', 'tomFloor', 'kick', 'hhfoot'];
export const PERC_SOUNDS = Object.keys(PERCUSSION);
export const ALL_SOUNDS = [...KIT_SOUNDS, ...PERC_SOUNDS];

/* KITS: which sound each lane uses. One kit is chosen for the whole app
   (settings.kit), like the click sound: in the bottom bar's More panel or
   next to Play on the Techniques screen. Lanes a kit doesn't list use the
   basic sound. Changing it fires a 'kitchange' event on window so every
   open screen can update. */
export const KITS = {
  metal: { name: 'Metal', kick: 'bdMetal', snare: 'snMetal', cymbal: 'china', china: 'china', ride: 'rideMetal', rideBell: 'rideBellMetal', hihat: 'hhMetal', hihatHalf: 'hhHalfMetal', hihatOpen: 'hhOpenMetal',
           tomHigh: 'tomMetalHigh', tomMid: 'tomMetalMid', tomFloor: 'tomMetalFloor' },
  rock: { name: 'Rock', kick: 'bdRock', snare: 'snRock', cymbal: 'crashRock', crash: 'crashRock', china: 'chinaRock', ride: 'rideRock', hihat: 'hhRock', hihatHalf: 'hhHalfRock', hihatOpen: 'hhOpenRock',
          tomHigh: 'tomRockHigh', tomMid: 'tomRockMid', tomFloor: 'tomRockFloor' },
  // Recordings of a real jazz kit (recorded.js). It has no china or splash, so those stay generated.
  acoustic: { name: 'Acoustic', china: 'chinaRock', cymbal: 'acoustic:ride',
    ...Object.fromEntries(['kick', 'snare', 'rimshot', 'sideStick', 'tomHigh', 'tomMid', 'tomFloor', 'tomCrossStick', 'hihat', 'hihatHalf', 'hihatOpen', 'hhfoot', 'crash', 'ride', 'rideBell', 'rideCrash'].map(k => [k, 'acoustic:' + k])) },
  '808': { name: '808', kick: 'bd808', snare: 'sn808', cymbal: 'cy808', crash: 'cy808', china: 'cy808', splash: 'cy808', ride: 'cy808', rideBell: 'cb', rideCrash: 'cy808', hihat: 'hh808', hihatHalf: 'hhHalf808', hihatOpen: 'hhOpen808', hhfoot: 'hh808',
           tomHigh: 'tom808High', tomMid: 'tom808Mid', tomFloor: 'tom808Floor', sideStick: 'cb' },
  standard: { name: 'Basic' }
};
// The order kits are listed in menus (an object key like '808' would
// otherwise sort first).
export const KIT_ORDER = ['metal', 'rock', 'acoustic', '808', 'standard'];
/** The voice name for one sound in one kit. */
export const voiceFor = (lane, kit) => (KITS[kit] || KITS.standard)[lane] || INSTRUMENTS[lane]?.voice || 'sn';

const STEP = { '8': 0.5, '16': 0.25, '32': 0.125, '16t': 1 / 6 };
const VEL = { x: 0.65, X: 1, g: 0.25 };

/** Steps in one beat (as counted: dotted quarter in 6/8 and 12/8). */
export function stepsPerPulse(meter, grid) {
  const [n, d] = meter;
  const pulse = d === 8 ? (n % 3 === 0 && n > 3 ? 1.5 : 0.5) : 4 / d;
  return Math.max(1, Math.round(pulse / STEP[grid]));
}

/** Steps in one bar for a meter and grid. */
export const stepsPerBar = (meter, grid) => Math.round(meter[0] * 4 / meter[1] / STEP[grid]);

/** Turn a grid definition into { notes, strokes, length } for the renderer and player. */
export function setKit(name) {
  if (!KITS[name]) return;
  window.dispatchEvent(new CustomEvent('kitchange', { detail: name }));
}

export function parseKit(def, kit = 'standard') {
  const sounds = KITS[kit] || KITS.standard;
  const step = STEP[def.grid];
  const lanes = LANE_ORDER.filter(k => def.lanes[k]);
  const n = Math.max(...lanes.map(k => def.lanes[k].length));
  const hands = (def.hands || '').padEnd(n, ' ');
  const notes = [], strokes = [];
  for (let i = 0; i < n; i++) {
    const beat = Math.round(i * step * 1e6) / 1e6;
    const hits = lanes.filter(k => VEL[def.lanes[k][i]]);
    const hand = hands[i].trim() || null;
    notes.push({
      i, beat, dur: step, code: def.grid === '8' ? '8' : def.grid === '32' ? '32' : '16',
      triplet: def.grid === '16t', tuplet: def.grid === '16t' ? 3 : 0,
      rest: !hits.length, hand,
      keys: hits.map(k => INSTRUMENTS[k].key),
      accent: hits.some(k => def.lanes[k][i] === 'X')
    });
    for (const k of hits) strokes.push({ beat, lane: k, inst: sounds[k] || INSTRUMENTS[k].voice, vel: VEL[def.lanes[k][i]], note: i, hand });
  }
  return { notes, strokes, length: Math.round(n * step * 1e6) / 1e6 };
}
