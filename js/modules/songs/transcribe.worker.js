/* =====================================================================
   transcribe.worker.js — listens to a drum track and finds the hits
   ---------------------------------------------------------------------
   Runs in the background (a Web Worker) so the page stays responsive.
     1. features(): the 84-band "how loud is each pitch range" picture,
        100 slices a second (transcribe-core.js).
     2. The model, in two parts (see tools/build_adtof_onnx.py):
          adtof-cnn.onnx runs on 10-second pieces (it only needs a few
          neighbouring slices), which keeps memory low on phones;
          adtof-rnn.onnx then reads the whole song at once.
     3. pickPeaks(): turn each sound's likelihood curve into hit times.
     4. For each hit, how loud it was (for accents and ghost notes) and,
        for toms, roughly how high (to tell high, mid and floor toms apart).

   in:  { left, right }                      the drums stem at 44.1 kHz
   out: { type: 'progress', done }           0…1, repeatedly
        { type: 'result', hits: [{ t, cls, strength, loud, pitch }], seconds }
        { type: 'error', message }
   ===================================================================== */

import * as ort from '../../../vendor/ort/ort.min.mjs';
import { features, pickPeaks, THRESHOLDS, N_BANDS, FPS, RATE } from './transcribe-core.js';

ort.env.wasm.wasmPaths = new URL('../../../vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
const MODELS = new URL('../../../models/', import.meta.url).href;
const PIECE = 1000, OVERLAP = 8;     // frames per piece (10 s), and the context either side

const post = m => self.postMessage(m);

self.onmessage = async e => {
  const t0 = performance.now();
  try {
    const { left, right } = e.data;
    const mono = new Float32Array(left.length);
    for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;

    // 1. Features (≈ 0–25 % of the work)
    const { data: spec, frames } = features(mono, d => post({ type: 'progress', done: d * 0.25 }));

    // 2. The model
    const opts = { executionProviders: ['wasm'] };
    const [cnn, rnn] = await Promise.all([
      ort.InferenceSession.create(MODELS + 'adtof-cnn.onnx', opts),
      ort.InferenceSession.create(MODELS + 'adtof-rnn.onnx', opts)
    ]);
    const seq = new Float32Array(frames * 640);
    for (let st = 0; st < frames; st += PIECE) {
      const a = Math.max(0, st - OVERLAP), b = Math.min(frames, st + PIECE + OVERLAP);
      const input = new ort.Tensor('float32', spec.subarray(a * N_BANDS, b * N_BANDS), [1, b - a, N_BANDS]);
      const out = (await cnn.run({ spec: input })).seq0.data;
      const keep = Math.min(PIECE, frames - st);
      seq.set(out.subarray((st - a) * 640, (st - a + keep) * 640), st * 640);
      post({ type: 'progress', done: 0.25 + 0.35 * Math.min(1, (st + keep) / frames) });
    }
    post({ type: 'progress', done: 0.65 });
    const act = (await rnn.run({ seq0: new ort.Tensor('float32', seq, [frames, 1, 640]) })).activations.data;
    post({ type: 'progress', done: 0.95 });

    // 3. Peaks per sound
    const hits = [];
    for (let c = 0; c < 5; c++) {
      const curve = new Float32Array(frames);
      for (let i = 0; i < frames; i++) curve[i] = act[i * 5 + c];
      for (const p of pickPeaks(curve, THRESHOLDS[c])) hits.push({ t: p.t, cls: c, strength: p.strength });
    }

    // 4. Loudness (peak level in the 40 ms after the hit) and, for toms,
    //    the strongest low band (≈ the drum's pitch) from the features.
    for (const h of hits) {
      const i0 = Math.round(h.t * RATE), i1 = Math.min(mono.length, i0 + Math.round(0.04 * RATE));
      let m = 0; for (let i = Math.max(0, i0 - 220); i < i1; i++) { const v = Math.abs(mono[i]); if (v > m) m = v; }
      h.loud = m;
      if (h.cls === 2) {
        const f = Math.min(frames - 1, Math.round(h.t * FPS) + 2);
        let best = 0, bv = -1;
        for (let k = 8; k < 36; k++) { const v = spec[f * N_BANDS + k]; if (v > bv) { bv = v; best = k; } }   // ≈ 40–400 Hz
        h.pitch = best;
      }
    }
    hits.sort((a, b) => a.t - b.t);
    post({ type: 'result', hits, seconds: (performance.now() - t0) / 1000 });
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
