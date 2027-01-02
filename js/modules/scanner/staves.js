/* =====================================================================
   staves.js — finds the staves in a photo and straightens them
   ---------------------------------------------------------------------
   A photo of a book is never flat: pages curve near the spine, the phone
   is tilted, and light falls off to one side. The reader (reader.js) is
   much better at its job if every staff arrives in one standard shape.
   So this file turns a page into "strips": one picture per staff, level,
   always the same size (12 pixels between two staff lines), with the
   middle line always at the same height.

   HOW A STAFF IS FOUND
   1. Even out the light. Each pixel is compared with the paper around it,
      so "ink" means "darker than its surroundings", not "dark".
   2. Look for five dark lines at equal distances with light between them.
      For every point we ask: if this were the middle line, are there
      lines 1 and 2 spaces above and below? The answer uses the
      second-weakest of the five, so one line hidden by notes is fine, but a
      paragraph of text (which also has dark rows) doesn't qualify.
      The distance between lines isn't known, so several are tried
      and the one the page agrees on wins.
   3. Follow each staff left and right from its clearest point, letting it
      drift up and down a little: that's how curved pages are handled.
   4. Resample the picture along that path.

   No AI here: a staff is such a regular shape that plain arithmetic finds
   it, and it's easy to see why when it goes wrong.

   All pictures are { w, h, d }: width, height, and one number per pixel.
   ===================================================================== */

export const SPACE = 12;              // pixels between staff lines in a strip
export const UP = 9, DOWN = 7;        // how many spaces a strip shows above/below the middle line
export const STRIP_H = (UP + DOWN) * SPACE;
const MID = UP * SPACE;               // the middle line's row in a strip

/* ---------------- small picture tools ---------------- */

/** Average over a (2rx+1) x (2ry+1) box. Running sums make the box size free. */
export function boxBlur({ w, h, d }, rx, ry) {
  const a = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0; const o = y * w;
    for (let x = -rx; x <= rx; x++) s += d[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      a[o + x] = s / (2 * rx + 1);
      s += d[o + Math.min(w - 1, x + rx + 1)] - d[o + Math.max(0, x - rx)];
    }
  }
  if (!ry) return { w, h, d: a };
  const col = new Float64Array(w);
  for (let y = -ry; y <= ry; y++) { const o = Math.min(h - 1, Math.max(0, y)) * w; for (let x = 0; x < w; x++) col[x] += a[o + x]; }
  for (let y = 0; y < h; y++) {
    const o = y * w, add = Math.min(h - 1, y + ry + 1) * w, sub = Math.max(0, y - ry) * w;
    for (let x = 0; x < w; x++) { out[o + x] = col[x] / (2 * ry + 1); col[x] += a[add + x] - a[sub + x]; }
  }
  return { w, h, d: out };
}

/** Resize by averaging the pixels each new pixel covers (no jagged lines). */
export function resize(im, w2, h2) {
  const { w, h, d } = im;
  // Shrinking a lot: blur first so thin lines don't fall between samples.
  const f = Math.max(w / w2, h / h2);
  const src = f > 1.5 ? boxBlur(im, Math.round((f - 1) / 2), Math.round((f - 1) / 2)).d : d;
  const out = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    const fy = Math.min(h - 1.001, Math.max(0, (y + 0.5) * h / h2 - 0.5)), y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < w2; x++) {
      const fx = Math.min(w - 1.001, Math.max(0, (x + 0.5) * w / w2 - 0.5)), x0 = Math.floor(fx), tx = fx - x0;
      const i = y0 * w + x0;
      out[y * w2 + x] = (src[i] * (1 - tx) + src[i + 1] * tx) * (1 - ty) + (src[i + w] * (1 - tx) + src[i + w + 1] * tx) * ty;
    }
  }
  return { w: w2, h: h2, d: out };
}

