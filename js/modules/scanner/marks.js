/* =====================================================================
   marks.js — repeat signs and ending brackets, found in the picture
   ---------------------------------------------------------------------
   The reader model knows repeat signs, but it learned them in their plain form. With
   decorated ones ("wings" at the top and bottom) or at the very end of a line it
   often just says "bar line". Both signs have a simple shape, though,
   so they can be found with plain measuring, like the staves (staves.js):

     repeat sign   a thick line as tall as the staff, with one dot in each
                   of the two middle spaces on one side of it, and nothing
                   in the spaces above and below those
     ending        a long thin line above the staff, with a hook down at its
                   left end

   Everything is measured on the straightened line ("strip"): 12 pixels
   between staff lines, the top line at row 84 and the bottom one at 132.
   ===================================================================== */

import { SPACE, UP } from './staves.js';

const MID = UP * SPACE, TOP = MID - 2 * SPACE, BOTTOM = MID + 2 * SPACE;

/** The repeat signs of a strip: [{ x, left, right }]. left: dots on its left side (so it's the END of a repeat), right: a start. */
export function repeatSigns({ w, d }) {
  const mean = (x, a, b) => { let t = 0; for (let y = a; y <= b; y++) t += d[y * w + x]; return t / (b - a + 1); };
  const out = [];
  for (let x = 0; x < w; x++) {
    // A thick line: dark all the way down, for a third of a space or more.
    if (mean(x, TOP + 2, BOTTOM - 2) < 0.75) continue;
    let e = x; while (e + 1 < w && mean(e + 1, TOP + 2, BOTTOM - 2) >= 0.75) e++;
    if (e - x + 1 >= 3 && e - x + 1 <= 14) {
      const left = dots(x - 1, -1), right = dots(e + 1, 1);
      if (left || right) out.push({ x: (x + e) / 2, left, right });
    }
    x = e;
  }
  return out;
  // Two dots within two spaces of the thick line? (There's usually a thin line in between.)
  function dots(from, dir) {
    let run = 0;
    for (let k = 0; k < 2.2 * SPACE; k++) {
      const c = from + dir * k; if (c < 0 || c >= w) break;
      const inner = Math.min(mean(c, MID - 8, MID - 4), mean(c, MID + 4, MID + 8)), outer = Math.max(mean(c, TOP + 4, TOP + 8), mean(c, BOTTOM - 8, BOTTOM - 4));
      if (inner > 0.5 && outer < 0.3) run++;
      // The run has ended: as wide as a dot? Two note heads in those spaces would be wider.
      else { if (run >= 2 && run <= 9) return true; run = 0; }
    }
    return false;
  }
}

/**
 * The ending brackets above a strip: [{ x0, x1, row }] in strip pixels.
 *   ink     the page, `strip` the result of straighten(): brackets can be higher than the strip reaches, so this
 *           looks at the page itself, along the same path.
 */
export function brackets(ink, strip) {
  const HIGH = -5 * SPACE, LOW = TOP - 8, H = LOW - HIGH + 14, W = strip.w, v = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let x = 0; x < W; x++) {
    const [px, py] = strip.toPage(x, r + HIGH), i = Math.round(px), j = Math.round(py);
    // The darkest of three pixels, so a line thinner than a strip pixel isn't missed.
    if (i >= 0 && i < ink.w && j >= 1 && j < ink.h - 1) v[r * W + x] = Math.max(ink.d[j * ink.w + i], ink.d[(j - 1) * ink.w + i], ink.d[(j + 1) * ink.w + i]);
  }
  const at = (r, x) => r >= 0 && r < H && x >= 0 && x < W ? v[r * W + x] : 0;
  const line = (r, x) => Math.max(at(r - 1, x), at(r, x), at(r + 1, x)) > 0.4;
  // How many dark rows, counted straight through the line? A beam is half a space thick, these brackets a fraction of that.
  const thin = (r, x) => { let a = [r, r - 1, r + 1].find(k => at(k, x) > 0.4), b = a; while (at(a - 1, x) > 0.4) a--; while (at(b + 1, x) > 0.4) b++; return b - a < 4; };
  // A hook: dark for a space straight down from the line, with nothing beside it.
  const hook = (r, x) => { let on = 0, clear = 0; for (let k = 3; k <= SPACE; k++) { if (Math.max(at(r + k, x - 1), at(r + k, x), at(r + k, x + 1)) > 0.4) on++; if (at(r + k, x - 5) < 0.3) clear++; } return on >= SPACE - 3 && clear >= SPACE - 4; };
  const found = [];
  for (let r = 2; r < H - 14; r++) for (let x = 0; x < W; x++) {
    if (!line(r, x)) continue;
    let e = x, gap = 0, slim = 0; for (let k = x; k < W && gap < 6; k++) if (line(r, k)) { e = k; gap = 0; if (thin(r, k)) slim++; } else gap++;
    if (e - x > 5 * SPACE && slim > 0.7 * (e - x)) found.push({ x0: x, x1: e, row: r });
    x = e + gap;
  }
  // The same line shows up in several rows: keep the longest.
  found.sort((a, b) => b.x1 - b.x0 - a.x1 + a.x0); const lines = [];
  for (const f of found) if (!lines.some(l => Math.abs(l.row - f.row) < 8 && f.x0 < l.x1 && f.x1 > l.x0)) lines.push(f);
  const out = [];
  for (const l of lines) {
    // "1." and "2." often share one long line, so cut it wherever a hook hangs down. A hook at the far right only closes it.
    const cuts = []; for (let x = Math.max(0, l.x0 - 3); x < l.x1 - 2 * SPACE; x++) if (hook(l.row, x) && !(cuts.length && x - cuts[cuts.length - 1] < 6 * SPACE)) cuts.push(x);      // (a stem that touches the line looks like a hook too, but no bar is that short)
    cuts.forEach((c, i) => out.push({ x0: c, x1: cuts[i + 1] ?? l.x1, row: l.row + HIGH }));
  }
  return out.sort((a, b) => a.x0 - b.x0);
}

