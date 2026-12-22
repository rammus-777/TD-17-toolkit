/* =====================================================================
   transcribe-core.js — the maths around the drum transcription model
   ---------------------------------------------------------------------
   The model (models/adtof-drums.onnx, from ADTOF by Zehren, Alunno and
   Bientinesi, via ADTOF-pytorch by Xavier Riley; CC BY-NC-SA 4.0) listens
   to drum audio 100 times a second and says, for five sounds, how likely
   it is that one was just hit:

       0 kick   1 snare   2 toms   3 hi-hat   4 cymbals

   This file does what happens before and after the model, exactly as
   the original does it (checked against its own test recording: the same
   136 out of 136 notes):

   BEFORE: features(). Cut the audio into overlapping slices 10 ms apart,
     measure how loud each frequency is in each slice (an FFT), then group
     the frequencies into 84 bands, 12 per octave like piano keys, and take
     a logarithm (because hearing works in ratios, not differences).

   AFTER: pickPeaks(). The model's output is a wobbly "likelihood" curve
     per sound. A hit is where the curve is a local peak AND rises clearly
     above its recent average AND above that sound's threshold. Peaks
     closer than 20 ms are merged into one.
   ===================================================================== */

import { fft } from '../../core/bpm.js';

export const RATE = 44100, FPS = 100, NFFT = 2048, HOP = Math.round(RATE / FPS);
export const CLASSES = ['kick', 'snare', 'toms', 'hihat', 'cymbals'];
// How sure the model must be before it counts as a hit (the original's values).
export const THRESHOLDS = [0.22, 0.24, 0.32, 0.22, 0.30];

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
