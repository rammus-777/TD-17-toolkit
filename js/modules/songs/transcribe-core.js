/* =====================================================================
   transcribe-core.js — the maths around the drum transcription models
   ---------------------------------------------------------------------
   Two models listen to the drums 100 times a second and say how likely it
   is that each drum was just hit:

     ADTOF      five broad sounds: kick, snare, toms, hi-hat, cymbals.
                (Zehren, Alunno and Bientinesi, via ADTOF-pytorch by Xavier
                Riley; CC BY-NC-SA 4.0.) Best at WHEN something was hit.
     Detailed   thirteen drums: open, closed and pedal hi-hat, ride, ride
                bell and crash, three toms, snare, rimshot, side stick,
                kick. It also says how hard each was hit. Made for the
                Toolkit by training ADTOF further (tools/train/README.md).
                Best at WHICH drum it was.

   blend() combines them, and a third, optional model listens for Latin
   percussion.

   BEFORE the models: features(). Cut the audio into overlapping slices
     10 ms apart, measure how loud each frequency is in each slice (an
     FFT), then group the frequencies into 84 bands, 12 per octave like
     piano keys, and take a logarithm (because hearing works in ratios,
     not differences).

   AFTER: decode(). A model's output is a wobbly "likelihood" curve per
     drum. A hit is where the curve is a local peak AND rises clearly above
     its recent average AND above a threshold (pickPeaks). Drums that can't
     sound at the same moment (open and closed hi-hat, say) compete: only
     the likeliest one is kept.
     Fast playing needs a second rule (fastPeaks): in a blast beat or a
     double bass run the next hit arrives before the average has settled, so
     "clearly above its recent average" stops working.
   ===================================================================== */

import { fft } from '../../core/bpm.js';

export const RATE = 44100, FPS = 100, NFFT = 2048, HOP = Math.round(RATE / FPS);

/* The detailed model's 13 outputs, as sounds from kit.js. (The order comes
   from the training data; it only matters that it's the same here.) */
export const DRUMS = ['kick', 'snare', 'sideStick', 'hihat', 'hihatOpen', 'hhfoot',
  'tomHigh', 'tomMid', 'tomFloor', 'crash', 'ride', 'rideBell', 'rimshot'];
// Which of ADTOF's five sounds (kick, snare, toms, hi-hat, cymbals) each belongs to.
const BROAD = [0, 1, 1, 3, 3, 3, 2, 2, 2, 4, 4, 4, 1];
/* Drums that compete for the same moment, and how sure the models must be
   before it counts as a hit. `min` is for the ordinary rule (how far above
   the recent average), chosen on hand-annotated recordings of real drums.
   `peak` and `run` are for fast playing, see fastPeaks(). They were chosen on
   those recordings and on made-up metal drum parts together, so that metal
   gains without the other music losing. */
export const DRUM_SETS = [
  { of: [0], min: 0.36, peak: 0.45, run: 0.10 },        // kick
  { of: [1, 12, 2], min: 0.24, peak: 0.35, run: 0.10 }, // snare, rimshot, side stick
  { of: [3, 4, 5], min: 0.32, peak: 0.40 },             // hi-hat: closed, open, pedal
  { of: [6, 7, 8], min: 0.40, peak: 0.50, run: 0.30 },  // toms
  { of: [9], min: 0.28, peak: 0.30 },                   // crash
  { of: [10, 11], min: 0.28, peak: 0.35 }               // ride, ride bell
];
/* Congas and bongos sound like faint toms and kicks to the drum models, so in a song with
   percussion the second rule would write many that nobody played. There it's
   left out for toms, and stricter for the kick. */
export const DRUM_SETS_PERC = DRUM_SETS.map(s => s.of[0] === 6 ? { of: s.of, min: s.min } : s.of[0] === 0 ? { of: s.of, min: s.min, peak: 0.5 } : s);
// How much to trust each drum when choosing between them (1 unless listed).
// The model calls out the ride bell too often, so it needs a stronger case.
export const TRUST = { 11: 0.75 };

