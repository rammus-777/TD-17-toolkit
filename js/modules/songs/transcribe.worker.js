/* =====================================================================
   transcribe.worker.js — listens to a drum track and finds the hits
   ---------------------------------------------------------------------
   Runs in the background (a Web Worker) so the page stays responsive.
     1. features(): the 84-band "how loud is each pitch range" picture,
        100 slices a second (transcribe-core.js).
     2. The models. Each comes in two files:
          …-cnn.onnx runs on 10-second pieces (it only needs a few
          neighbouring slices), which keeps memory low on phones;
          …-rnn.onnx then reads the whole song at once.
        ADTOF and a detailed drum model run unless the song has no kit;
        the Latin percussion model only when asked for. The detailed
        drum model comes in two versions, see KIT_MODEL below.
     3. blend() and decode(): combine what they say and turn it into hits.
     4. A second look at the hi-hat hits: is it half-open? (secondlook.js)

   in:  { left, right, latin, kit }               the drums stem at 44.1 kHz;
                                             latin: percussion to look for too, as
                                             ids from LATIN_SETS and LATIN_EXTRAS ([] for none)
                                             kit: false if the song has no drum kit
   out: { type: 'progress', done }           0…1, repeatedly
        { type: 'result', hits: [{ t, s, strength, vel, loud }], seconds }
              t seconds, s a sound from kit.js, vel how hard (the
              model's guess, 0…1), loud the recording's level there
        { type: 'error', message }
   ===================================================================== */

import * as ort from '../../../vendor/ort/ort.min.mjs';
import { features, blend, decode, audible, oneCymbal, merge, settlePairs, DRUMS, DRUM_SETS, DRUM_SETS_PERC, TRUST, latinPlan, N_BANDS, RATE } from './transcribe-core.js';
import { hatPictures, nameHats, LENGTH } from './secondlook.js';

ort.env.wasm.wasmPaths = new URL('../../../vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
const MODELS = new URL('../../../models/', import.meta.url).href;
/* Two versions of the detailed drum model. `drums` had never heard a conga, so it
   writes them as snare hits. `drums-perc` was trained further to ignore percussion,
   and makes less than half as many of those mistakes. But it's also more cautious about soft
   snare notes, so songs without percussion keep the first one. */
const KIT_MODEL = hasPercussion => hasPercussion ? 'drums-perc' : 'drums';
const PIECE = 1000, OVERLAP = 8;     // frames per piece (10 s), and the context either side

const post = m => self.postMessage(m);

/** The loudest sample from 5 ms before a hit to 40 ms after it. */
function peakAt(mono, t) {
  const i = Math.round(t * RATE); let m = 0;
  for (let k = Math.max(0, i - 220); k < Math.min(mono.length, i + 0.04 * RATE); k++) m = Math.max(m, Math.abs(mono[k]));
  return Math.max(m, 1e-4);
}

/** Run one model over the whole song. Returns its outputs by name. */
async function listen(name, spec, frames, onProgress) {
  const opts = { executionProviders: ['wasm'] };
  const [cnn, rnn] = await Promise.all(['cnn', 'rnn'].map(p => ort.InferenceSession.create(`${MODELS}${name}-${p}.onnx`, opts)));
  const seq = new Float32Array(frames * 640);
  for (let st = 0; st < frames; st += PIECE) {
    const a = Math.max(0, st - OVERLAP), b = Math.min(frames, st + PIECE + OVERLAP);
    const input = new ort.Tensor('float32', spec.subarray(a * N_BANDS, b * N_BANDS), [1, b - a, N_BANDS]);
    const out = (await cnn.run({ spec: input })).seq0.data;
    const keep = Math.min(PIECE, frames - st);
    seq.set(out.subarray((st - a) * 640, (st - a + keep) * 640), st * 640);
    onProgress(0.6 * (st + keep) / frames);
  }
  const res = await rnn.run({ seq0: new ort.Tensor('float32', seq, [frames, 1, 640]) });
  onProgress(1);
  // Free the models' memory before the next one loads (matters on phones).
  await cnn.release(); await rnn.release();
  return Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.data]));
}

/** Rename the hi-hat hits that were half-open. Changes `hits` in place. */
async function lookAtHats(hits, spec, frames) {
  const look = hatPictures(hits, spec, frames); if (!look) return;
  const model = await ort.InferenceSession.create(`${MODELS}hats.onnx`, { executionProviders: ['wasm'] });
  const scores = new Float32Array(look.which.length * 4), AT_ONCE = 64;      // 64 hits at a time keeps memory low on phones
  for (let a = 0; a < look.which.length; a += AT_ONCE) {
    const b = Math.min(look.which.length, a + AT_ONCE);
    const out = await model.run({ hits: new ort.Tensor('float32', look.picture(a, b), [b - a, 2, LENGTH, N_BANDS]) });
    scores.set(out.scores.data, a * 4);
  }
  await model.release();
  nameHats(look.which, scores);
}

self.onmessage = async e => {
  const t0 = performance.now();
  try {
    const { left, right, latin, kit = true } = e.data;
    const mono = new Float32Array(left.length);
    for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;

    // 1. Features (≈ 0–15 % of the work)
    const { data: spec, frames } = features(mono, d => post({ type: 'progress', done: d * 0.15 }));

    // 2. The models, one after another, sharing the rest of the progress bar.
    const drums = KIT_MODEL(latin.length > 0);
    const plan = latinPlan(latin);
    const names = [...(kit ? ['adtof', drums] : []), ...(plan ? [plan.model] : [])], out = {};
    for (const [i, name] of names.entries()) {
      out[name] = await listen(name, spec, frames, d => post({ type: 'progress', done: 0.15 + 0.85 * (i + d) / names.length }));
    }

    // 3. Hits. `hardness` is the detailed model's 0…1 guess at each drum's force.
    const collect = (act, hard, list, sets, trust, width = list.length, tidy = h => h) => tidy(decode(act, frames, width, sets, trust).map(h => ({ ...h, f: Math.round(h.t * 100) * width + h.c }))).map(h => {
      const f = h.f;       // where this hit is in the model's output (noted before tidy, which may rename it)
      return { t: h.t, s: list[h.c], strength: h.strength, vel: Math.max(0.05, Math.min(1, hard[f])), loud: peakAt(mono, h.t) };
    });
    let hits = [], snare = null;
    if (kit) {
      const heard = blend(out.adtof.activations, out[drums].activations, frames);
      // How strongly a snare was felt at every moment, even where it was too
      // faint to count as a hit: ghosts.js compares this across repeated bars.
      const cols = ['snare', 'rimshot', 'sideStick'].map(x => DRUMS.indexOf(x));
      snare = new Float32Array(frames);
      for (let f = 0; f < frames; f++) for (const c of cols) snare[f] = Math.max(snare[f], heard[f * DRUMS.length + c]);
      hits = oneCymbal(audible(collect(heard, out[drums].hardness, DRUMS, latin.length ? DRUM_SETS_PERC : DRUM_SETS, TRUST)));
      await lookAtHats(hits, spec, frames);
    }
    if (plan) {
      const o = out[plan.model];
      hits = merge(hits, collect(o.activations, o.hardness, plan.names, plan.sets, undefined, plan.width, h => settlePairs(h, spec, frames, plan.tumba)));
    }
    post({ type: 'result', hits, snare, seconds: (performance.now() - t0) / 1000 });
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
