/* =====================================================================
   chart.js — from what was read on the page to a playable drum part
   ---------------------------------------------------------------------
   The reader knows shapes and places: "an x on top of the staff". Which drum
   that is depends on the book, and nearly every book comes with its own key. So this
   file keeps the two apart:

     legend = { '9:x': 'hihat', '5:black': 'snare', … }
               place on the staff : shape  →  a sound from kit.js

   It starts from the usual meanings, and you can change any of them once
   for the whole chart. The result is the same kind of score the transcriber
   makes (songs/drumscore.js), so it can be drawn, played, edited and saved
   in the same way. Each note remembers the symbol it came from (`h`).

   Places count half-spaces up from the bottom line: 0 = bottom line,
   1 = bottom space, 5 = third space (snare), 9 = just above the top line.
   ===================================================================== */

import { INSTRUMENTS } from '../../core/kit.js';
import { FEELS, fits } from '../songs/drumscore.js';
import { barsOf, setMeter } from '../../core/meters.js';

const r6 = x => Math.round(x * 1e6) / 1e6;

/* Usual meanings: the common modern layout, checked against the keys printed
   in the books we tested. (For the standard, see Norman Weinberg, "Guide to
   Standardized Drumset Notation", Percussive Arts Society.) Books differ
   most on toms and cymbals, which is why every one can be changed. */
const USUAL = {
  black: { '-3': 'kick', '-2': 'kick', '-1': 'kick', 0: 'kick', 1: 'kick', 2: 'tomFloor', 3: 'tomFloor', 4: 'tomFloor', 5: 'snare', 6: 'tomMid', 7: 'tomHigh', 8: 'tomHigh', 9: 'tomHigh' },
  x: { '-3': 'hhfoot', '-2': 'hhfoot', '-1': 'hhfoot', 0: 'hhfoot', 1: 'hhfoot', 2: 'hhfoot', 3: 'sideStick', 4: 'sideStick', 5: 'sideStick', 6: 'sideStick', 7: 'ride', 8: 'ride', 9: 'hihat', 10: 'crash', 11: 'crash', 12: 'china' },
};
export function usual(pos, type) {
  if (type === 'circlex') return 'crash';
  if (type === 'diamond') return pos >= 7 ? 'rideBell' : 'sideStick';
  if (type === 'triangle') return 'cowbell' in INSTRUMENTS ? 'cowbell' : 'rideBell';
  if (type === 'star') return pos >= 7 ? 'ride' : 'sideStick';
  if (type === 'slash') return pos === 5 ? 'rimshot' : USUAL.black[pos] || 'snare';
  const t = USUAL[type === 'open' ? 'black' : type] || USUAL.black;
  return t[pos] || (pos > 8 ? 'tomHigh' : 'kick');
}
export const keyOf = h => `${h.pos}:${h.type === 'open' ? 'black' : h.type}`;    // a hollow head is just a longer note

const PLACES = { '-3': 'two lines below the staff', '-2': 'on the line below the staff', '-1': 'just below the staff', 0: 'on the bottom line', 1: 'in the bottom space', 2: 'on the 2nd line', 3: 'in the 2nd space', 4: 'on the middle line', 5: 'in the 3rd space', 6: 'on the 4th line', 7: 'in the top space', 8: 'on the top line', 9: 'just above the staff', 10: 'on the line above the staff', 11: 'above that line', 12: 'two lines above the staff' };
const SHAPES = { black: 'Round note', x: 'x', circlex: 'Circled x', diamond: 'Diamond', triangle: 'Triangle', slash: 'Slashed note', star: 'Star' };
export const nameOf = key => { const [p, t] = key.split(':'); return `${SHAPES[t] || t} ${PLACES[p] || ''}`; };

/**
 * Everything read → a list of the chart's bars in playing order.
 *   pages: [[line, …], …], each line the list of bars from readLine()
 * A repeat-the-last-bar sign becomes a copy of the bar before it.
 * Each: { page, line, from, to, meter, unsure, check, same, notes }.
 */
export function listBars(pages) {
  const out = [];
  pages.forEach((lines, page) => lines.forEach((bars, line) => {
    for (const b of bars) {
      const last = out[out.length - 1];
      out.push({ page, line, from: b.from, to: b.to, meter: b.meter, same: !!b.same, unsure: !!b.unsure || b.same && !last, check: !!b.check, repeat: b.start || b.end || null, notes: b.same ? last?.notes || [] : b.notes });
    }
  }));
  return out;
}

/** The symbols used in the chart, how often, and where the clearest example of each is. */
export function symbolsUsed(bars) {
  const used = {};
  for (const b of bars) if (!b.same) for (const n of b.notes) for (const h of n.heads) {
    const k = keyOf(h), u = used[k] ||= { key: k, count: 0, best: 0 }; u.count++;
    const clear = h.p * n.p / Math.sqrt(n.heads.length);       // alone is a better picture than in a chord
    if (clear > u.best) { u.best = clear; u.page = b.page; u.line = b.line; u.x = n.x; }
  }
  return Object.values(used).sort((a, b) => parseInt(b.key) - parseInt(a.key) || b.count - a.count);
}

/** Does this chart accent each drum of a chord separately, above and below? */
export const accentsApart = bars => bars.some(b => b.notes.some(n => n.heads.length > 1 && (n.accA || n.marA) && (n.accB || n.marB)));