/* The Latin percussion model's 16 outputs, and which compete. Maracas,
   cabasa and shaker sound too alike to tell apart, so they share one
   output; so do the two wood blocks, long and short güiro, and open and
   muted triangle. Change them in Editing mode. */
export const LATIN = ['congaSlap', 'congaHigh', 'congaLow', 'bongoHigh', 'bongoLow', 'timbaleHigh', 'timbaleLow',
  'cowbell', 'agogoHigh', 'agogoLow', 'claves', 'woodblockHigh', 'guiroShort', 'shaker', 'tambourine', 'triangle'];
// Grouped by instrument. The person ticks which ones a song has (by `id`),
// because the model imagines instruments that aren't there.
export const LATIN_SETS = [
  { id: 'conga', name: 'Congas', of: [0, 1, 2] },
  { id: 'bongo', name: 'Bongos', of: [3, 4] },
  { id: 'timbale', name: 'Timbales', of: [5, 6] },
  { id: 'cowbell', name: 'Cowbell', of: [7] },
  { id: 'claves', name: 'Claves', of: [10] },
  { id: 'guiro', name: 'Güiro', of: [12] },
  { id: 'shaker', name: 'Shaker, maracas or cabasa', of: [13] },
  { id: 'woodblock', name: 'Wood block', of: [11] },
  { id: 'agogo', name: 'Agogo bells', of: [8, 9] },
  { id: 'tambourine', name: 'Tambourine', of: [14] },
  { id: 'triangle', name: 'Triangle', of: [15] }
].map(s => ({ ...s, min: 0.2 }));
/* Three more things to tick, heard by a second version of that model. It was
   trained further with muted conga strokes and a cuica, which gives it three
   extra outputs (16, 17 and 18). It's only used, and only downloaded, when
   one of these is ticked. The ordinary one takes muted strokes for slaps.
   `with`: a muted stroke and a tumba are part of a set of congas, so ticking
   them looks for congas too.
   Muted strokes are all written on the high conga. That's a default, not
   something heard: a muted skin hardly has a pitch, and when we compared
   pitches, one drum's muted strokes were often split over two.
   The last name has no output of its own: settlePairs() finds the tumba by
   comparing pitches. */
export const LATIN_MORE = [...LATIN, 'congaHighMute', 'cuicaMute', 'cuicaOpen', 'tumba'];
const LATIN_OUTPUTS = { latin: LATIN.length, 'latin-more': LATIN.length + 3 };
export const LATIN_EXTRAS = [
  { id: 'congaMute', name: 'Muted conga strokes', with: 'conga' },
  { id: 'tumba', name: 'Tumba (a third, lower conga)', with: 'conga' },
  { id: 'cuica', name: 'Cuica', of: [17, 18], min: 0.2 }
];
/** The tick boxes in reading order: a set of congas and its extras stay together. */
export const LATIN_BOXES = [...LATIN_SETS.flatMap(x => [x, ...LATIN_EXTRAS.filter(e => e.with === x.id)]), ...LATIN_EXTRAS.filter(e => !e.with)];
/** What to listen for, given the ticked ids: which model, how many outputs it has, their names and the sets. Null for nothing. */
export function latinPlan(ticked) {
  const extras = LATIN_EXTRAS.filter(x => ticked.includes(x.id)), ids = new Set([...ticked, ...extras.map(x => x.with)]);
  const sets = [...LATIN_SETS, ...LATIN_EXTRAS.filter(x => x.of)].filter(x => ids.has(x.id));
  if (!sets.length) return null;
  const mute = ids.has('congaMute'), model = mute || ids.has('cuica') ? 'latin-more' : 'latin';
  return { model, width: LATIN_OUTPUTS[model], names: LATIN_MORE, tumba: ids.has('tumba'),
    sets: sets.map(x => x.id === 'conga' && mute ? { ...x, of: [...x.of, 16] } : x) };
}
/* The drum models have never heard of congas, so they call them toms (and a
   cowbell a ride bell). Where a percussion hit lands on the same moment as
   one of these, the drum hit is dropped. */
