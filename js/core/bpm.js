/* =====================================================================
   bpm.js — finding a song's tempo and where its beats fall
   ---------------------------------------------------------------------
   Spotify no longer gives apps a song's tempo, so we work it out from
   the audio itself. This is the classic recipe (used by most DJ software
   in some form):

   1. ONSETS: cut the song into short slices (~12 ms apart) and measure how
      much new sound starts in each one ("spectral flux": how much louder
      each frequency got since the last slice). Drum hits make big spikes.
   2. TEMPO: a steady beat means the spike pattern repeats every beat.
      "Autocorrelation" compares the pattern with shifted copies of itself;
      the shift that lines up best is one beat. A gentle preference for
      tempos near 120 BPM settles "is it 90 or 180?" the way people hear it.
   3. FINE-TUNE: try tempos a hair either side and keep the one whose beat
      grid lands on the most spikes across the whole song.
   4. WHERE THE BEATS ARE: slide that grid until it lines up with the
      spikes; that gives the first beat. To guess which beat is "1", pick
      the beat in the bar with the most low-end (kick drum) energy.

   Works best on the drums stem, if the song has been split. It assumes a
   steady tempo (no speeding up or slowing down), which suits most songs
   recorded to a click; for others, tap or type the tempo instead.
   ===================================================================== */

const N = 1024, HOP = 512;                 // slice size and spacing (samples)

