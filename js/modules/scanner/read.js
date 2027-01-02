/* =====================================================================
   read.js — from the model's answers to bars of music
   ---------------------------------------------------------------------
   The reader model (tools/scanner) looks at one straightened line of music
   and says, for every 4 pixels across, how likely a note, rest, bar line…
   is there, and if so what it looks like. That's a picture described in
   words, not yet music. This file works out the music:

   1. symbols()  picks the spots where something really is.
   2. bars()     cuts the line at its bar lines.
   3. rhythm()   finds when each note is played.

   WHY RHYTHM IS A PUZZLE
   A scan is often unsure: "an 8th, 70%; a 16th, 30%". But music has a rule
   no smudge can break: the notes and rests of a bar add up to exactly one
   bar. So instead of believing each symbol on its own, rhythm() tries the
   likely readings of the whole bar together and keeps the most believable one
   that adds up. If none does, the bar is marked `unsure` so you can check it.
   ===================================================================== */

/* How the model's answers are laid out. Must match tools/scanner/model.py. */
export const LO = -3, NPOS = 16;
export const HEADS = ['none', 'black', 'x', 'circlex', 'diamond', 'triangle', 'slash', 'open', 'star'];
const DURS = ['none', '1', '2', '4', '8', '16', '32'], BARS = ['single', 'double', 'final', 'repeatStart', 'repeatEnd'];
const STICK = ['none', 'R', 'L', 'F', 'B'], TUP = [0, 3, 5, 6, 7];
const NUMS = [0, 2, 3, 4, 5, 6, 7, 9, 12], DENS = [0, 2, 4, 8, 16];
const at = {}; export let WIDTH = 0;
for (const [name, size] of [['spot', 7], ['heads', NPOS * 9], ['paren', NPOS], ['up', 7], ['upDot', 1], ['down', 7], ['downDot', 1],
  ['flags', 7], ['stick', 5], ['trem', 4], ['tup', 5], ['restU', 7], ['restUDot', 1], ['restD', 7], ['restDDot', 1], ['bar', 5], ['num', 9], ['den', 5]]) { at[name] = WIDTH; WIDTH += size; }
const NOTE = 0, REST_U = 1, REST_D = 2, GRACE = 3, BAR = 4, SAME = 5, SIG = 6;

/* Time is counted in whole numbers, so that triplets, quintuplets and
   septuplets all add up exactly: 6720 to a quarter note. */
export const Q = 6720;
const LEN = [0, 4 * Q, 2 * Q, Q, Q / 2, Q / 4, Q / 8], SQUEEZE = { 0: 1, 3: 2 / 3, 5: 4 / 5, 6: 2 / 3, 7: 4 / 7 };

const CLEF = 15;              // columns (5 spaces) at the start of a line where a clef would be
const sig = x => 1 / (1 + Math.exp(-x));
/** Scores → log-likelihoods that add up to 1 ("softmax"). */
function logp(y, o, n) {
  let m = -Infinity, s = 0; for (let i = 0; i < n; i++) m = Math.max(m, y[o + i]);
  for (let i = 0; i < n; i++) s += Math.exp(y[o + i] - m);
  return Array.from({ length: n }, (_, i) => y[o + i] - m - Math.log(s));
}
const top = l => l.indexOf(Math.max(...l));

/**
 * One line of music → its symbols, left to right.
 *   y     the model's output, [columns x WIDTH]
 * Each symbol: { kind, x (column), p (likelihood), … what it is }.
 */