const LOOKALIKE = {};
for (const s of ['congaSlap', 'congaHigh', 'congaLow', 'congaHighMute', 'congaLowMute', 'tumba', 'bongoHigh', 'bongoLow', 'timbaleHigh', 'timbaleLow']) LOOKALIKE[s] = ['tomHigh', 'tomMid', 'tomFloor', 'sideStick'];
for (const s of ['cowbell', 'agogoHigh', 'agogoLow', 'claves', 'woodblockHigh']) LOOKALIKE[s] = ['rideBell', 'sideStick', 'tomHigh'];
LOOKALIKE.claves.push('rimshot');   // in tests, claves were often heard as a rimshot too
/**
 * Leave out "hits" where the drums are practically silent. In a passage without drums, a split
 * drums stem still holds a whisper of the other instruments. The models judge the shape of
 * a sound more than its level, so they hear drums in it. One test song ended with 90 seconds of
 * music without drums, and got 270 notes there.
 * The limit is 35 dB (about 1/56 of the height of the wave) under the song's middle hit. Soft ghost
 * notes and hi-hats can be under it too, so a faint hit only goes if the music around it is just
 * as faint: the middle hit of the 8 seconds around it is under the limit as well.
 */
export function audible(hits) {
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1], least = (middle(hits.map(h => h.loud)) || 0) / 56;
  return hits.filter(h => h.loud >= least || middle(hits.filter(o => Math.abs(o.t - h.t) <= 4).map(o => o.loud)) >= least);
}
/**
 * A crash and a hi-hat at the same moment are nearly always ONE cymbal that the models couldn't name: a loose,
 * washy hi-hat sounds like both. Written out, it would even need three hands when there's a snare with it.
 * So keep the likelier of the two. (A hi-hat closed with the foot can go with anything, so that one stays.)
 * How we know: in 23 hand-annotated songs none of the 151 crashes came with a hi-hat, and of real drummers'
 * 5,877 crashes in the Groove MIDI Dataset, 98 did (under 2%). Where the models heard both, the annotation said
 * one cymbal every time, and in 11 of 12 cases it was the likelier one.
 */
export function oneCymbal(hits) {
  const TOGETHER = 0.03, gone = new Set(), hats = hits.filter(h => h.s === 'hihat' || h.s === 'hihatOpen');
  for (const c of hits) if (c.s === 'crash') {
    const h = hats.find(h => !gone.has(h) && Math.abs(h.t - c.t) <= TOGETHER + 1e-6);
    if (h) gone.add(c.strength > h.strength ? h : c);
  }
  return hits.filter(h => !gone.has(h));
}
/** Kit hits + percussion hits → one list, without the mistaken doubles. */
export function merge(kit, latin) {
  const kept = kit.filter(k => !latin.some(p => Math.abs(p.t - k.t) <= 0.03 && LOOKALIKE[p.s]?.includes(k.s)));
  return [...kept, ...latin].sort((a, b) => a.t - b.t);
}

/**
 * Combine the two models. For each broad sound, take a weighted average of what
 * ADTOF (40%) and the detailed model (60%) say, and share it out between that sound's
 * drums the way the detailed model does. `broad` is [frames x 5], `fine`
 * is [frames x 13] and is changed in place.
 */
export function blend(broad, fine, frames) {
  const n = DRUMS.length, top = new Float32Array(5);
  for (let f = 0; f < frames; f++) {
    top.fill(0);
    for (let c = 0; c < n; c++) top[BROAD[c]] = Math.max(top[BROAD[c]], fine[f * n + c]);
    for (let c = 0; c < n; c++) {
      const g = BROAD[c];
      fine[f * n + c] *= (0.6 * top[g] + 0.4 * broad[f * 5 + g]) / Math.max(top[g], 1e-3);
    }
  }
  return fine;
}