/** Gray picture (0 black … 255 white) → ink (0 paper … 1 solid ink), with uneven light removed. */
export function toInk(gray) {
  const r = Math.max(8, Math.round(Math.max(gray.w, gray.h) / 60));
  // The paper's brightness: the average around each pixel, then the average of
  // only the pixels that are at least that bright (so ink doesn't drag it down).
  const m1 = boxBlur(gray, r, r).d, n = gray.d.length;
  const bright = new Float32Array(n), count = new Float32Array(n);
  for (let i = 0; i < n; i++) if (gray.d[i] >= m1[i] * 0.97) { bright[i] = gray.d[i]; count[i] = 1; }
  const b = boxBlur({ ...gray, d: bright }, r, r).d, c = boxBlur({ ...gray, d: count }, r, r).d;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const paper = Math.max(20, c[i] > 0.02 ? b[i] / c[i] : m1[i]);
    out[i] = Math.min(1, Math.max(0, (1 - gray.d[i] / paper - 0.06) / 0.55));
  }
  return { w: gray.w, h: gray.h, d: out };
}

/* ---------------- step 2: five equal lines ---------------- */

/** How staff-like is each point, if lines are `s` pixels apart? (ink already smeared sideways) */
function comb(smear, s) {
  const { w, h, d } = smear, out = new Float32Array(w * h), reach = Math.ceil(2.5 * s) + 1;
  // Read at a fractional row.
  const at = (x, y) => { const y0 = Math.floor(y), t = y - y0, i = y0 * w + x; return d[i] * (1 - t) + d[i + w] * t; };
  for (let y = reach; y < h - reach - 1; y++) for (let x = 0; x < w; x++) {
    // Two smallest of the five lines, kept without sorting (this loop is hot).
    let m1 = 9, m2 = 9;
    for (let k = -2; k <= 2; k++) { const v = at(x, y + k * s); if (v < m1) { m2 = m1; m1 = v; } else if (v < m2) m2 = v; }
    if (m2 < 0.08) continue;
    let gap = 0;
    for (let k = -1.5; k <= 1.5; k++) gap += at(x, y + k * s);
    const v = m2 - 0.5 * gap / 4 - 0.25 * (at(x, y - 3 * s < 0 ? 0 : y - 2.5 * s) + at(x, y + 2.5 * s));
    if (v > 0) out[y * w + x] = v;
  }
  return { w, h, d: out };
}

/** The distances between staff lines, in pixels, that fit the page: best first, each clearly different from the ones before it. */
function findSpacings(ink) {
  // Work on a narrowed copy: only every few columns matter for this question.
  const step = Math.max(4, Math.round(ink.w / 160));
  const W = ink.w, w = Math.floor(W / step);
  // Running totals along each row, made once: then the average of any stretch
  // of a row is one subtraction, however long the stretch.
  const sum = new Float64Array((W + 1) * ink.h);
  for (let y = 0; y < ink.h; y++) for (let x = 0, o = y * (W + 1); x < W; x++) sum[o + x + 1] = sum[o + x] + ink.d[y * W + x];
  const scores = [];
  for (let s = 5; s <= Math.min(60, ink.h / 7); s *= 1.06) {
    const r = Math.round(1.5 * s), d = new Float32Array(w * ink.h);
    for (let y = 0; y < ink.h; y++) {
      const o = y * (W + 1), first = ink.d[y * W], last = ink.d[y * W + W - 1];
      for (let x = 0; x < w; x++) {
        const a = x * step - r, b = x * step + r + 1;                 // past the edges, the edge pixel repeats
        d[y * w + x] = (sum[o + Math.min(W, b)] - sum[o + Math.max(0, a)] + Math.max(0, -a) * first + Math.max(0, b - W) * last) / (2 * r + 1);
      }
    }
    const c = comb({ w, h: ink.h, d }, s);
    // Score: for each column, the peaks; total length of staff found at this spacing.
    let tot = 0;
    for (let x = 0; x < w; x++) for (let y = 1; y < ink.h - 1; y++) {
      const i = y * w + x, v = c.d[i];
      if (v > 0.1 && v >= c.d[i - w] && v > c.d[i + w]) tot += Math.min(0.6, v);
    }
    if (tot > 3) scores.push([s, tot]);
  }
  scores.sort((a, b) => b[1] - a[1]);
  const out = [];
  // (A spacing with far fewer votes than the winner isn't worth the time.)
  for (const [s, votes] of scores) if (votes > 0.25 * scores[0][1] && out.every(o => Math.abs(Math.log(s / o)) > 0.18)) out.push(s);
  return out;
}

