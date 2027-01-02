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

   THE SAME BAR CAN SOUND DIFFERENT
   Two things on the page change what a symbol means from one bar to another: the
   written instructions ("half open hi hat" from here on), and which time through a
   repeat it is ("crash 1st time only"). So everything that decides how the chart is played is
   kept together with the score, as `score.chart`:

     { legend, ghosts,      see above, and plainIsGhost()
       rules,               the instructions, see words.js
       marks,               the repeat signs and jumps, see road.js
       follow, again }      follow the signs? and repeats again after a D.S.?

   It's stored inside the score so that "Undo" takes back a change here too. When it
   changes, remake() builds the score again and keeps the bars you've edited.

   Places count half-spaces up from the bottom line: 0 = bottom line,
   1 = bottom space, 5 = third space (snare), 9 = just above the top line.
   ===================================================================== */

import { INSTRUMENTS } from '../../core/kit.js';
import { FEELS, fits } from '../songs/drumscore.js';
import { barsOf, setMeter, setTempo, tempoOf, gridFor } from '../../core/meters.js';
import { route, asPrinted, spanOf } from './road.js';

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
 * Everything read → a list of the chart's bars in the order printed.
 *   pages: [[line, …], …], each line the list of bars from readLine()
 * A repeat-the-last-bar sign becomes a copy of the bar before it.
 * Each: { page, line, from, to, meter, unsure, check, same, notes }.
 */