/**
 * Likelihood curves [frames x width] → hits [{ t, c, strength }], where c is
 * the output number. `sets` as DRUM_SETS above.
 */
export function decode(act, frames, width, sets, trust = {}) {
  const hits = [];
  for (const { of, min, peak, run } of sets) {
    // The set's curve: whichever of its drums is likeliest at each moment.
    const curve = new Float32Array(frames);
    for (let f = 0; f < frames; f++) for (const c of of) curve[f] = Math.max(curve[f], Math.min(1, act[f * width + c]));
    let found = pickPeaks(curve, min);
    if (peak) found = fastPeaks(curve, found, peak, run);
    for (const p of found) {
      // Which drum: the likeliest within 10 ms either side of the peak.
      const f0 = Math.round(p.t * FPS); let best = of[0], bv = -1;
      for (const c of of) for (let f = Math.max(0, f0 - 1); f <= Math.min(frames - 1, f0 + 1); f++) {
        const v = act[f * width + c] * (trust[c] ?? 1); if (v > bv) { bv = v; best = c; }
      }
      hits.push({ t: p.t, c: best, strength: p.strength });
    }
  }
  return hits.sort((a, b) => a.t - b.t);
}

/* ---------- high or low drum? ----------
   The Latin model hears "a conga" well, but often picks the wrong one of the
   pair: one player's low conga can be tuned like another's high conga. A
   listener would compare the two within the song, so we do the same. Measure
   the main pitch of every conga hit, then see whether those pitches fall
   into two clear groups. If so, the upper group is the high drum and the
   lower group the low one. If not, it's probably one drum, and the model's
   own answer stands. On test music with both drums playing, the right drum
   went from 61% to 77% of hits. */
