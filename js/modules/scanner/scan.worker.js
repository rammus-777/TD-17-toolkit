/* =====================================================================
   scan.worker.js — reads one page, away from the screen
   ---------------------------------------------------------------------
   Reading a page takes a few seconds of solid work. In a "worker" (a second
   thread) it can't freeze the page or make the metronome stumble.

   IN   { gray: Uint8Array (0 black … 255 white), w, h, meter }
   OUT  { type: 'progress', done: 0…1, text }
        { type: 'result', lines: [{ w, h, png (Blob), bars }] }
              one per line of music: the straightened picture, and the bars
              read from it (see readLine in read.js)
          meter: the time signature in force at the end of the page
          tabs: how many lines of guitar tablature were skipped
        { type: 'error', message }
   ===================================================================== */

import * as ort from '../../../vendor/ort/ort.min.mjs';
import { findStaves, straighten } from './staves.js';
import { readLine, WIDTH } from './read.js';

ort.env.wasm.wasmPaths = new URL('../../../vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
const MODEL = new URL('../../../models/scanner.onnx', import.meta.url).href;
const post = m => self.postMessage(m);
let model = null;                          // kept between pages

/** The straightened line as a small picture to show beside the result. */
async function picture({ w, h, d }) {
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d'), im = x.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { const v = 255 - 255 * d[i]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

self.onmessage = async e => {
  try {
    const { gray, w, h } = e.data;
    let meter = e.data.meter;            // stays in force until the page prints another one
    post({ type: 'progress', done: 0.05, text: 'Finding the lines of music…' });
    const loading = model || ort.InferenceSession.create(MODEL, { executionProviders: ['wasm'] });
    const { ink, staves, tabs } = findStaves({ w, h, d: Float32Array.from(gray) });
    model = await loading;
    const lines = [];
    for (const [i, s] of staves.entries()) {
      post({ type: 'progress', done: 0.7 + 0.3 * i / staves.length, text: `Reading line ${i + 1} of ${staves.length}…` });
      const p = straighten(ink, s);
      // The model works in steps of 4 pixels, so round the width up to a multiple of 4.
      const W = Math.ceil(p.w / 4) * 4, x = new Float32Array(p.h * W);
      for (let y = 0; y < p.h; y++) x.set(p.d.subarray(y * p.w, (y + 1) * p.w), y * W);
      const out = (await model.run({ ink: new ort.Tensor('float32', x, [1, 1, p.h, W]) })).out;
      const bars = readLine(out.data, out.data.length / WIDTH, meter);
      meter = bars[bars.length - 1]?.meter || meter;
      lines.push({ w: p.w, h: p.h, png: await picture(p), bars });
    }
    post({ type: 'result', lines, meter, tabs });
  } catch (err) { post({ type: 'error', message: err?.message || String(err) }); }
};