export function symbols(y, cols) {
  const out = [], P = (c, k) => sig(y[c * WIDTH + k]);
  for (let k = 0; k < 7; k++) for (let c = 0; c < cols; c++) {
    const p = P(c, k); if (p < 0.15) continue;
    // Keep only the tip of each hill.
    let tip = true; for (let d = -2; d <= 2; d++) if (d && c + d >= 0 && c + d < cols) { const q = P(c + d, k); if (q > p || (q === p && d < 0)) tip = false; }
    if (tip) out.push({ kind: k, x: c, p });
  }
  for (const s of out) {
    const o = s.x * WIDTH, yes = n => sig(y[o + n]);
    if (s.kind === NOTE) {
      s.heads = []; s.doubt = 0; const doubt = l => { s.doubt = Math.max(s.doubt, 1 - Math.exp(l)); };      // how unsure about its least clear part
      const all = Array.from({ length: NPOS }, (_, i) => logp(y, o + at.heads + i * 9, 9)), some = i => all[i] ? 1 - Math.exp(all[i][0]) : 0;
      all.forEach((l, i) => {
        let h = top(l);
        // A head that's clearly there but could be an x or a star: 24% and 24% each lose to 45% "nothing", though together they win.
        // (Not next to another head: then the question is which of the two places it's in, and that's one head.)
        if (!h && some(i) > 0.5 && some(i - 1) < 0.3 && some(i + 1) < 0.3) { const best = 1 + top(l.slice(1)); if (/^(x|star)$/.test(HEADS[best])) h = best; }
        doubt(l[h]); if (h) s.heads.push({ pos: LO + i, type: HEADS[h], p: Math.exp(l[h]), paren: yes(at.paren + i) > 0.5, l });
      });
      // A note must have a head: if none is likely enough, take the likeliest.
      if (!s.heads.length) {
        let b = null; for (let i = 0; i < NPOS; i++) { const l = logp(y, o + at.heads + i * 9, 9); for (let h = 1; h < 9; h++) if (!b || l[h] > b.l) b = { l: l[h], pos: LO + i, type: HEADS[h] }; }
        s.heads.push({ pos: b.pos, type: b.type, p: Math.exp(b.l), paren: false });
        // "There's a note here, but I see no note head": often a rehearsal letter
        // or a bit of a slur. Believe it only as much as its best head.
        s.p = Math.min(s.p, 2 * Math.exp(b.l));
      }
      s.up = logp(y, o + at.up, 7); s.down = logp(y, o + at.down, 7); s.upDot = yes(at.upDot); s.downDot = yes(at.downDot);
      const f = ['accA', 'accB', 'marA', 'marB', 'open', 'closed', 'tie']; f.forEach((n, i) => { const v = yes(at.flags + i); s[n] = v > 0.5; if (n !== 'tie') s.doubt = Math.max(s.doubt, Math.min(v, 1 - v)); });
      s.stick = STICK[top(logp(y, o + at.stick, 5))]; s.trem = top(logp(y, o + at.trem, 4)); s.tup = logp(y, o + at.tup, 5);
    } else if (s.kind === REST_U || s.kind === REST_D) {
      const u = s.kind === REST_U; s.len = logp(y, o + (u ? at.restU : at.restD), 7); s.dot = yes(u ? at.restUDot : at.restDDot); s.tup = logp(y, o + at.tup, 5);
    } else if (s.kind === BAR) s.bar = BARS[top(logp(y, o + at.bar, 5))];
    else if (s.kind === SIG) { s.num = NUMS[top(logp(y, o + at.num, 9))]; s.den = DENS[top(logp(y, o + at.den, 5))]; }
  }
  // Torn between two shapes? Then go with the one that's used in the same place elsewhere on this line.
  const seen = {}; for (const s of out) for (const h of s.heads || []) { const k = seen[h.pos] ||= {}; k[h.type] = Math.max(k[h.type] || 0, h.p); }
  for (const s of out) for (const h of s.heads || []) if (h.l) {
    if (h.p < 0.6) for (const t in seen[h.pos]) { const p = Math.exp(h.l[HEADS.indexOf(t)]); if (t !== h.type && seen[h.pos][t] > h.p && p > 0.1) { h.type = t; h.p = p; } }
    delete h.l;
  }
  // One rest seen as both an upper and a lower one: if either is doubtful, it's a single rest.
  for (const s of out) if (s.kind === REST_D) { const u = out.find(r => r.kind === REST_U && Math.abs(r.x - s.x) <= 1 && top(r.len) === top(s.len)); if (u && Math.min(u.p, s.p) < 0.7) { const weak = u.p < s.p ? u : s; weak.p = Math.min(weak.p, 0.3); } }
  // A small percussion clef (two thick strokes) looks a lot like a rest. Nothing
  // but a clef belongs that close to the start of a line, so doubt it there.
  for (const s of out) if (s.x < CLEF && (s.kind === REST_U || s.kind === REST_D)) s.p = Math.min(0.45, s.p * 0.3);
  // The same goes for a faint note there. (Not for a clear one: some books print the clef on the first line only.)
  for (const s of out) if (s.x < CLEF && s.kind === NOTE && s.p < SURE) s.p *= 0.3;
  return out.filter(s => s.p >= 0.1).sort((a, b) => a.x - b.x || a.kind - b.kind);
}