// A plain radix-2 FFT, in place. re/im are Float32Arrays of length N.
// (Also used by the drum transcriber.)
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {               // bit-reversal reordering
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {           // butterflies
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

/** Onset strength per slice, overall and low-end (kick) only. */
function onsets(mono, rate) {
  const frames = Math.floor((mono.length - N) / HOP);
  const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const lowBins = Math.ceil(150 / (rate / N));       // up to ~150 Hz
  const env = new Float32Array(frames), low = new Float32Array(frames);
  let prev = new Float32Array(N / 2);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = mono[f * HOP + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const mag = new Float32Array(N / 2);
    let flux = 0, lf = 0;
    for (let b = 1; b < N / 2; b++) {
      mag[b] = Math.log1p(100 * Math.hypot(re[b], im[b]));   // log: quiet parts count too
      const d = mag[b] - prev[b];
      if (d > 0) { flux += d; if (b <= lowBins) lf += d; }
    }
    env[f] = flux; low[f] = lf; prev = mag;
  }
  // Subtract a moving average (about 0.4 s around each slice) so only
  // "peaks above the local level" count.
  const out = new Float32Array(frames), W = 16, pre = new Float64Array(frames + 1);
  for (let f = 0; f < frames; f++) pre[f + 1] = pre[f] + env[f];
  for (let f = 0; f < frames; f++) {
    const a = Math.max(0, f - W), b = Math.min(frames, f + W + 1);
    out[f] = Math.max(0, env[f] - (pre[b] - pre[a]) / (b - a));
  }
  return { env: out, low, fps: rate / HOP };
}

// Sum of onset strength at grid points k*period + phase (in frames).
function gridScore(env, period, phase) {
  let s = 0;
  for (let t = phase; t < env.length - 1; t += period) {
    const i = Math.floor(t), fr = t - i;
    s += env[i] * (1 - fr) + env[i + 1] * fr;
  }
  return s;
}

/**
 * channels: [Float32Array …] at `rate`. Returns
 * { bpm, offset (seconds of the first downbeat), confidence 0–1 } or null.
 */
export function detectTempo(channels, rate, beatsPerBar = 4) {
  // Mono, and at most 4 minutes from 15 s in (skips quiet intros).
  const len = channels[0].length, start = len > rate * 60 ? Math.floor(rate * 15) : 0;
  const end = Math.min(len, start + rate * 240);
  const mono = new Float32Array(end - start);
  for (const ch of channels) for (let i = start; i < end; i++) mono[i - start] += ch[i] / channels.length;
  if (mono.length < rate * 5) return null;

  const { env, low, fps } = onsets(mono, rate);

  // 2. Autocorrelation over 60–220 BPM, weighted towards ~120 BPM.
  const lagMin = Math.floor(fps * 60 / 220), lagMax = Math.ceil(fps * 60 / 60);
  let best = 0, bestLag = 0, total = 0;
  const ac = new Float32Array(lagMax + 2);
  for (let lag = lagMin; lag <= lagMax + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    ac[lag] = s;
  }
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpm = 60 * fps / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    const v = ac[lag] * prior;
    total += ac[lag];
    if (v > best) { best = v; bestLag = lag; }
  }
  if (!bestLag) return null;
  // Parabolic interpolation between neighbouring lags for a finer answer.
  const a = ac[bestLag - 1], b = ac[bestLag], c = ac[bestLag + 1];
  const shift = (a - 2 * b + c) ? 0.5 * (a - c) / (a - 2 * b + c) : 0;
  let period = bestLag + Math.max(-0.5, Math.min(0.5, shift));

  // Tempo-family check. Autocorrelation can lock onto a related speed:
  // half or double, or 2/3 or 3/2 (common with steady 8th-note hats).
  // For each related period, find the best-aligned grid and score the
  // AVERAGE strength per grid point: the real beat level lands on strong
  // hits every time, while a too-fast grid also lands on weaker off-beats.
  const bestPhaseFor = p => {
    let bs = -1, bp = 0;
    for (let ph = 0; ph < p; ph += 0.5) { const s = gridScore(env, p, ph); if (s > bs) { bs = s; bp = ph; } }
    return { score: bs, phase: bp, perPoint: bs * p / env.length };
  };
  const prior = p => Math.exp(-0.5 * (Math.log2((60 * fps / p) / 120) / 1.3) ** 2);
  let choice = null;
  for (const ratio of [1, 2 / 3, 3 / 2, 1 / 2, 2]) {
    const p = period * ratio, bpmQ = 60 * fps / p;
    if (bpmQ < 55 || bpmQ > 250) continue;
    const r = bestPhaseFor(p);
    const value = r.perPoint * prior(p);
    if (!choice || value > choice.value * 1.04) choice = { p, value };   // stay with the first unless clearly better
  }
  period = choice.p;

  // 3 + 4. Fine-tune tempo and phase together on the beat grid.
  let bestScore = -1, bestPhase = 0;
  const p0 = period;
  for (let p = p0 * 0.98; p <= p0 * 1.02; p += p0 * 0.0005) {
    for (let ph = 0; ph < p; ph += 0.5) {
      const s = gridScore(env, p, ph);
      if (s > bestScore) { bestScore = s; period = p; bestPhase = ph; }
    }
  }
  // Which beat of the bar is "1": the one with the most kick energy.
  let bestBeat = 0, bestLow = -1;
  for (let k = 0; k < beatsPerBar; k++) {
    const s = gridScore(low, period * beatsPerBar, bestPhase + k * period);
    if (s > bestLow) { bestLow = s; bestBeat = k; }
  }
  const bpm = 60 * fps / period;
  // Offset from the very start of the file, of the first downbeat.
  const barSec = period * beatsPerBar / fps;
  // (+6 ms: onsets register slightly early in the slices; measured on test tracks)
  let offset = (start / rate) + (bestPhase + bestBeat * period) / fps + 0.006;
  offset = ((offset % barSec) + barSec) % barSec;
  // Confidence: how much the grid stands out from a random grid.
  const avg = env.reduce((x, y) => x + y, 0) / env.length;
  const expected = avg * env.length / period;
  const confidence = Math.max(0, Math.min(1, (bestScore / (expected || 1) - 1) / 2));
  return { bpm: Math.round(bpm * 10) / 10, offset: Math.round(offset * 1000) / 1000, confidence };
}