const PAIRS = [   // output numbers, and the range (Hz) to look for the pitch in
  { high: 1, low: 2, from: 120, to: 450 },     // congas (slaps are left alone)
  { high: 3, low: 4, from: 220, to: 1500 },    // bongos
  { high: 5, low: 6, from: 150, to: 900 },     // timbales
  { high: 17, low: 18, from: 200, to: 1200 }   // cuica: pressing the skin (muted) raises the squeak
];
const CONGA_LOW = 2, BONGO_LOW = 4, TUMBA = 19;
const median = a => {
  const s = Float64Array.from(a).sort(), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The same for three drums: the two places to cut, and the upper group's middle; null if they don't form three groups. */
function threeGroups(pitches) {
  if (pitches.length < 9) return null;
  const s = Float64Array.from(pitches).sort(), n = s.length;
  // Long songs have thousands of hits. Trying every pair of cuts would take
  // minutes, so only cut between neighbors that are clearly apart.
  const gaps = [...s].map((x, i) => i ? { i, d: x - s[i - 1] } : { i, d: 0 }).sort((a, b) => b.d - a.d).slice(0, 40).map(g => g.i).sort((a, b) => a - b);
  const cost = (g, m) => g.reduce((c, x) => c + Math.min(9, (x - m) ** 2), 0);
  let best = null;
  for (const i of gaps) for (const j of gaps) {
    if (i < 2 || j < i + 2 || j > n - 2) continue;
    const parts = [s.subarray(0, i), s.subarray(i, j), s.subarray(j)], middles = parts.map(median);
    const c = parts.reduce((sum, g, k) => sum + cost(g, middles[k]), 0);
    if (!best || c < best.c) best = { c, i, j, middles };
  }
  if (!best) return null;
  const { i, j, middles: [a, b, c] } = best;
  const spread = median([...s].map((x, k) => Math.abs(x - (k < i ? a : k < j ? b : c)))) + 0.15;
  // As for two drums, but each only needs 8% of the hits: the tumba often plays just a note or two per bar.
  if (Math.min(b - a, c - b) < 1.5 || Math.min(b - a, c - b) / spread < 5 || Math.min(i, j - i, n - j) / n < 0.08) return null;
  return { cuts: [(s[i - 1] + s[i]) / 2, (s[j - 1] + s[j]) / 2], upper: c };
}

/** The main pitch of what STARTED at time t, in semitones, or null if nothing did. */
function pitchAt(spec, frames, t, bands) {
  const k = Math.round(t * FPS);
  const mean = (band, a, b) => {
    a = Math.max(0, Math.min(frames - 1, a)); b = Math.max(a + 1, Math.min(frames, b));
    let v = 0; for (let f = a; f < b; f++) v += spec[f * N_BANDS + band];
    return v / (b - a);
  };
  // Just after the hit minus just before it, so notes already ringing cancel out.
  const rise = bands.map(b => mean(b.i, k + 2, k + 9) - mean(b.i, k - 5, k - 1));
  let j = 0; for (let i = 1; i < rise.length; i++) if (rise[i] > rise[j]) j = i;
  if (rise[j] <= 0.02) return null;
  // Average the peak with its neighbors: finer than one band (a semitone).
  let sum = 0, weight = 0;
  for (let i = Math.max(0, j - 1); i <= Math.min(rise.length - 1, j + 1); i++) {
    const w = Math.max(0, rise[i]); sum += w * bands[i].semitone; weight += w;
  }
  return sum / weight;
}

/** Where to cut a list of pitches in two, and the upper group's middle; null if they don't form two groups. */
function twoGroups(pitches) {
  if (pitches.length < 6) return null;           // too few to compare
  const s = Float64Array.from(pitches).sort(), n = s.length;
  // How far the group is from its middle; one stray pitch can only count so much.
  const cost = (g, m) => g.reduce((c, x) => c + Math.min(9, (x - m) ** 2), 0);
  let best = null;
  for (let i = 2; i < n - 1; i++) {
    const a = s.subarray(0, i), b = s.subarray(i), ma = median(a), mb = median(b), c = cost(a, ma) + cost(b, mb);
    if (!best || c < best.c) best = { c, i, ma, mb };
  }
  const { i, ma, mb } = best, gap = mb - ma;
  const spread = median([...s].map((x, k) => Math.abs(x - (k < i ? ma : mb)))) + 0.15;
  // Two drums means: at least 1.5 semitones apart, much further than each
  // group's own spread, and each with a fair share (20%) of the hits.
  if (gap < 1.5 || gap / spread < 5 || Math.min(i, n - i) / n < 0.2) return null;
  return { cut: (s[i - 1] + s[i]) / 2, upper: mb };
}

/** Correct high/low in hits from decode() on the Latin model (changes them in place). */
export function settlePairs(hits, spec, frames, tumba = false) {
  const centers = filterbank().map(({ start, weights }, i) => {
    let hz = 0; weights.forEach((w, b) => { hz += w * (start + b) * RATE / NFFT; });
    return { i, hz, semitone: 12 * Math.log2(Math.max(1, hz)) };
  });
  /* Bongos are tuned above the congas, and the two often hit together. The
     conga is louder, so its pitch would be taken for a low bongo. Once the
     high conga's pitch is known (PAIRS has congas first), only look for
     bongos from about half an octave above it. */
  let conga = null;      // the high conga's pitch, in semitones
  for (const { high, low, from, to } of PAIRS) {
    const lowest = low === BONGO_LOW && conga !== null ? Math.max(from, 1.4 * 2 ** (conga / 12)) : from;
    const bands = centers.filter(b => b.hz >= lowest && b.hz <= to);
    const mine = hits.filter(h => h.c === high || h.c === low).map(h => ({ h, p: pitchAt(spec, frames, h.t, bands) }));
    const pitches = mine.filter(m => m.p !== null).map(m => m.p), groups = twoGroups(pitches);
    // Three congas, if the person says so and the pitches agree. Otherwise it's high and low as usual.
    const three = tumba && low === CONGA_LOW ? threeGroups(pitches) : null;
    if (three) {
      conga = three.upper;
      for (const { h, p } of mine) if (p !== null) h.c = p > three.cuts[1] ? high : p > three.cuts[0] ? low : TUMBA;
      continue;
    }
    if (low === CONGA_LOW && pitches.length >= 6) conga = groups ? groups.upper : median(pitches);
    if (groups) for (const { h, p } of mine) if (p !== null) h.c = p > groups.cut ? high : low;
  }
  return hits;
}

/* ---------- the 84-band filterbank (as madmom builds it) ---------- */
let FB = null;   // [{ start, weights: Float32Array }] per band
function filterbank() {
  if (FB) return FB;
  const fftFreq = i => i * RATE / NFFT;
  const freqs = [];
  for (let f = 20; f <= 20000 * (1 + 1e-12); f *= 2 ** (1 / 12)) freqs.push(f);
  // Nearest FFT bin for each frequency, keeping only bins that go up.
  const bins = [];
  for (const f of freqs) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < NFFT / 2; i++) { const d = Math.abs(fftFreq(i) - f); if (d < bd) { bd = d; best = i; } }
    if (!bins.length || best > bins[bins.length - 1]) bins.push(best);
  }
  FB = [];
  for (let i = 0; i < bins.length - 2; i++) {
    const l = bins[i], c = bins[i + 1], r = bins[i + 2];
    const w = new Float32Array(NFFT / 2);
    if (r - l < 2) w[l] = 1;
    else {
      for (let b = l; b < c; b++) w[b] = (b - l) / (c - l);
      w[c] = 1;
      for (let b = c + 1; b < Math.min(r, NFFT / 2); b++) w[b] = (r - b) / (r - c);
    }
    let sum = 0; for (const v of w) sum += v;
    let lo = NFFT, hi = 0;
    for (let b = 0; b < w.length; b++) if (w[b]) { w[b] /= sum || 1; lo = Math.min(lo, b); hi = b; }
    FB.push({ start: lo, weights: w.slice(lo, hi + 1) });
  }
  return FB;
}
export const N_BANDS = 84;