/* ---------------- step 3: follow each staff ---------------- */

/**
 * Find the staves on a page. Returns { ink, spacing, tabs, staves: [{ path: [{ x, y, s }], x0, x1 }] },
 * top to bottom, where y is the middle line and s the line spacing at each x, in page pixels.
 *
 * GUITAR TABLATURE looks like a staff too, but has six or more lines, usually
 * further apart. It would win the "which spacing?" vote and hide the real
 * staves. So: anything with a sixth line is set aside (and counted in `tabs`),
 * and if that's what the page mostly held, we look again at the next best spacing.
 * We also do that if the best spacing turns out to have no staves at all.
 */
export function findStaves(gray) {
  const ink = toInk(gray), spacings = findSpacings(ink);
  let tabs = 0;
  for (const [i, s0] of spacings.slice(0, 4).entries()) {
    // More than one second choice is only worth the time if there's tablature: then there's music here for certain.
    if (i > 1 && !tabs) break;
    // And without that proof a second choice has to look clearly like staves, or text and pictures without any music
    // would end up with false ones: at least 30 spaces wide, and clear. (On test pages real staves scored 0.2 or more here.)
    const wide = t => (t.x1 - t.x0) / t.path[0].s > 30;
    const all = locate(ink, s0).filter(t => !i || (tabs ? t.clear > 0.04 : t.clear > 0.15 && wide(t))), staves = all.filter(t => !t.tab);
    tabs = Math.max(tabs, all.length - staves.length);
    // Nothing at all there: the vote was wrong. (Close-set beams on a page of 16ths can outvote thin staff lines.)
    if (staves.length && staves.length >= all.length / 2) return { ink, spacing: s0, tabs, staves };
  }
  return { ink, spacing: spacings[0] || null, tabs, staves: [] };
}

