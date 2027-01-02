/* =====================================================================
   scan.worker.js — reads one page, away from the screen
   ---------------------------------------------------------------------
   Reading a page takes a few seconds of solid work. In a "worker" (a second
   thread) it can't freeze the page or make the metronome stumble.

   IN   { gray: Uint8Array (0 black … 255 white), w, h, meter,
          text: the page's words, if it came from a PDF (see pdf.js), in pixels }
   OUT  { type: 'progress', done: 0…1, text }
        { type: 'result', lines: [{ w, h, png (Blob), bars }] }
              one per line of music: the straightened picture, and the bars
              read from it (see readLine in read.js)
          meter: the time signature in force at the end of the page
          tabs: how many lines of guitar tablature were skipped
          rules, marks: the written instructions, and the signs that send you to
              another bar (words.js). Bars are counted from the first one of this page
        { type: 'error', message }
   ===================================================================== */

import * as ort from '../../../vendor/ort/ort.min.mjs';
import { findStaves, straighten } from './staves.js';
import { readLine, WIDTH } from './read.js';
import { repeatSigns, brackets, endings, wipeBrackets, wipeWings, applyMarks, erase } from './marks.js';
import { sortText, place } from './words.js';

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
    const said = sortText(e.data.text || []);
    let page = ink, strips = staves.map(s => straighten(ink, s));
    const brs = strips.map(p => brackets(ink, p));
    /* Words come off the picture before the notes are read: "open" above a note looked like the "o"
       of an open hi-hat. Of the numbers, only bar numbers and the ones of endings. Others can be
       part of the music, like the 3 of a triplet. */
    const near = (n, k) => {              // where a number is, in the strip of line k: [column, row]
      const s = staves[k], i = s.path.reduce((m, p, i) => Math.abs(p.x - n.x) < Math.abs(s.path[m].x - n.x) ? i : m, 0), p = s.path[i];
      return [(n.x - s.x0) / p.s * 12 + 18, (n.y + n.h / 2 - p.y) / p.s];
    };
    const numbers = staves.map((s, k) => said.words.filter(t => t.n).map(t => { const [x, up] = near(t, k); return { t, x, up }; }).filter(o => o.up < -2 && o.up > -14));
    const off = [...said.words.filter(t => !t.n), ...numbers.flatMap((list, k) => list.filter(o => (o.x < 36 && o.up > -6) || brs[k].some(b => o.x > b.x0 - 12 && o.x < b.x0 + 40)).map(o => o.t))];
    if (off.length) { page = { ...ink, d: ink.d.slice() }; erase(page, off); strips = staves.map(s => straighten(page, s)); }
    model = await loading;
    const lines = [], where = []; let count = 0, open = null;
    for (const [i, p] of strips.entries()) {
      post({ type: 'progress', done: 0.7 + 0.3 * i / staves.length, text: `Reading line ${i + 1} of ${staves.length}…` });
      const show = picture(off.length ? straighten(ink, staves[i]) : { ...p, d: p.d.slice() });      // the picture to compare with keeps its words
      const signs = repeatSigns(p), ends = endings(brs[i], signs, numbers[i].map(o => ({ x: o.x, n: (o.t.t.match(/\d+/g) || []).map(Number).filter(n => n > 0 && n < 9) })).filter(o => o.n.length), open, p);
      open = ends.open; wipeBrackets(p, ends.list); wipeWings(p, signs);
      // The model works in steps of 4 pixels, so round the width up to a multiple of 4.
      const W = Math.ceil(p.w / 4) * 4, x = new Float32Array(p.h * W);
      for (let y = 0; y < p.h; y++) x.set(p.d.subarray(y * p.w, (y + 1) * p.w), y * W);
      const out = (await model.run({ ink: new ort.Tensor('float32', x, [1, 1, p.h, W]) })).out;
      const bars = readLine(out.data, out.data.length / WIDTH, meter);
      meter = bars[bars.length - 1]?.meter || meter;
      applyMarks(bars, signs, ends.list);
      // Where this line and its bars are on the page, for placing the words.
      const s = staves[i], space = s.path.reduce((t, q) => t + q.s, 0) / s.path.length, px = c => p.toPage(c * 4, 84)[0];
      where.push({ top: s.y - 2 * space, space, x0: s.x0, x1: s.x1, bars: bars.map((b, k) => ({ a: px(b.from), b: px(b.to), at: count + k })) });
      count += bars.length;
      lines.push({ w: p.w, h: p.h, png: await show, bars });
    }
    post({ type: 'result', lines, meter, tabs, ...place(said, where) });
  } catch (err) { post({ type: 'error', message: err?.message || String(err) }); }
};