/** Some repeat signs have "wings": curved ends above and below the staff. Next to a note they look like part of it, so off they go. */
export function wipeWings({ w, d }, signs) {
  for (const s of signs) for (const [on, dir] of [[s.left, -1], [s.right, 1]]) if (on)
    for (let k = 0; k < 2.3 * SPACE; k++) for (let y = 3; y <= 1.3 * SPACE; y++) { const x = Math.round(s.x + dir * k); if (x >= 0 && x < w) d[(TOP - y) * w + x] = d[(BOTTOM + y) * w + x] = 0; }
}

/** Take the brackets out of a strip once they're known. Joined to a bar line they look like part of a beam, and the reader missed the bar line. */
export function wipeBrackets({ w, h, d }, brs) {
  const dark = (y, x) => y >= 0 && y < h && d[y * w + x] > 0.3, clear = (y, x) => { if (y >= 0 && y < h && x >= 0 && x < w) d[y * w + x] = 0; };
  for (const b of brs) {
    for (let x = b.x0 - 4; x <= b.x1 + 4; x++) if (x >= 0 && x < w && !(dark(b.row + 6, x) && Math.abs(x - b.x0) > 4 && b.x1 - x > 4)) for (let y = b.row - 3; y <= b.row + 3; y++) clear(y, x);      // (leaves stems that touch the line)
    for (const x of [b.x0, b.x1]) for (let k = -3; k <= 3; k++) for (let y = b.row; y < TOP - 2; y++) if (!dark(y, x - 5) && !dark(y, x + 5)) clear(y, x + k);
  }
}

/**
 * Which brackets are endings, and which number do they have? Beams can look a lot like brackets (and the numbers in
 * guitar tabs like theirs), so there are two tests.
 *   1. An ending runs from bar line to bar line. A beam runs from note to note.
 *   2. A repeat sign closes it, as it does every ending but the last, or it starts where
 *      such an ending stopped. `open` is the number of that ending, if it was on the line before.
 *   numbers  [{ x, n: [1] }]: numbers printed near brackets, known for PDFs with text
 * Returns { list: [{ x0, x1, row, n }], open } with `open` for the next line.
 */
export function endings(brs, signs, numbers, open, { w, d }) {
  const tall = x => { let t = 0; for (let y = TOP + 1; y < BOTTOM; y++) if (x >= 0 && x < w && d[y * w + x] > 0.4) t++; return t > 0.9 * (BOTTOM - TOP - 1); };
  // (A stem can be as tall as the staff, but then there's more of it above or below.)
  const barLine = (x, reach) => { for (let k = -reach; k <= reach; k++) if (tall(x + k) && !(d[(BOTTOM + 8) * w + x + k] > 0.4)) return true; return signs.some(s => Math.abs(s.x - x) < 2.5 * SPACE); };
  const list = []; let prev = open ? { x: 0, n: open } : null;
  for (const b of brs) {
    if (!(b.x0 < 5.2 * SPACE || barLine(b.x0, 5)) || !(b.x1 > w - 3 * SPACE || barLine(b.x1, 9))) continue;
    const shut = signs.find(s => s.left && s.x > b.x0 + 3 * SPACE && s.x < b.x1 + 2.5 * SPACE), next = prev && b.x0 - prev.x < (prev.x ? 2.5 : 5.2) * SPACE && b.x0 > prev.x - 2.5 * SPACE;
    if (!shut && !next) continue;
    const num = numbers.find(n => n.x > b.x0 - SPACE && n.x < b.x0 + 4 * SPACE)?.n, n = num && (next ? Math.max(...num) > prev.n : num.includes(1)) ? num : next ? [prev.n + 1] : [1];
    list.push({ ...b, n, guess: n !== num }); prev = shut ? { x: shut.x, n: Math.max(...n) } : null;
  }
  return { list, open: prev && prev.x > w - 5 * SPACE ? prev.n : null };
}

