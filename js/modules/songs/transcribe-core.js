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
   before it counts as a hit. The thresholds were chosen on hand-annotated
   recordings of real drums. */
export const DRUM_SETS = [
  { of: [0], min: 0.36 },              // kick
  { of: [1, 12, 2], min: 0.24 },       // snare, rimshot, side stick
  { of: [3, 4, 5], min: 0.32 },        // hi-hat: closed, open, pedal
  { of: [6, 7, 8], min: 0.40 },        // toms
  { of: [9], min: 0.28 },              // crash
  { of: [10, 11], min: 0.28 }          // ride, ride bell
];
// How much to trust each drum when choosing between them (1 unless listed).
// The model calls out the ride bell too often, so it needs a stronger case.
export const TRUST = { 11: 0.75 };

/* The Latin percussion model's 16 outputs, and which compete. Maracas,
   cabasa and shaker sound too alike to tell apart, so they share one
   output; so do the two wood blocks, long and short güiro, and open and
   muted triangle. Change them in Editing mode. */
export const LATIN = ['congaSlap', 'congaHigh', 'congaLow', 'bongoHigh', 'bongoLow', 'timbaleHigh', 'timbaleLow',
  'cowbell', 'agogoHigh', 'agogoLow', 'claves', 'woodblockHigh', 'guiroShort', 'shaker', 'tambourine', 'triangle'];
export const LATIN_SETS = [[0, 1, 2], [3, 4], [5, 6], [7], [8, 9], [10], [11], [12], [13], [14], [15]].map(of => ({ of, min: 0.4 }));
/* The drum models have never heard of congas, so they call them toms (and a
   cowbell a ride bell). Where a percussion hit lands on the same moment as
   one of these, the drum hit is dropped. */
const LOOKALIKE = {};
for (const s of ['congaSlap', 'congaHigh', 'congaLow', 'bongoHigh', 'bongoLow', 'timbaleHigh', 'timbaleLow']) LOOKALIKE[s] = ['tomHigh', 'tomMid', 'tomFloor', 'sideStick'];
for (const s of ['cowbell', 'agogoHigh', 'agogoLow', 'claves', 'woodblockHigh']) LOOKALIKE[s] = ['rideBell', 'sideStick', 'tomHigh'];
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
  for (const { of, min } of sets) {
    // The set's curve: whichever of its drums is likeliest at each moment.
    const curve = new Float32Array(frames);
    for (let f = 0; f < frames; f++) for (const c of of) curve[f] = Math.max(curve[f], Math.min(1, act[f * width + c]));
    for (const p of pickPeaks(curve, min)) {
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