/** mono Float32Array at 44.1 kHz → Float32Array [frames × 84], frames = 1 + floor(len / 441) */
export function features(mono, onProgress) {
  const fb = filterbank();
  const frames = 1 + Math.floor(mono.length / HOP);
  const out = new Float32Array(frames * N_BANDS);
  // Hann window, symmetric (numpy's np.hanning).
  const win = new Float32Array(NFFT).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (NFFT - 1)));
  const re = new Float32Array(NFFT), im = new Float32Array(NFFT), mag = new Float32Array(NFFT / 2);
  for (let f = 0; f < frames; f++) {
    // Each slice is centred on its time (zero padding before the start).
    const start = f * HOP - NFFT / 2;
    for (let i = 0; i < NFFT; i++) {
      const j = start + i;
      re[i] = j >= 0 && j < mono.length ? mono[j] * win[i] : 0; im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < NFFT / 2; b++) mag[b] = Math.hypot(re[b], im[b]);
    for (let k = 0; k < N_BANDS; k++) {
      const { start: s0, weights } = fb[k];
      let v = 0; for (let b = 0; b < weights.length; b++) v += weights[b] * mag[s0 + b];
      out[f * N_BANDS + k] = Math.log10(1 + v);
    }
    if (onProgress && f % 2000 === 0) onProgress(f / frames);
  }
  return { data: out, frames };
}