/** All the staves whose lines are about `s0` pixels apart. `tab` marks the ones with a sixth line. */
function locate(ink, s0) {
  // Everything below happens on a copy where lines are about 8 pixels apart.
  const k = 8 / s0, W = Math.round(ink.w * k), H = Math.round(ink.h * k);
  const small = resize(ink, W, H), smear = boxBlur(small, 12, 0);
  // Perspective makes the far side smaller, so a few spacings compete at every point.
  const faint = { w: W, h: H, d: small.d.map(v => Math.min(0.5, v)) };
  const sizes = [0.84, 0.89, 0.945, 1, 1.06, 1.12, 1.19].map(f => 8 * f), combs = sizes.map(s => comb(smear, s));
  const top = new Float32Array(W * H), which = new Uint8Array(W * H);
  combs.forEach((c, j) => { for (let i = 0; i < top.length; i++) if (c.d[i] > top[i]) { top[i] = c.d[i]; which[i] = j; } });

  const STEP = 4, used = new Uint8Array(W * H), staves = [];
  // Seeds: the clearest points first.
  const seeds = [];
  for (let y = 20; y < H - 20; y++) for (let x = 8; x < W; x += 16) {
    const i = y * W + x, v = top[i];
    if (v > 0.16 && v >= top[i - W] && v >= top[i + W]) seeds.push([v, x, y]);
  }
  seeds.sort((a, b) => b[0] - a[0]);
  for (const [, sx, sy] of seeds) {
    if (used[sy * W + sx]) continue;
    const walk = dir => {
      const pts = []; let y = sy, slope = 0, miss = 0, size = sizes[which[sy * W + sx]];
      for (let x = sx; x >= 0 && x < W; x += dir * STEP) {
        // The best point near where the staff should be by now. Far from the
        // expected row costs a little, so the path doesn't jump to a note.
        const want = y + slope * STEP; let bv = 0, by = want, bj = -1;
        for (let yy = Math.ceil(want - 2); yy <= want + 2; yy++) {
          if (yy < 1 || yy >= H - 1) continue;
          for (let j = 0; j < sizes.length; j++) {
            const v = combs[j].d[yy * W + x]; if (!v) continue;
            const c = v - 0.02 * Math.abs(yy - want) - 0.15 * Math.abs(sizes[j] - size) / 8;
            if (c > bv) { bv = c; by = yy; bj = j; }
          }
        }
        if (bj < 0 || bv < 0.07) { if (++miss > 14) break; pts.push({ x, y: want, s: size, v: 0 }); y = want; continue; }
        miss = 0;
        if (used[Math.round(by) * W + x]) break;
        // Sharpen the row below one pixel by looking at its neighbors.
        const c = combs[bj].d, i = by * W + x, den = c[i - W] - 2 * c[i] + c[i + W];
        const fy = by + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (c[i - W] - c[i + W]) / den)) : 0);
        slope += 0.15 * ((fy - y) / STEP - slope);
        slope = Math.max(-0.2, Math.min(0.2, slope));
        y += 0.6 * (fy - y); y = fy * 0.6 + want * 0.4; size += 0.1 * (sizes[bj] - size);
        pts.push({ x, y: fy, s: sizes[bj], v: bv });
      }
      while (pts.length && !pts[pts.length - 1].v) pts.pop();   // drop the run-out at the end
      return pts;
    };
    const right = walk(1), left = walk(-1).slice(1).reverse();
    const pts = [...left, ...right];
    const good = pts.filter(p => p.v > 0);
    const mean = good.reduce((a, p) => a + p.v, 0) / Math.max(1, good.length);
    // Claim the area either way, so the same lines aren't tried again.
    for (const p of pts) for (let yy = Math.max(0, Math.round(p.y - 24)); yy <= Math.min(H - 1, p.y + 24); yy++)
      for (let xx = Math.max(0, p.x - STEP); xx <= Math.min(W - 1, p.x + STEP); xx++) used[yy * W + xx] = 1;
    // A real staff is at least 12 spaces long, clear on average, and mostly unbroken.
    if (pts.length * STEP < 96 || mean < 0.12 || good.length < 0.6 * pts.length) continue;
    for (const part of cutAtGaps(smooth(pts), faint)) staves.push(part);
  }
  let found = staves.map(t => tidy(t.path, faint));
  // Only with at least one good staff on the page: looking further afield on a page of text turns lines of text into staves.
  if (found.some(t => t.clear)) found = found.map((t, i) => tidy(staves[i].path, faint, [-2, 2], t.best));
  const real = keepReal(found.filter(t => t.clear));
  findFaint(real, faint, H);
  const out = real.map(({ path, clear }) => {
    const p = path.map(q => ({ x: q.x / k, y: (q.y + 0.5) / k - 0.5, s: q.s / k }));
    return { path: p, clear, tab: sixthLine(faint, path), x0: p[0].x, x1: p[p.length - 1].x, y: p.reduce((t, q) => t + q.y, 0) / p.length };
  });
  return readingOrder(out, s0);
}

/* "Evidence" that a path runs along a staff: lines dark, gaps between them
   light, added up over many columns. One column says little on a faint or
   grainy scan, but a hundred columns agreeing can't be chance. Very dark
   things (notes, beams) are capped so they can't outvote the thin lines. */
function evidence(faint, x, y, s) {
  const { w, h, d } = faint; x = Math.round(x);
  if (x < 0 || x >= w || y < 2.6 * s || y > h - 2.6 * s - 2) return 0;
  const at = r => { const y0 = Math.floor(r), t = r - y0, i = y0 * w + x; return d[i] * (1 - t) + d[i + w] * t; };
  let v = 0;
  for (let i = -2; i <= 2; i++) v += at(y + i * s) / 5;
  for (let i = -1.5; i <= 1.5; i++) v -= at(y + i * s) / 4;
  return v;
}

/** Two staves side by side get walked as one. Cut where the lines stop for more than a space. */
function cutAtGaps(pts, faint) {
  const ev = pts.map(p => evidence(faint, p.x, p.y, p.s)), R = 3;
  const avg = ev.map((_, i) => { let t = 0, n = 0; for (let j = Math.max(0, i - R); j <= Math.min(ev.length - 1, i + R); j++) { t += ev[j]; n++; } return t / n; });
  const typical = [...avg].sort((a, b) => a - b)[Math.floor(avg.length * 0.6)];
  const parts = []; let cur = [];
  const close = () => {
    while (cur.length && avg[cur[0]] < 0.25 * typical) cur.shift();
    while (cur.length && avg[cur[cur.length - 1]] < 0.25 * typical) cur.pop();
    if (cur.length > 24) parts.push({ path: cur.map(i => pts[i]), clear: cur.reduce((t, i) => t + ev[i], 0) / cur.length });
    cur = [];
  };
  let low = 0;
  for (let i = 0; i < pts.length; i++) {
    low = avg[i] < 0.12 * typical ? low + 1 : 0;
    cur.push(i);
    if (low >= 3) close();
  }
  close();
  return parts;
}

