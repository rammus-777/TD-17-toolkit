/* =====================================================================
   separate.worker.js — splits a song into stems, in the background
   ---------------------------------------------------------------------
   This runs in a Web Worker: a separate thread, so the app stays
   responsive while the heavy maths runs (it can take minutes).

   THE MODEL
   Demucs v4 ("HTDemucs", by Meta, MIT licence) is a neural network
   trained to pull a mix apart into drums, bass, vocals and "other". We
   run an ONNX export of it with ONNX Runtime Web:
   - WebGPU (the graphics chip) when the browser offers it: fastest.
   - otherwise WebAssembly on the processor: works everywhere, slower.
   The demucs-web library (vendor/demucs-web) cuts the song into ~8 s
   pieces with some overlap, runs each through the model and blends the
   results back together.

   The model file is ~181 MB. It's downloaded once, then kept in the
   browser's cache ("toolkit-models"), so later splits start right away
   and also work offline.

   MESSAGES
   in:  { cmd: 'separate', left, right, modelUrl, gpu }
   out: { type: 'progress', phase, done, total }   (repeated)
        { type: 'result', stems: { drums: [L, R], … }, backend, seconds }
        { type: 'error', message }
   ===================================================================== */

import * as ort from '../../../vendor/ort/ort.min.mjs';
import { DemucsProcessor } from '../../../vendor/demucs-web/processor.js';

const MODEL_CACHE = 'toolkit-models';

// Where ONNX Runtime finds its .wasm file (next to ort.min.mjs).
ort.env.wasm.wasmPaths = new URL('../../../vendor/ort/', import.meta.url).href;
// Multi-threading needs special server headers GitHub Pages can't send,
// so we use one thread (WebGPU doesn't need threads anyway).
ort.env.wasm.numThreads = 1;

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

/** The model's bytes: from the cache if we have them, else download (with progress) and cache. */
async function modelBytes(url) {
  let cache = null;
  try { cache = await caches.open(MODEL_CACHE); } catch { /* no cache in this browser mode */ }
  const hit = cache && await cache.match(url);
  if (hit) { post({ type: 'progress', phase: 'model-cached', done: 1, total: 1 }); return hit.arrayBuffer(); }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't download the model (${res.status}).`);
  const total = +res.headers.get('Content-Length') || 181e6;
  const reader = res.body.getReader(), parts = [];
  let done = 0, last = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    parts.push(value); done += value.length;
    if (done - last > 2e6) { last = done; post({ type: 'progress', phase: 'download', done, total }); }
  }
  const bytes = new Uint8Array(done);
  let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
  if (cache) {
    try { await cache.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })); }
    catch { /* not enough space to keep it: fine, it'll download again next time */ }
  }
  return bytes.buffer;
}

async function hasWebGPU() {
  try { return !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { return false; }
}

self.onmessage = async e => {
  const { cmd, left, right, modelUrl, gpu } = e.data;
  if (cmd !== 'separate') return;
  const t0 = performance.now();
  try {
    const bytes = await modelBytes(modelUrl);
    const useGPU = gpu && await hasWebGPU();
    post({ type: 'progress', phase: 'loading', done: 0, total: 1, backend: useGPU ? 'webgpu' : 'wasm' });
    const proc = new DemucsProcessor({
      ort,
      sessionOptions: { executionProviders: useGPU ? ['webgpu', 'wasm'] : ['wasm'] },
      onProgress: p => post({ type: 'progress', phase: 'separate', done: p.currentSegment, total: p.totalSegments })
    });
    await proc.loadModel(bytes);
    post({ type: 'progress', phase: 'separate', done: 0, total: 1 });
    const r = await proc.separate(left, right);
    const stems = {}, transfer = [];
    for (const name of ['drums', 'bass', 'vocals', 'other']) {
      stems[name] = [r[name].left, r[name].right];
      transfer.push(r[name].left.buffer, r[name].right.buffer);
    }
    post({ type: 'result', stems, backend: useGPU ? 'webgpu' : 'wasm', seconds: (performance.now() - t0) / 1000 }, transfer);
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