/** One sound's likelihood curve → hit times in seconds (madmom's peak picking). */
export function pickPeaks(act, threshold) {
  const n = act.length, PRE_AVG = 10, POST_AVG = 1, PRE_MAX = 2, POST_MAX = 1, COMBINE = 2;
  const at = (a, i) => a[Math.max(0, Math.min(n - 1, i))];        // "edge" padding
  const proc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0; for (let k = -PRE_AVG; k <= POST_AVG; k++) s += at(act, i + k);
    proc[i] = Math.max(0, act[i] - s / (PRE_AVG + 1 + POST_AVG));
  }
  const peaks = [];
  for (let i = 0; i < n; i++) {
    if (proc[i] < threshold) continue;
    let m = -Infinity; for (let k = -PRE_MAX; k <= POST_MAX; k++) m = Math.max(m, at(proc, i + k));
    if (proc[i] >= m) peaks.push(i);
  }
  // Merge peaks closer than 20 ms, keeping the strongest.
  const kept = [];
  let group = [];
  const flush = () => { if (group.length) kept.push(group.reduce((a, b) => proc[b] > proc[a] ? b : a)); group = []; };
  for (const i of peaks) { if (group.length && i - group[group.length - 1] > COMBINE) flush(); group.push(i); }
  flush();
  return kept.map(i => ({ t: i / FPS, strength: act[i] }));
}

/**
 * The hits pickPeaks() misses when the playing is fast. Returns all hits, old and new, in order.
 *
 * WHY: pickPeaks asks "is this clearly above the average of the last 0.1 s?". At
 * 240 BPM, 16ths are 62 ms apart, so that average is full of the hits just before.
 * Each new one then hardly stands out, and in a test blast beat only 1 kick
 * in 6 survived, although the model had heard nearly all of them.
 *
 * So here a hit is a hill with a DIP on both sides: the curve must fall to two thirds
 * of its height or less, within 50 ms, before and after. That works at any speed.
 *   peak  how high the hill must be (0…1)
 *   run   a lower height that's enough in the middle of a run: with at
 *         least three sure hits within 0.2 s, on both sides of it. A drummer's feet
 *         don't skip one stroke of a fast run, so a faint hill there is most
 *         likely a real hit. Left out = don't do this for this drum.
 */
export function fastPeaks(act, found, peak, run = null) {
  const n = act.length, NEAR = 4, DIP = 5, WINDOW = 20;     // in frames of 10 ms
  const lowest = (a, b) => { let m = Infinity; for (let i = Math.max(0, a); i <= Math.min(n - 1, b); i++) m = Math.min(m, act[i]); return m; };
  const hill = i => {
    if (act[i] < act[i - 1] || act[i] <= act[i + 1]) return false;
    for (let k = Math.max(0, i - NEAR + 1); k <= Math.min(n - 1, i + NEAR - 1); k++) if (act[k] > act[i]) return false;
    return Math.max(lowest(i - DIP, i - 1), lowest(i + 1, i + DIP)) <= 0.65 * act[i];
  };
  // Every hill high enough to matter that isn't (right next to) a hit we already have.
  const taken = new Uint8Array(n), hits = new Uint8Array(n);
  const mark = i => { hits[i] = 1; taken.fill(1, Math.max(0, i - NEAR + 1), i + NEAR); };
  for (const p of found) mark(Math.round(p.t * FPS));
  const out = [...found], add = i => out.push({ t: i / FPS, strength: act[i] }), faint = [];
  for (let i = 1; i < n - 1; i++) {
    if (act[i] < (run ?? peak) || taken[i] || !hill(i)) continue;
    if (act[i] >= peak) { add(i); mark(i); } else faint.push(i);
  }
  for (const i of faint) {
    if (taken[i]) continue;
    let before = 0, after = 0;
    for (let k = 1; k <= WINDOW; k++) { before += hits[i - k] || 0; after += hits[i + k] || 0; }
    if (before && after && before + after >= 3) add(i);     // (not marked: a faint hit can't vouch for the next one)
  }
  return out.sort((a, b) => a.t - b.t);
}