/* A symbol counts when it's more likely than not. A fainter one (down to 15%)
   is kept as a "maybe": rhythm() may use it if the bar doesn't add up without. */
const SURE = 0.5, CLEAR = 3;

/**
 * One line's symbols → its bars, rhythm included.
 * Bar lines can be missed or imagined too, so this tries the doubtful ones
 * both ways and keeps the set of bar lines that makes the bars add up best.
 */
export function bars(list, cols, meter) {
  // Every possible cut, with both ends of the line as certain ones.
  const cuts = [{ x: -1, p: 1, edge: true }, ...list.filter(s => s.kind === BAR), { x: cols, p: 1, edge: true }];
  const rest = list.filter(s => s.kind !== BAR && s.kind !== GRACE);
  // A time signature counts from the bar it's printed in, until the next one.
  const sigs = list.filter(isSig), inForce = x => { let m = meter; for (const s of sigs) if (s.x <= x) m = [s.num, s.den]; return m; };
  const best = [{ cost: 0, from: -1, bar: null }];
  for (let j = 1; j < cuts.length; j++) {
    let skip = 0; best[j] = { cost: Infinity };
    for (let i = j - 1; i >= 0; i--) {
      const bar = oneBar(rest.filter(s => s.x > cuts[i].x && s.x <= cuts[j].x), inForce(cuts[i].x));
      const cost = best[i].cost + skip + (bar?.cost || 0) - Math.log(Math.max(0.02, cuts[j].p));
      if (cost < best[j].cost) best[j] = { cost, from: i, bar: bar && { ...bar, from: Math.max(0, cuts[i].x), to: cuts[j].x, end: cuts[j].bar || null, start: cuts[i].bar === 'repeatStart' ? 'repeatStart' : undefined } };
      skip -= Math.log(Math.max(0.0001, 1 - cuts[i].p));             // reading across this bar line: how wrong would that be?
      if (cuts[i].edge || cuts[i].p > 0.98 || j - i > 4) break;
    }
  }
  const out = []; for (let j = cuts.length - 1; j > 0; j = best[j].from) if (best[j].bar) out.unshift(best[j].bar);
  return out;
}

const isSig = s => s.kind === SIG && s.p >= SURE && s.num && s.den;

/** What's between two bar lines, as one bar (or null if there's nothing). */
function oneBar(items, meter) {
  const sig = items.find(isSig), m = sig ? [sig.num, sig.den] : meter;
  const same = items.find(s => s.kind === SAME && s.p >= SURE); items = items.filter(s => s.kind <= REST_D);
  const sure = items.filter(i => i.p >= SURE);
  if (same && !sure.some(i => i.kind === NOTE && i.p > 0.7)) return { same: true, meter: m, cost: 0, items: [] };
  if (!sure.length) return null;
  const r = rhythm(items, m[0] * 4 / m[1] * Q);
  return { same: false, meter: m, cost: r.cost, unsure: r.unsure, r, items };
}

/** The readings of one symbol worth trying: [{ len, cost }], likeliest first. */
function readings(len, dot, tup, keep = 5) {
  const out = [];
  for (let i = 1; i < 7; i++) if (len[i] > -7) for (const d of i === 6 ? [0] : [0, 1]) for (let t = 0; t < 5; t++) {
    // Every note of a triplet says "triplet", so each one only counts for part of it.
    const cost = -len[i] - Math.log(Math.max(1e-4, d ? dot : 1 - dot)) - 0.25 * tup[t];
    if (cost < 9) out.push({ len: LEN[i] * (d ? 1.5 : 1) * SQUEEZE[TUP[t]], cost, name: DURS[i], dots: d, tup: TUP[t], group: Math.min(Q, 2 * LEN[i]) });
  }
  return out.sort((a, b) => a.cost - b.cost).slice(0, keep);
}