/** Big titles and the gaps between real staves can look a bit like a staff. They're fainter, shorter, or overlap a clearer one. */
function keepReal(staves) {
  const len = t => t.path[t.path.length - 1].x - t.path[0].x;
  const score = t => t.clear * Math.sqrt(Math.min(200, len(t)));
  const best = Math.max(0, ...staves.map(score)), out = [];
  for (const st of [...staves].sort((a, b) => score(b) - score(a))) {
    if (score(st) < 0.3 * best) continue;
    if (!overlaps(out, st.path)) out.push(st);
  }
  return out;
}
/** Does this path run too close to a staff we already have? (Ledger lines under one make a short false staff 5 spaces away; real ones are never that close.) */
function overlaps(staves, path) {
  return staves.some(o => {
    let hit = 0;
    for (const p of path) { const q = o.path.find(q => Math.abs(q.x - p.x) <= 2); if (q && Math.abs(q.y - p.y) < 5.5 * q.s) hit++; }
    return hit > 3;
  });
}

/**
 * Second look, for staves too faint to follow on their own. Staves on a page
 * are nearly parallel, so slide the shape of each staff we did find up and
 * down the page (tilting it slightly) and see where the evidence peaks.
 */
function findFaint(staves, faint, H) {
  const clears = staves.map(t => t.clear).sort((a, b) => a - b), typical = clears[clears.length >> 1];
  const tries = [];
  for (const st of staves) {
    const path = st.path.filter((_, i) => i % 4 === 0), mid = path[path.length >> 1].x, half = Math.max(1, (path[path.length - 1].x - path[0].x) / 2);
    if (half < 60) continue;
    for (const sign of [-1, 1]) for (let dy = 48; dy < 260; dy++) for (const tilt of [-6, -4, -2, 0, 2, 4, 6]) {
      let v = 0; for (const p of path) v += evidence(faint, p.x, p.y + sign * dy + tilt * (p.x - mid) / half, p.s);
      v /= path.length;
      if (v > 0.25 * typical) tries.push({ v, make: () => st.path.map(p => ({ ...p, y: p.y + sign * dy + tilt * (p.x - mid) / half })) });
    }
  }
  tries.sort((a, b) => b.v - a.v);
  for (const t of tries) {
    const moved = t.make();
    if (moved.some(p => p.y < 16 || p.y > H - 16) || overlaps(staves, moved)) continue;
    const t2 = tidy(moved, faint, [0, -1, 1, -2, 2]);
    if (t2.clear > 0.25 * typical) staves.push(t2);
  }
}
/**
 * Make a rough path exact, and measure how staff-like it is.
 * Notes can hide a line, so a walk sometimes locks on one or two spaces too high or
 * too low (on two heavy beams and three real lines, say). Trying the neighbors and
 * keeping the one where the WEAKEST line is strongest puts that right.
 *   shifts  which positions to try, in spaces
 *   best    the best from an earlier call, to compare with
 */
function tidy(path, faint, shifts = [0, -1, 1], best = null) {
  const five = p => [-2, -1, 0, 1, 2].map(k => lineEvidence(faint, p, k)), sum = l => l.reduce((a, b) => a + b);
  for (const k of shifts) {
    const p = settle(path.map(q => ({ ...q, y: q.y + k * q.s })), faint), l = five(p), w = Math.min(...l);
    // Two spaces off is rare, and ledger lines can fake it. So then the five together must be clearer too.
    if (!best || w > best.w + 0.01 && (Math.abs(k) < 2 || sum(l) > best.sum)) best = { p, w, sum: sum(l) };
  }
  const full = extend(best.p, faint);
  return { path: full, clear: fiveLines(faint, full), best };
}

