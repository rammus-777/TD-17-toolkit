/* =====================================================================
   finder/catalog.js — everything the Toolkit can look for
   ---------------------------------------------------------------------
   The list isn't typed in here. It's built from what the practice screens
   already contain, so a technique you add yourself is looked for too:

     Techniques   blast beats and double bass have their own rules in
                  detect.js. Your own techniques are compared as grids.
     Rudiments    the 40 PAS rudiments and the 52 hybrids, as strokes.
     Rhythm Lab   its preset polyrhythms, and any you've practiced.

   Every item has a key, the same one the practice log uses
   ('technique:blast-beats:bomb'), which is how a find in a song, a practice
   screen and your logged sessions are linked.
   ===================================================================== */

import { store } from '../../core/storage.js';
import { parse, expand } from '../../core/notation.js';
import { parseKit, LANE_ORDER } from '../../core/kit.js';
import { bestClean } from '../../core/practice.js';
import { TECHNIQUES } from '../techniques/data.js';
import { RUDIMENTS, fullPattern } from '../rudiments/data.js';
import { HYBRIDS } from '../rudiments/hybrids.js';

export const POLYS = [[3, 2], [2, 3], [4, 3], [3, 4], [5, 4], [5, 3], [7, 4], [5, 2]];

/* A rudiment as the finder needs it: one entry per stroke, with the grace
   notes folded into the stroke they belong to. `shape` is what makes it
   recognizable: grace notes, an uneven rhythm, or accents. No shape = a
   plain even stream, which could be any roll. */
function strokesOf(r) {
  const p = parse(fullPattern(r)), all = expand(p.notes);
  const strokes = all.filter(s => !s.grace).map(s => ({
    beat: s.beat, hand: s.hand, acc: p.notes[s.note].accent && s.beat === p.notes[s.note].beat,
    g: s.beat === p.notes[s.note].beat ? { f: 1, d: 2 }[p.notes[s.note].grace] || 0 : 0
  }));
  // Buzzes, backsticks, sweeps and reversed flams can't be read from a drum part.
  if (p.notes.some(n => n.buzz || n.backstick || n.sweep || n.grace === 'm')) return null;
  const gaps = strokes.map((s, i) => Math.round(((strokes[i + 1]?.beat ?? p.length) - s.beat) * 48));
  const grace = strokes.some(s => s.g), uneven = gaps.some(g => g !== gaps[0]), acc = strokes.filter(s => s.acc).length;
  const shape = grace ? 'grace' : uneven ? 'rhythm' : acc && acc < strokes.length ? 'accent' : null;
  return { key: 'rudiment:' + r.id, name: r.name, length: p.length, strokes, shape };
}
// Single flams, drags and counted rolls are found in simpler ways (see detect.js).
const ELSEWHERE = /^(flam|drag|(single|five|seven|nine|eleven|thirteen|fifteen|seventeen)-stroke-roll|multiple-bounce-roll|double-stroke-open-roll|single-stroke-four|single-stroke-seven|h-ghost-flams)$/;
let RUDS = null;
const rudimentShapes = () => RUDS ||= [...RUDIMENTS, ...HYBRIDS].filter(r => !ELSEWHERE.test(r.id)).map(strokesOf).filter(Boolean);

/** What to look for, including your own techniques as they are now. */
export function practice() {
  const grooves = [];
  for (const t of store.data.custom.techniques) for (const v of t.variants) {
    const p = parseKit(v), lanes = {};
    for (const k of LANE_ORDER) { const b = p.strokes.filter(s => s.lane === k).map(s => s.beat); if (b.length) lanes[k] = b; }
    grooves.push({ key: `technique:${t.id}:${v.id}`, name: v.name && t.variants.length > 1 ? `${t.name}: ${v.name}` : t.name, length: p.length, lanes });
  }
  const mine = store.data.sessions.map(s => /^poly:(\d+):(\d+)$/.exec(s.item)).filter(Boolean).map(m => [+m[1], +m[2]]);
  const polys = [...new Map([...POLYS, ...mine].map(([a, b]) => [`poly:${a}:${b}`, { a, b, key: `poly:${a}:${b}` }])).values()];
  return { rudiments: rudimentShapes(), grooves, polys };
}

/** A short code that changes when your own techniques do, so old results are worked out again. */
export function fingerprint() {
  const s = JSON.stringify([store.data.custom.techniques.map(t => t.variants.map(v => [v.id, v.grid, v.meter, v.lanes])), practice().polys.length]);
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h.toString(36);
}

/** A practice item by its key: { name, href, tempo } or null if it's gone (a deleted technique). */
export function itemOf(key) {
  const [type, a, b] = key.split(':');
  if (type === 'technique') {
    const t = [...TECHNIQUES, ...store.data.custom.techniques].find(x => x.id === a), v = t?.variants.find(x => x.id === b);
    return v ? { name: t.variants.length > 1 || TECHNIQUES.includes(t) ? v.name : t.name, group: t.name, href: `#techniques/${a}/${b}` } : null;
  }
  if (type === 'rudiment') { const r = [...RUDIMENTS, ...HYBRIDS].find(x => x.id === a); return r ? { name: r.name, group: 'Rudiments', href: `#rudiments/${a}` } : null; }
  if (type === 'poly') return { name: `${a} against ${b}`, group: 'Rhythm Lab', href: `#rhythm/${a}/${b}` };
  return null;
}

/** Are you practicing it (any logged session), and how fast have you played it cleanly? */
export function progress(key) { const b = bestClean(key); return { practicing: b.count > 0, clean: b.clean ? +b.clean.shown || 0 : 0 }; }