/**
 * When does each note of a bar happen?
 *   items   the bar's notes and rests
 *   total   how long the bar should be (in Q units)
 * Tries two ways of reading it and keeps the better one:
 *   two voices: stems up and stems down each fill the bar on their own
 *   one voice:  every symbol follows the one before it, whichever way its stem points
 * Returns { at: [time or null for a symbol left out], cost, length, unsure }.
 *
 * HOW: walk through the bar keeping the 250 best partial readings. Each
 * remembers when its upper and lower voice are next free; the next symbol starts there.
 */
export function rhythm(items, total) {
  const two = solve(items, total, false), one = solve(items, total, true);
  const best = !one || (two && two.cost <= one.cost) ? two : one;
  if (!best) return { at: items.map(() => null), cost: 99, length: 0, unsure: true };
  // Confidence: a bar that adds up with no gaps, nothing dropped or added.
  return { ...best, unsure: best.odd > 0 || best.cost > 8 };
}

function solve(items, total, single) {
  let paths = [{ cost: 0, odd: 0, up: 0, dn: 0, now: -1, useU: false, useD: false, at: [], rd: [] }];
  for (const s of items) {
    // What could this symbol do to each voice?
    const opts = []; const note = s.kind === NOTE;
    /* Leaving out a note that's plainly there costs extra. Without that, three quick triplets with an overlooked "3"
       were made to fit by dropping one of them: cheaper than doubting the missing "3" on all three. */
    const miss = -Math.log(Math.max(1e-3, 1 - s.p)) + (note && s.p > 0.85 ? CLEAR : 0), take = -Math.log(s.p);
    if (!note) {
      const r = readings(s.len, s.dot, s.tup);
      for (const a of r) opts.push(single || s.kind === REST_U ? { u: a, cost: a.cost } : { d: a, cost: a.cost });
      if (!single) for (const a of r.slice(0, 2)) opts.push(s.kind === REST_U ? { d: a, cost: a.cost + 2.5 } : { u: a, cost: a.cost + 2.5 });
    } else {
      const ru = readings(s.up, s.upDot, s.tup), rd = readings(s.down, s.downDot, s.tup), nu = -s.up[0], nd = -s.down[0];
      if (single) { for (const a of ru) opts.push({ u: a, cost: a.cost + Math.min(nd, 3) }); for (const a of rd) opts.push({ u: a, cost: a.cost + Math.min(nu, 3) }); }
      else {
        for (const a of ru) if (nd < 7) opts.push({ u: a, cost: a.cost + nd });
        for (const b of rd) if (nu < 7) opts.push({ d: b, cost: b.cost + nu });
        for (const a of ru.slice(0, 3)) for (const b of rd.slice(0, 3)) opts.push({ u: a, d: b, cost: a.cost + b.cost });
      }
      if (!opts.length) opts.push({ u: { len: Q / 2, name: '8', dots: 0, tup: 0 }, cost: 8 });
    }
    opts.sort((a, b) => a.cost - b.cost); opts.length = Math.min(opts.length, 10);
    const next = [];
    for (const p of paths) {
      // Leave it out (a smudge that looked like a symbol).
      if (miss < 7 + CLEAR) next.push({ ...p, cost: p.cost + miss + (s.p >= SURE ? 1 : 0), odd: p.odd + (s.p >= SURE ? 1 : 0), at: [...p.at, null], rd: [...p.rd, null] });
      for (const o of opts) {
        // It starts where its voice is free. When two voices meet here but don't agree, or a
        // voice left a gap (books often skip its rests), that costs something.
        const when = new Set(); if (o.u) when.add(p.up); if (o.d) when.add(p.dn); if (!single) { when.add(p.up); when.add(p.dn); }
        for (const t of when) {
          if (t <= p.now - 1 || t >= total) continue;
          // Tuplets come in whole groups. So only a tuplet can start between the
          // ordinary 32nds, and its group has to start on a beat (or half a beat for 16ths).
          const off = t % (Q / 8) !== 0, v1 = o.u || o.d; let odd1 = 0;
          if (off && !v1.tup) continue;
          if (!off && v1.tup && t % v1.group) odd1 = 4;
          let cost = p.cost + take + o.cost + odd1, odd = p.odd; if (t === p.now) { if (note) continue; cost += 0.2; }
          for (const [v, free, used] of [[o.u, p.up, p.useU], [o.d, p.dn, p.useD]]) if (v) {
            if (free > t) { cost += 6; odd++; } else if (free < t) { cost += used ? 2.5 : 1.2; if (used) odd += 0.5; }
          }
          const q = { cost, odd, up: o.u ? t + o.u.len : p.up, dn: o.d ? t + o.d.len : p.dn, now: t, useU: p.useU || !!o.u, useD: p.useD || !!o.d, at: [...p.at, t], rd: [...p.rd, { u: o.u, d: o.d }] };
          if (q.up > total || q.dn > total) { q.cost += 6; q.odd++; if (q.up > total * 1.5 || q.dn > total * 1.5) continue; }
          next.push(q);
        }
      }
    }
    // Keep the best, and only one of each "same situation".
    next.sort((a, b) => a.cost - b.cost); const seen = new Set(); paths = [];
    for (const p of next) { const k = p.up + '|' + p.dn + '|' + p.now; if (seen.has(k)) continue; seen.add(k); paths.push(p); if (paths.length >= 250) break; }
  }
  let best = null;
  for (const p of paths) {
    if (p.now < 0) continue;
    let cost = p.cost, odd = p.odd; const ends = [[p.up, p.useU], [p.dn, p.useD]];
    // Each voice that's used should end exactly at the bar line; at least one must.
    const full = ends.some(([e, used]) => used && e === total);
    for (const [e, used] of ends) if (used && e !== total) { cost += full ? 1.5 : 7 + 3 * Math.abs(total - e) / Q; if (!full) odd++; else if (e > total) odd++; }
    if (!best || cost < best.cost) best = { at: p.at, readings: p.rd, cost, odd, length: Math.max(p.useU ? p.up : 0, p.useD ? p.dn : 0) };
  }
  return best;
}