/** Carry a path on past its ends for as long as the lines do. */
function extend(path, faint) {
  const typical = path.reduce((t, p) => t + evidence(faint, p.x, p.y, p.s), 0) / path.length, STEP = 4, LOOK = 6;
  for (const dir of [-1, 1]) {
    for (;;) {
      const end = dir > 0 ? path[path.length - 1] : path[0], back = dir > 0 ? path[Math.max(0, path.length - 16)] : path[Math.min(path.length - 1, 15)];
      const slope = (end.y - back.y) / (end.x - back.x || 1), next = [];
      for (let i = 1; i <= LOOK; i++) { const x = end.x + dir * i * STEP; if (x >= 0 && x < faint.w) next.push({ x, y: end.y + slope * (x - end.x), s: end.s, v: 1 }); }
      if (next.length < LOOK) break;
      let bo = 0, bv = -1;
      for (let o = -1.5; o <= 1.5; o += 0.5) { const v = next.reduce((t, p) => t + evidence(faint, p.x, p.y + o * (Math.abs(p.x - end.x) / (LOOK * STEP)), p.s), 0) / LOOK; if (v > bv) { bv = v; bo = o; } }
      if (bv < 0.4 * typical) break;
      const add = next.slice(0, LOOK / 2).map(p => ({ ...p, y: p.y + bo * (Math.abs(p.x - end.x) / (LOOK * STEP)) }));
      path = dir > 0 ? [...path, ...add] : [...add.reverse(), ...path];
    }
  }
  return path;
}

/* Every one of the five lines has to be there. Rows of text or beams
   line up with two or three of them, never all five. */
/** The five lines' average strength along a path, or 0 if any of them is missing. */
function fiveLines(faint, path) {
  const lines = [-2, -1, 0, 1, 2].map(k => lineEvidence(faint, path, k)), mean = lines.reduce((a, b) => a + b) / 5;
  return Math.min(...lines) > 0.2 * mean ? Math.max(0, mean) : 0;
}
/**
 * Is there another full line right above or below the five? Then it's tablature.
 * Beams, and rows of ledger lines, can be there too, and are darker than a thin
 * line. But they have gaps, so what counts is how much of the way it's there.
 */
function sixthLine(faint, path) {
  const usual = [-2, -1, 0, 1, 2].map(k => lineEvidence(faint, path, k)).sort((a, b) => a - b)[2];
  const there = k => path.filter(p => lineEvidence(faint, [p], k) > 0.3 * usual).length / path.length;
  return there(-3) > 0.8 || there(3) > 0.8;
}
/** How much darker one staff line is than the gaps beside it, averaged along the path. */
function lineEvidence({ w, h, d }, path, k) {
  let v = 0;
  for (const p of path) {
    const at = r => { const y = Math.max(0, Math.min(h - 2, r)), y0 = Math.floor(y), t = y - y0, i = y0 * w + Math.round(p.x); return d[i] * (1 - t) + d[i + w] * t; };
    const y = p.y + k * p.s; v += at(y) - (at(y - p.s / 2) + at(y + p.s / 2)) / 2;
  }
  return v / path.length;
}

/** Let a borrowed shape move onto the real lines: nudge each stretch to where its own evidence peaks. */
function settle(path, faint) {
  let cur = path;
  for (const R of [30, 14, 7]) {
    const off = cur.map((_, i) => {
      let bv = -1, bo = 0;
      for (let o = -3; o <= 3; o += 0.5) {
        let v = 0; for (let j = Math.max(0, i - R); j <= Math.min(cur.length - 1, i + R); j += 2) v += evidence(faint, cur[j].x, cur[j].y + o, cur[j].s);
        v *= 1 - 0.02 * Math.abs(o);
        if (v > bv) { bv = v; bo = o; }
      }
      return bo;
    });
    cur = smooth(cur.map((p, i) => ({ ...p, y: p.y + off[i], v: 1 })));
  }
  return cur;
}

