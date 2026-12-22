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

/* The instruments. `key` is where the note sits on the staff (standard
   drum-set notation: kick in the bottom space, snare 3rd space, cymbals
   as x noteheads above). `voice` is the sound in audio.js. */
export const INSTRUMENTS = {
  crash:  { name: 'Crash',     key: 'a/5/x2', voice: 'crash' },
  ride:   { name: 'Ride',      key: 'f/5/x2', voice: 'ride' },
  hihat:  { name: 'Hi-hat',    key: 'g/5/x2', voice: 'hh' },
  cymbal: { name: 'Cymbal',    key: 'f/5/x2', voice: 'ride' },   // "whichever cymbal you blast on"
  snare:  { name: 'Snare',     key: 'c/5',    voice: 'sn' },
  kick:   { name: 'Kick',      key: 'f/4',    voice: 'bd' },
  hhfoot: { name: 'Hi-hat foot', key: 'd/4/x2', voice: 'hf' }
};
export const LANE_ORDER = ['crash', 'ride', 'hihat', 'cymbal', 'snare', 'kick', 'hhfoot'];

/* KITS: which sound each lane uses. One kit is chosen for the whole app
   (settings.kit), like the click sound: in the bottom bar's More panel or
   next to Play on the Techniques screen. Lanes a kit doesn't list use the
   basic sound. Changing it fires a 'kitchange' event on window so every
   open screen can update. */
export const KITS = {
  metal: { name: 'Metal', kick: 'bdMetal', snare: 'snMetal', cymbal: 'china', ride: 'rideMetal', hihat: 'hhMetal' },
  rock: { name: 'Rock', kick: 'bdRock', snare: 'snRock', cymbal: 'crashRock', crash: 'crashRock', ride: 'rideRock', hihat: 'hhRock' },
  '808': { name: '808', kick: 'bd808', snare: 'sn808', cymbal: 'cy808', crash: 'cy808', ride: 'cy808', hihat: 'hh808', hhfoot: 'hh808' },
  standard: { name: 'Basic' }
};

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