/**
 * A whole line: the model's output → bars with timed notes.
 * Returns [{ from, to, same, meter, start, end, unsure, check, notes: [{ t (in quarter
 * notes), x, heads, … }] }].
 */
export function readLine(y, cols, meter) {
  const list = symbols(y, cols), graces = list.filter(s => s.kind === GRACE && s.p >= 0.4);
  // A time signature it isn't sure about: read the line both ways, and keep the
  // one where the bars add up best. (A 3/4 missed here would spoil every line after it.)
  const maybe = list.find(s => s.kind === SIG && s.p < 0.9 && s.num && s.den), sum = l => l.reduce((a, b) => a + (b.cost || 0), 0);
  let out;
  if (maybe) {
    const p = maybe.p, without = bars(list.filter(s => s !== maybe), cols, meter);
    maybe.p = 1; const given = bars(list, cols, meter); maybe.p = p;
    out = sum(given) - Math.log(p) <= sum(without) - Math.log(1 - p) ? given : without;
  } else out = bars(list, cols, meter);
  for (const b of out) {
    b.notes = []; const { r, items } = b; delete b.r; delete b.items;
    if (b.same) continue;
    b.length = r.length / Q; b.doubt = Math.max(0, ...items.map((s, i) => r.at[i] == null ? (s.p > 0.3 ? s.p : 0) : s.doubt || 0));
    // Adds up, but something was hard to read. On the test chart these limits
    // flagged a quarter of the written-out bars, and 12 of the 14 with a mistake.
    b.check = !b.unsure && (b.cost > 2 || b.doubt > 0.3);
    items.forEach((s, i) => {
      if (s.kind !== NOTE || r.at[i] == null) return;
      const rd = r.readings[i];
      b.notes.push({ t: r.at[i] / Q, x: s.x, len: Math.min(rd.u?.len ?? 1e9, rd.d?.len ?? 1e9) / Q, tup: rd.u?.tup || rd.d?.tup || 0, two: !!(rd.u && rd.d), voice: rd.u ? rd.d ? 'both' : 'up' : 'down', heads: s.heads,
        accA: s.accA, accB: s.accB, marA: s.marA, marB: s.marB, open: s.open, closed: s.closed, tie: s.tie, stick: s.stick, trem: s.trem, flam: 0, p: s.p });
    });
  }
  // Grace notes belong to the note just to their right: one is a flam, two a drag.
  for (const g of graces) {
    let best = null; for (const b of out) for (const n of b.notes) { const d = n.x - g.x; if (d > 1 && d < 14 && (!best || d < best.d)) best = { d, n }; }
    if (best) best.n.flam++;
  }
  return out;
}