/** Iron out jitter: each point becomes the local straight-line fit of its neighbors. */
function smooth(pts) {
  const R = 9;
  const fit = (i, key) => {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let j = Math.max(0, i - R); j <= Math.min(pts.length - 1, i + R); j++) {
      if (!pts[j].v) continue;
      const x = j - i, y = pts[j][key]; n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    if (n < 3) return pts[i][key];
    const den = n * sxx - sx * sx; return Math.abs(den) < 1e-9 ? sy / n : (sy * sxx - sx * sxy) / den;
  };
  const avgS = i => { let n = 0, s = 0; for (let j = Math.max(0, i - 25); j <= Math.min(pts.length - 1, i + 25); j++) if (pts[j].v) { n++; s += pts[j].s; } return n ? s / n : pts[i].s; };
  return pts.map((p, i) => ({ x: p.x, y: fit(i, 'y'), s: avgS(i), v: 1 }));
}

/** Top to bottom; staves side by side on the same height go left to right. */
function readingOrder(staves, s) {
  const rows = [];
  for (const st of [...staves].sort((a, b) => a.y - b.y)) {
    const row = rows.find(r => Math.abs(r[0].y - st.y) < 3 * s && r.every(o => st.x0 > o.x1 - 2 * s || st.x1 < o.x0 + 2 * s));
    if (row) row.push(st); else rows.push([st]);
  }
  return rows.flatMap(r => r.sort((a, b) => a.x0 - b.x0));
}

/* ---------------- step 4: straighten ---------------- */

/**
 * Cut one staff out of the page's ink picture as a level strip,
 * { w, h: STRIP_H, d }, plus toPage(x, y): where a strip point was on the page.
 */
export function straighten(ink, staff) {
  const { path } = staff, { w, h, d } = ink;
  // Start a little before the staff and end a little after it.
  const avg = path.reduce((a, p) => a + p.s, 0) / path.length;
  const cols = [];                    // page x, y, spacing and tilt for each strip column
  const at = x => {                   // the path at any page x (straight on past the ends)
    let lo = 0, hi = path.length - 1;
    if (hi === 0) return { y: path[0].y, s: path[0].s, t: 0 };
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (path[m].x <= x) lo = m; else hi = m; }
    // Tilt from points further apart, so it doesn't wobble.
    const a = path[Math.max(0, lo - 6)], b = path[Math.min(path.length - 1, hi + 6)], t = (b.y - a.y) / (b.x - a.x);
    const p = path[lo], q = path[hi], f = (x - p.x) / (q.x - p.x);
    if (f < 0) return { y: p.y + t * (x - p.x), s: p.s, t };
    if (f > 1) return { y: q.y + t * (x - q.x), s: q.s, t };
    return { y: p.y + f * (q.y - p.y), s: p.s + f * (q.s - p.s), t };
  };
  for (let x = staff.x0 - 1.5 * avg; x <= staff.x1 + 1.5 * avg;) { const p = at(x); cols.push({ x, ...p }); x += p.s / SPACE; }
  const W = cols.length, out = new Float32Array(W * STRIP_H);
  const shrink = avg / SPACE;         // page pixels per strip pixel
  // When shrinking, blur first so thin lines survive; when enlarging, don't.
  const r = Math.round((shrink - 1) / 2), src = r > 0 ? blurOnce(ink, r) : d;
  const spot = (cx, row) => {
    // Tilted staff: "up" leans too, so stems stay upright in the strip.
    const c = cols[Math.max(0, Math.min(W - 1, Math.round(cx)))], dy = (row - MID) * c.s / SPACE;
    return [c.x - dy * c.t, c.y + dy];
  };
  for (let cx = 0; cx < W; cx++) for (let row = 0; row < STRIP_H; row++) {
    const [px, py] = spot(cx, row);
    if (px < 0 || py < 0 || px >= w - 1 || py >= h - 1) continue;
    const x0 = Math.floor(px), y0 = Math.floor(py), tx = px - x0, ty = py - y0, i = y0 * w + x0;
    out[row * W + cx] = (src[i] * (1 - tx) + src[i + 1] * tx) * (1 - ty) + (src[i + w] * (1 - tx) + src[i + w + 1] * tx) * ty;
  }
  return { w: W, h: STRIP_H, d: out, toPage: spot };
}
// The same blurred page serves every staff on it.
const blurred = new WeakMap();
function blurOnce(ink, r) {
  let m = blurred.get(ink); if (!m) blurred.set(ink, m = {});
  return (m[r] ||= boxBlur(ink, r, r).d);
}