/**
 * Put what was found on the bars of one line (as `start`, `end` and `ending: { n, span }`).
 *   bars      from readLine(): { from, to } are columns of 4 pixels
 */
export function applyMarks(bars, signs, list) {
  if (!bars.length) return;
  const nearest = (x, edge) => bars.reduce((m, b) => Math.abs(b[edge] * 4 - x) < Math.abs(m[edge] * 4 - x) ? b : m), REACH = 4 * SPACE;
  for (const s of signs) {
    if (s.left) { const b = nearest(s.x, 'to'); if (Math.abs(b.to * 4 - s.x) < REACH || s.x > b.to * 4) b.end = 'repeatEnd'; }
    // (The first bar of a line starts after the clef, so its left edge says little.)
    if (s.right) { const b = s.x < bars[0].to * 4 - REACH ? bars[0] : nearest(s.x, 'from'); b.start = 'repeatStart'; }
  }
  for (const r of list) {
    const i = r.x0 < bars[0].to * 4 - REACH ? 0 : bars.indexOf(nearest(r.x0, 'from')), b = bars[i];
    if (i && Math.abs(b.from * 4 - r.x0) > REACH) continue;
    let span = 1; while (i + span < bars.length && (bars[i + span].from + bars[i + span].to) * 2 < r.x1) span++;
    b.ending = { n: r.n, span, ...(r.guess && { guess: true }) };
  }
}

/** Wipe pieces of text off the page, so the reader doesn't take their letters for symbols. Ink that reaches outside the box (a stem, a beam) stays. */
export function erase(ink, boxes) {
  const { w, h, d } = ink, seen = new Uint8Array(w * h);
  for (const b of boxes) {
    const m = 0.35 * b.h, X0 = Math.max(0, Math.floor(b.x - m)), X1 = Math.min(w - 1, Math.ceil(b.x + b.w + m)), Y0 = Math.max(0, Math.floor(b.y - m)), Y1 = Math.min(h - 1, Math.ceil(b.y + b.h + m));
    for (let y = Math.max(Y0, Math.round(b.y)); y <= Math.min(Y1, b.y + b.h); y++) for (let x = Math.max(X0, Math.round(b.x)); x <= Math.min(X1, b.x + b.w); x++) {
      if (d[y * w + x] < 0.15 || seen[y * w + x]) continue;
      // Follow this blob of ink (a letter, usually) to all its edges.
      const blob = [y * w + x]; let out = false; seen[blob[0]] = 1;
      for (let k = 0; k < blob.length; k++) {
        const p = blob[k], px = p % w, py = (p - px) / w;
        if (px < X0 || px > X1 || py < Y0 || py > Y1) { out = true; continue; }
        for (const [qx, qy] of [[px - 1, py], [px + 1, py], [px, py - 1], [px, py + 1]]) { const q = qy * w + qx; if (qx >= 0 && qx < w && qy >= 0 && qy < h && !seen[q] && d[q] >= 0.15) { seen[q] = 1; blob.push(q); } }
      }
      // It touches something that isn't a letter: take only what's inside the box, and leave lines that run on past it.
      if (out) {
        const run = (p, step) => { let n = 1; for (const s of [-step, step]) for (let q = p + s, k = 0; k < 2 * b.h && q >= 0 && q < w * h && d[q] >= 0.15; q += s, k++) n++; return n; };
        const inside = blob.filter(p => { const x = p % w, y = (p - x) / w; return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; });
        for (const p of inside.filter(p => run(p, w) < 1.3 * b.h && run(p, 1) < 1.3 * b.h)) d[p] = 0;
      } else for (const p of blob) { const px = p % w, py = (p - px) / w; for (let yy = Math.max(0, py - 1); yy <= Math.min(h - 1, py + 1); yy++) for (let xx = Math.max(0, px - 1); xx <= Math.min(w - 1, px + 1); xx++) if (d[yy * w + xx] < 0.15 || seen[yy * w + xx]) d[yy * w + xx] = 0; }
    }
  }
}