export function listBars(pages) {
  const out = [];
  pages.forEach((lines, page) => lines.forEach((bars, line) => {
    for (const b of bars) {
      const last = out[out.length - 1];
      out.push({ page, line, from: b.from, to: b.to, meter: b.meter, same: !!b.same, unsure: !!b.unsure || b.same && !last, check: !!b.check, start: b.start, end: b.end, ending: b.ending, notes: b.same ? last?.notes || [] : b.notes });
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

/** The repeat signs and endings that were seen on the bars, as marks for road.js. `said`: marks that came from the words. */
export function marksOf(bars, said = {}) {
  const marks = {}, put = (i, m) => { marks[i] = { ...marks[i], ...m }; };
  bars.forEach((b, i) => {
    if (b.start === 'repeatStart') put(i, { repeatStart: true });
    if (b.end === 'repeatEnd') put(i, { repeatEnd: true });
    if (b.ending) put(i, { ending: b.ending.n, span: b.ending.span });
  });
  for (const i in said) put(i, said[i]);
  // A repeat can't begin with its own ending, so that bracket is something else (in guitar parts, often "let ring"). Nor can a 2nd ending come from nowhere.
  const drop = i => { delete marks[i].ending; delete marks[i].span; };
  for (const i of Object.keys(marks).map(Number)) if (marks[i].ending) {
    if (marks[i].repeatStart && marks[i].ending.includes(1)) drop(i);
    else if (!marks[i].ending.includes(1) && bars[i].ending?.guess && !Object.keys(marks).some(k => +k < i && marks[k].ending && +k + spanOf(marks, +k) === i)) drop(i);
  }
  // A first ending needs a second one, in the bar after it. Was only the first one seen? If its number was printed, the
  // second must be there. Otherwise it probably wasn't an ending at all.
  for (const i of Object.keys(marks).map(Number)) if (marks[i].ending) {
    const end = i + spanOf(marks, i), m = marks[i].ending; if (!marks[end - 1]?.repeatEnd || marks[end]?.ending || end >= bars.length) continue;
    if (bars[i].ending?.guess) { if (Math.max(...m) === 1) drop(i); } else put(end, { ending: [Math.max(...m) + 1], span: 1 });
  }
  // "3x" can be printed anywhere over a repeat, but it belongs to the sign at its end.
  for (const i of Object.keys(marks).map(Number)) if (marks[i].times && !marks[i].repeatEnd) {
    let e = i; while (e < bars.length && !marks[e]?.repeatEnd) e++;
    if (e < bars.length) put(e, { times: marks[i].times }); delete marks[i].times;
  }
  return marks;
}

/**
 * What the cymbals written on or above the line over the staff mean, where the usual meaning (a crash) can't be right.
 * Two clues, both about how a symbol is USED, because nobody plays a crash in steady 8ths for half a song:
 *
 *  1. Something must keep time. Usually that's an x right above the staff (the hi-hat) or a little lower (the
 *     ride). If hardly any bar has one, the chart puts its hi-hat higher up: then the lowest symbol up there that
 *     runs steadily through bars is the hi-hat, and the next steady one is the ride. (A 2010 chart of a metal
 *     song did this. All its grooves were played on a crash.)
 *  2. Otherwise, if the chart already has a crash up there, a second symbol that runs through whole bars in
 *     steady notes is more likely the ride.
 *
 * It's a guess: "What each symbol means" shows it, and it can be changed there.
 */
export function guessLegend(bars) {
  const STEADY = 4;                                   // this many in one bar is keeping time, not an accent
  const most = {}, all = {}, steady = {}; let usualTime = 0, played = 0;
  for (const b of bars) if (!b.same) {
    const n = {}; let low = 0; played++;
    for (const x of b.notes) for (const h of x.heads) {
      if (h.type === 'x' && h.pos >= 10) { const k = keyOf(h); n[k] = (n[k] || 0) + 1; }
      else if (h.pos >= 7 && h.type !== 'black' && h.type !== 'open' && h.type !== 'circlex') low++;
    }
    for (const k in n) { (all[k] ||= []).push(n[k]); if (n[k] >= STEADY) steady[k] = (steady[k] || 0) + 1; }
    if (low >= STEADY) usualTime++;
  }
  // 1. At least a quarter of the bars run on a symbol up there, and that's many more than run on a usual one.
  const timers = Object.keys(steady).filter(k => steady[k] >= Math.max(3, 0.1 * played)).sort((a, b) => parseInt(a) - parseInt(b));
  const up = timers.reduce((t, k) => t + steady[k], 0);
  if (timers.length && up >= 0.25 * played && usualTime < 0.2 * up) {
    const out = { [timers[0]]: 'hihat' }; if (timers[1]) out[timers[1]] = 'ride';
    return out;
  }
  // 2.
  for (const k in all) most[k] = all[k].sort((a, b) => a - b)[all[k].length >> 1];
  const few = Object.keys(most).some(k => most[k] <= 2), out = {};
  for (const k in most) if (few && most[k] >= 6) out[k] = 'ride';
  return out;
}

/** The order the bars are played in: [{ i: printed bar, pass }]. */
export const playOrder = (bars, c) => c.follow ? route(bars.length, c.marks, { again: c.again }) : asPrinted(bars.length);

/** The instruction that decides how `of` is played in printed bar i. */
export function ruleFor(rules, of, i) {
  let best = null; for (const r of rules || []) if (r.kind === 'sound' && r.of === of && r.bar <= i && (!best || r.bar >= best.bar)) best = r;
  return best;
}
/** What a symbol means in printed bar i, the `pass`-th time through: a sound, or null if it isn't played. */
function soundOf(h, open, i, pass, c) {
  const key = keyOf(h); let s = c.legend[key] || usual(h.pos, h.type);
  const only = (c.rules || []).find(r => r.kind === 'only' && r.bar === i && r.of === s && r.pass !== pass);
  if (only) { if (only.to === 'none') return null; s = only.to || 'hihat'; }
  // An "o" printed on a note beats the general instruction: that one note is open.
  if (open && s === 'hihat') return 'hihatOpen';
  return ruleFor(c.rules, s, i)?.to || s;
}

/**
 * The printed bars → a score, in playing order.
 *   c    { legend, ghosts, rules, marks, follow, again }, see the top of this file
 */
export function toScore(printed, c = {}, bpm = 90) {
  c = { legend: {}, ghosts: false, rules: [], marks: {}, follow: false, again: true, ...c };
  const { ghosts } = c, order = playOrder(printed, c), bars = order.map(o => printed[o.i]);
  const apart = accentsApart(bars);
  // A printed time signature counts from its bar on, so the chart can change meter.
  let m = { meter: bars[0]?.meter || [4, 4] };
  bars.forEach((b, i) => { m = setMeter(m, i, b.meter); });
  const score = { v: 2, scan: true, chart: c, bpm, offset: 0, meter: m.meter, ...(m.meters && { meters: m.meters }), feel: {}, notes: [], made: Date.now(), low: apart };
  const at0 = barsOf(score);
  let id = 1, hat = null;                       // hat: an open hi-hat still ringing
  bars.forEach((b, i) => {
    for (const n of b.notes) {
      if (n.t >= at0.len(i) - 1e-6) continue;
      const at = r6(at0.start(i) + n.t), here = [];
      for (const h of n.heads) {
        const key = keyOf(h), s = soundOf(h, n.open, order[i].i, order[i].pass, c); if (!s) continue;
        const acc = accented(n, h, apart), ghost = h.paren || ghosts && s === 'snare' && !acc;
        const o = { id: id++, s, b: at, p: at, t: at * 60 / bpm, v: acc ? 1 : ghost ? 0.3 : 0.75, d: acc ? 'accent' : ghost ? 'ghost' : undefined, h: key };
        if (ghost && !h.paren) o.auto = true;           // a ghost note by rule, not by brackets: setGhosts() can undo it
        here.push(o);
      }
      if (!here.length) continue;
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

/* =====================================================================
   CHANGING HOW THE CHART IS PLAYED
   ===================================================================== */

// The notes of one bar of a score, with their place counted from the bar line.
function barNotes(score) {
  const at = barsOf(score), out = [];
  for (const n of score.notes) { const b = at.barAt(n.b); (out[b] ||= []).push({ n, at: r6(n.b - at.start(b)) }); }
  return i => out[i] || [];
}
// A bar in one line of text, to see if two bars are the same.
const gist = list => list.map(({ n, at }) => [at, n.s, n.d, n.flam, n.roll?.k, n.hand, n.ring].join(':')).sort().join(' ');

/**
 * Something in score.chart changed (a sound, an instruction, a repeat …): build the score again.
 * Bars you didn't touch are made fresh. Bars you edited keep your edits; in those, only
 * the notes whose sound you left alone follow the change.
 *   printed   the bars as read, from listBars()
 */
export function remake(score, printed, change) {
  const was = score.chart, now = { ...was, ...change };
  const A = toScore(printed, was, score.bpm), B = toScore(printed, now, score.bpm);
  const orderA = playOrder(printed, was), orderB = playOrder(printed, now), mine = barNotes(score), a = barNotes(A), b = barNotes(B);
  const old = barsOf(score), fresh = barsOf(B), edited = orderA.map((_, i) => gist(mine(i)) !== gist(a(i)) || old.len(i) !== barsOf(A).len(i));
  const notes = [], feel = {}, bars = []; let m = { meter: score.meter }, id = 1;
  orderB.forEach(({ i, pass }, k) => {
    // Your version of this bar: the same time through the repeat if there is one, else any.
    const from = [orderA.findIndex((o, j) => edited[j] && o.i === i && o.pass === pass), orderA.findIndex((o, j) => edited[j] && o.i === i)].find(j => j >= 0);
    const meter = from == null ? fresh.meterOf(k) : old.meterOf(from);
    m = k ? setMeter(m, k, meter) : { meter }; bars.push({ from, k, pass });
  });
  const shell = { ...score, meter: m.meter, meters: m.meters }, at = barsOf(shell);
  for (const { from, k } of bars) {
    const start = at.start(k), put = (n, rel) => { const beat = r6(start + rel); notes.push({ ...n, id: id++, b: beat, p: beat, t: beat * 60 / score.bpm }); };
    const src = from == null ? B : score, s0 = from == null ? fresh.start(k) : old.start(from), len = at.len(k);
    for (const f in src.feel) if (+f >= s0 - 1e-6 && +f < s0 + len - 1e-6) feel[r6(start + +f - s0)] = src.feel[f];
    if (from == null) { for (const x of b(k)) put(x.n, x.at); continue; }
    // Edited: what did each of your notes start as, and what would it be now?
    const before = a(from), after = b(k), same = (l, x) => l.find(y => y.n.h === x.n.h && Math.abs(y.at - x.at) < 1e-4);
    for (const x of mine(from)) {
      const p = x.n.h && same(before, x), q = p && p.n.s === x.n.s ? same(after, x) : null;
      if (p && p.n.s === x.n.s && !q) continue;                                      // not played this time
      put(q ? { ...x.n, s: q.n.s, ...(p.n.d === x.n.d && { d: q.n.d, v: q.n.v, auto: q.n.auto }) } : x.n, x.at);
    }
    // Notes that come back (they weren't played in that version, so you can't have deleted them).
    for (const y of after) if (!same(before, y)) put(y.n, y.at);
  }
  notes.sort((x, y) => x.b - y.b);
  const seen = new Set(); score.notes = notes.filter(n => { const k = n.s + '@' + n.b; if (seen.has(k)) return false; seen.add(k); return true; });
  score.feel = feel; score.meter = m.meter; if (m.meters) score.meters = m.meters; else delete score.meters;
  score.chart = now;
  if (score.tempos) {
    // Tempo changes you set stay with their printed bars: each bar keeps the tempo it had the same time through, or else any time.
    const had = { bpm: score.bpm, tempos: score.tempos }; let t = null;
    orderB.forEach(({ i, pass }, k) => {
      const from = [orderA.findIndex(o => o.i === i && o.pass === pass), orderA.findIndex(o => o.i === i)].find(j => j >= 0), bpm = from == null ? null : tempoOf(had, from);
      if (!t) t = { bpm: bpm ?? had.bpm }; else if (bpm && bpm !== tempoOf(t, k)) t = setTempo(t, k, bpm);
    });
    score.bpm = t.bpm; if (t.tempos) score.tempos = t.tempos; else delete score.tempos;
    const grid = gridFor(score); for (const n of score.notes) n.t = grid.secAt(n.b);
  }
}

/**
 * You edited a bar that's played more than once: do the same wherever it comes back, unless it was
 * already different there.
 *   before   the score before the edit. Returns how many other bars were changed.
 */
export function echo(before, score, order) {
  const A = barsOf(before), B = barsOf(score);
  if (order.some((_, i) => A.start(i) !== B.start(i))) return 0;                     // the bar lines moved: that's another kind of edit
  const was = barNotes(before), now = barNotes(score), old = order.map((_, i) => gist(was(i))), cur = order.map((_, i) => gist(now(i)));
  const feels = (sc, i) => { const s = A.start(i), out = {}; for (const k in sc.feel) if (+k >= s - 1e-6 && +k < s + A.len(i) - 1e-6) out[r6(+k - s)] = sc.feel[k]; return out; };
  const flat = f => JSON.stringify(Object.entries(f).sort()), moved = order.map((_, i) => cur[i] !== old[i] || flat(feels(before, i)) !== flat(feels(score, i)));
  let id = score.notes.reduce((m, n) => Math.max(m, n.id), 0), count = 0; const gone = new Set(), add = [], done = new Set();
  order.forEach(({ i }, a) => {
    if (!moved[a] || done.has(i)) return; done.add(i);
    order.forEach((o, b) => {
      if (b === a || o.i !== i || moved[b] || old[b] !== old[a]) return;
      count++;
      for (const x of now(b)) gone.add(x.n);
      for (const x of now(a)) { const beat = r6(B.start(b) + x.at); add.push({ ...x.n, id: ++id, b: beat, p: beat, t: gridFor(score).secAt(beat) }); }
      for (const k in feels(score, b)) delete score.feel[r6(B.start(b) + +k)];
      for (const [k, f] of Object.entries(feels(score, a))) score.feel[r6(B.start(b) + +k)] = f;
    });
  });
  if (count) score.notes = [...score.notes.filter(n => !gone.has(n)), ...add].sort((x, y) => x.b - y.b);
  return count;
}
