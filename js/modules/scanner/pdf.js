/* =====================================================================
   scanner/pdf.js — turns the pages of a PDF into pictures
   ---------------------------------------------------------------------
   The Scanner reads pictures. A PDF isn't one: it's a list of drawing
   instructions ("a line from here to there, this letter here"). PDF.js
   (Mozilla's reader, the same one Firefox uses; Apache 2.0 license, in
   vendor/pdfjs) follows those instructions and draws each page. From there
   a page goes the same way as a photo, only sharper: no shadows, no curves.

   PDF.js is about 2 MB, so it's loaded only when you pick a PDF.
   ===================================================================== */

const HOME = new URL('../../../vendor/pdfjs/', import.meta.url).href;
const LONG_SIDE = 2800;           // pixels: about 14 between two staff lines on a typical page, a bit more than the reader needs
export const MOST_PAGES = 30;     // at once: each page is stored in the browser as a picture

export const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** "2-4, 7" → [2, 3, 4, 7]. Empty = every page. Throws an explanation if it makes no sense. */
export function pageList(text, count) {
  if (!text.trim()) {
    if (count > MOST_PAGES) throw new Error(`this PDF has ${count} pages. Type which ones you want, such as 12-15 (at most ${MOST_PAGES} at a time)`);
    return Array.from({ length: count }, (_, i) => i + 1);
  }
  const out = new Set();
  for (const part of text.split(/[,;]/)) {
    if (!part.trim()) continue;
    const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/.exec(part);
    const from = m ? +m[1] : 0, to = m ? +(m[2] ?? m[1]) : 0;
    if (!m || from < 1 || to < from || to > count) throw new Error(`"${part.trim()}" isn't a page or range in this PDF, which has ${count} page${count === 1 ? '' : 's'}`);
    if (to - from >= MOST_PAGES) throw new Error(`that's more than ${MOST_PAGES} pages at once`);
    for (let i = from; i <= to; i++) out.add(i);
  }
  if (out.size > MOST_PAGES) throw new Error(`that's more than ${MOST_PAGES} pages at once`);
  return [...out].sort((a, b) => a - b);
}

/**
 * A PDF file → [{ name, blob (PNG) }], one per page wanted.
 *   which       the page list as typed, see pageList()
 *   onPage(i, n)  called before each page is drawn
 */
export async function pdfPages(file, which = '', onPage = () => {}) {
  const lib = await import(HOME + 'pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = HOME + 'pdf.worker.min.mjs';
  // wasmUrl: helpers for the picture formats used in scanned books.
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: HOME + 'wasm/' });
  try {
    let doc;
    try { doc = await task.promise; }
    catch (e) { throw new Error(e?.name === 'PasswordException' ? 'this PDF is locked with a password' : 'this PDF couldn\'t be opened'); }
    const want = pageList(which, doc.numPages), out = [], base = file.name.replace(/\.pdf$/i, '');
    for (const [i, n] of want.entries()) {
      onPage(i + 1, want.length);
      const page = await doc.getPage(n), size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(size.width, size.height) });
      const canvas = document.createElement('canvas'); canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#fff' }).promise;
      const blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('the browser ran out of memory for this page');
      out.push({ name: `${base}, page ${n}`, blob });
      canvas.width = canvas.height = 0; page.cleanup();      // give the memory back right away (phones)
    }
    return out;
  } finally { task.destroy(); }
}