/** Does it look like unaccented snare notes are meant as ghost notes? (Many of both kinds, and no brackets.) */
export function plainIsGhost(bars) {
  let acc = 0, plain = 0, paren = 0;
  for (const b of bars) for (const n of b.notes) for (const h of n.heads) if (h.pos === 5 && h.type === 'black') { if (h.paren) paren++; else if (accented(n, h, true)) acc++; else plain++; }
  return accentsApart(bars) && paren < 3 && acc > 0.25 * (acc + plain) && plain > 0.3 * (acc + plain);
}

/** Which accents belong to this head? */
function accented(n, h, apart) {
  const up = n.accA || n.marA, low = n.accB || n.marB;
  if (n.heads.length === 1 || !apart) return up || low;
  const ps = n.heads.map(x => x.pos);
  return h.pos === Math.max(...ps) ? up : h.pos === Math.min(...ps) ? low : false;
}

/**
 * The bars → a score.
 *   opts: { legend, ghosts (unaccented snares are ghost notes), bpm }
 */
export function toScore(bars, { legend = {}, ghosts = false, bpm = 90 } = {}) {
  const apart = accentsApart(bars);
  // A printed time signature counts from its bar on, so the chart can change meter.
  let m = { meter: bars[0]?.meter || [4, 4] };
  bars.forEach((b, i) => { m = setMeter(m, i, b.meter); });
  const score = { v: 2, scan: true, bpm, offset: 0, meter: m.meter, ...(m.meters && { meters: m.meters }), feel: {}, notes: [], made: Date.now(), low: apart };
  const at0 = barsOf(score);
  let id = 1, hat = null;                       // hat: an open hi-hat still ringing
  bars.forEach((b, i) => {
    for (const n of b.notes) {
      if (n.t >= at0.len(i) - 1e-6) continue;
      const at = r6(at0.start(i) + n.t), here = [];
      for (const h of n.heads) {
        const key = keyOf(h); let s = legend[key] || usual(h.pos, h.type);
        if (n.open && s === 'hihat') s = 'hihatOpen';
        const acc = accented(n, h, apart), ghost = h.paren || ghosts && s === 'snare' && !acc;
        const o = { id: id++, s, b: at, p: at, t: at * 60 / bpm, v: acc ? 1 : ghost ? 0.3 : 0.75, d: acc ? 'accent' : ghost ? 'ghost' : undefined, h: key };
        if (ghost && !h.paren) o.auto = true;           // a ghost note by rule, not by brackets: setGhosts() can undo it
        if (n.open) o.o = true;                          // printed with an "o": rename() needs to know
        here.push(o);
      }
      // An open hi-hat rings until the "+", or the next time the hi-hat is played.
      const shut = n.closed || here.some(o => ['hihat', 'hihatHalf', 'hihatOpen', 'hhfoot'].includes(o.s));
      if (hat && shut) { if (at - hat.b <= 4) hat.ring = r6(at - hat.b); hat = null; }
      hat = here.find(o => o.s === 'hihatOpen') || hat;
      // Flams, sticking and rolls belong to the hands, so to the drum the hands play: the snare or a tom first.
      const main = here.find(o => o.s === 'snare' || o.s === 'rimshot') || here.find(o => /^tom/.test(o.s)) || here.find(o => o.s !== 'kick' && o.s !== 'hhfoot') || here[0];
      if (n.flam) main.flam = Math.min(2, n.flam);
      if (n.stick && n.stick !== 'none') main.hand = n.stick;
      if (n.trem) main.roll = { k: n.trem, n: n.trem === 3 ? Math.max(2, Math.round(n.len * 8)) : 2 ** n.trem, len: r6(n.len) };
      score.notes.push(...here);
    }
  });
  // Two heads can mean the same drum once you've named them: keep one.
  const seen = new Set(); score.notes = score.notes.filter(n => { const k = n.s + '@' + n.b; if (seen.has(k)) return false; seen.add(k); return true; });
  score.notes.sort((a, b) => a.b - b.b);
  setFeels(score);
  return score;
}

/** How each beat is divided: the simplest way that puts every note exactly on a step. */
function setFeels(score) {
  const beats = new Map(); for (const n of score.notes) { const { k, len } = barsOf(score).cellAt(n.b); if (!beats.has(k)) beats.set(k, { len, list: [] }); beats.get(k).list.push(n); }
  for (const [k, { len, list }] of beats) {
    let best = null;
    for (const f of [4, 3, 6, 8, 5, 7]) { if (!fits(f, len)) continue; const off = list.reduce((m, n) => Math.max(m, Math.abs((n.b - k) * f - Math.round((n.b - k) * f)) / f), 0); if (!best || off < best.off - 1e-4) best = { f, off }; }
    if (best.f !== 4 && FEELS[best.f]) score.feel[k] = best.f;
    for (const n of list) { n.b = r6(k + Math.round((n.b - k) * best.f) / best.f); n.p = n.b; n.t = n.b * 60 / score.bpm; }
  }
}

/** You named a symbol: change every note that came from it (your other edits stay). */
export function rename(score, key, sound) {
  for (const n of score.notes) if (n.h === key) n.s = sound === 'hihat' && n.o ? 'hihatOpen' : sound;
}
/** Turn "unaccented snares are ghost notes" on or off. */
export function setGhosts(score, on) {
  for (const n of score.notes) if (n.s === 'snare' && n.h && n.d !== 'accent') {
    if (on && !n.d) { n.d = 'ghost'; n.v = 0.3; n.auto = true; } else if (!on && n.d === 'ghost' && n.auto) { delete n.d; delete n.auto; n.v = 0.75; }
  }
}
