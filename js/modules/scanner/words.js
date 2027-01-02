/* =====================================================================
   words.js — the words and signs around the music
   ---------------------------------------------------------------------
   "half open hi hat", "cr 1x only", "ds al coda": a chart also talks to you in
   words. The reader model only knows notes, and it even got confused by the words (an "o" in
   "open" looks like the sign for an open hi-hat).

   WHERE THE WORDS COME FROM
   A PDF made by a notation program contains its text as text, with the exact place of
   every word. pdf.js (ours) hands that over, so nothing has to be
   recognized and there are no spelling mistakes. A photo has no such text: there you
   add the instructions yourself, on the same screen.

   This file does three things:
     sortText()    what's a word, and what's a music symbol?
     understand()  one piece of text → what it asks for
     place()       which bar does it belong to?

   WHAT AN INSTRUCTION BECOMES (see rules in chart.js)
     { bar, text, kind: 'sound', of: 'hihat', to: 'hihatHalf' }   from this bar on, the hi-hat part is played on …
     { …, want: 'hi hat stand' }   the same, but it names something the Toolkit has no sound for. `to` is then a stand-in, and
                                  the screen says so and asks you to choose
     { bar, text, kind: 'only', of: 'crash', pass: 1, to: 'hihat' }   in this bar: only the 1st time, otherwise …
     { bar, text, kind: 'note' }                                  shown to you, but it changes nothing
   ===================================================================== */

/* ---------- words or music? ----------
   Notation programs draw notes with fonts too: in this kind of font the letter "œ" looks like a
   note head and "y" like an x. So the text of a PDF is full of "œ œ y". The
   font's name tells them apart. Names are from the programs' own lists:
   Finale (Maestro, Jazz, Broadway Copyist, Engraver …), Sibelius (Opus, Reprise,
   Helsinki, Inkpen2, Norfolk, Pori), MuseScore (Leland, Emmentaler, Gonville, Petaluma …), Dorico and others
   (Bravura). The same names with "Text" at the end are for words. */
const MUSIC = /^(finale ?)?(maestro|jazz|jazzperc|jazzcord|broadway ?copyist|engraver|engraverfont|petrucci|ash|tamburo|rentaro|percussion|sonata|opus|reprise|helsinki|inkpen2?|norfolk|pori|leland|emmentaler|feta|parmesan|gonville|gootville|mscore|musejazz|petaluma|bravura|november2?|sebastian|legacy|ekmelos|kousaku|swing ?da? ?fonts?)( ?(std|special|perc|percussion|pro|wide|rhythms|metronome|numerics?|ornaments|japanese|chords?|figured ?bass|function ?symbols|\d+))*$/i;
const plainName = f => String(f || '').replace(/^[A-Z]{6}\+/, '').replace(/[-,_]/g, ' ').replace(/^GP(?=[A-Z])/, '').replace(/ ?(regular|medium|roman|mt)$/i, '').trim();
export const isMusicFont = name => MUSIC.test(plainName(name));

/* The two signs that matter for the route, as they're coded in those fonts. The
   older ones all copied Adobe's Sonata font, where the segno is "%" and the coda "Þ" (which
   PDFs made on a Mac call "ﬁ" or "fi"). Newer ones use the SMuFL standard: E047 and E048. */
const SEGNO = /^(%|\u{E047}|\u{1D10B})$/u, CODA = /^(\u{DE}|\u{FB01}|fi|\u{E048}|\u{1D10C})$/u;

const clean = t => t.normalize('NFKC').replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
const wordy = t => /[a-z]{2,}/i.test(t) && /[aeiouy]/i.test(t) || /^(hh|cr|ds|dc|bd|sn|rd|ft)$/i.test(t);

/**
 * A page's text pieces → what we can use.
 *   items  [{ t: text, font, x, y, w, h }], top left corner and size, in pixels of the page's picture
 * Returns { words: [{ t, x, y, w, h, n? }], signs: [{ sign: 'segno' | 'coda', x, y, w, h }] }.
 * n: it's only a number, such as the "1." of an ending, a bar number or a page number.
 */
export function sortText(items) {
  const words = [], signs = [];
  for (const it of items) {
    const t = clean(it.t); if (!t) continue;
    const music = isMusicFont(it.font);
    if (music || /[\u{E000}-\u{F8FF}\u{1D100}-\u{1D1FF}]/u.test(t)) { const sign = SEGNO.test(t) ? 'segno' : CODA.test(t) ? 'coda' : null; if (sign) signs.push({ ...it, sign }); continue; }
    if (/^[\d\s.,\-–()x]+$/i.test(t) && /\d/.test(t)) words.push({ ...it, t, n: true });
    else if (wordy(t)) words.push({ ...it, t });
  }
  // Programs often store a line word by word, or even letter by letter. Join what's side by side on one line.
  words.sort((a, b) => Math.abs(a.y + a.h - b.y - b.h) > 0.4 * Math.min(a.h, b.h) ? a.y - b.y : a.x - b.x);
  const out = [];
  for (const w of words) {
    const l = out[out.length - 1];
    if (l && !l.n === !w.n && Math.abs(l.y + l.h - w.y - w.h) < 0.4 * w.h && w.x - l.x - l.w > -0.5 * w.h && w.x - l.x - l.w < 0.6 * w.h) { l.t = clean(`${l.t}${w.x - l.x - l.w > 0.12 * w.h ? ' ' : ''}${w.t}`); l.w = w.x + w.w - l.x; l.h = Math.max(l.h, w.h); }
    else out.push({ ...w });
  }
  return { words: out, signs };
}

/* ---------- what does it ask for? ---------- */

const HAT = /\b(hi[- ]?hats?|hats?|h\.?h\.?)\b/;
/* Things you can be told to play on, most specific first. */
const PLACES = [
  [/\bride on (the )?crash\b/, 'crash'],
  [/\b(bell of (the )?(ride|cymbal)|ride ?bell|ride cymbal bell|(on|to) (the )?bell)\b/, 'rideBell'],
  [/\b(crash|crashed|edge)\b.*\bride\b|\bride\b.*\b(edge|crash(ed|ing)?)\b/, 'rideCrash'],
  [/\bride\b|\brd\b/, 'ride'], [/\bchina\b/, 'china'], [/\bsplash\b/, 'splash'], [/\bcrash(es|ing)?\b|\bcr\b/, 'crash'],
  [/\bcow ?bell\b/, 'cowbell'], [/\bfloor tom\b|\bf\.?t\.?\b/, 'tomFloor'],
  [/\btambourine\b|\btamb\b/, 'tambourine'], [/\bshaker\b/, 'shaker'], [/\bwood ?block\b/, 'woodblockHigh'], [/\bclaves?\b/, 'claves'], [/\btriangle\b/, 'triangle'],
  [/\bhigh tom\b|\brack tom\b/, 'tomHigh'], [/\bmid(dle)? tom\b/, 'tomMid'], [/\bsnare\b/, 'snare'],
];
/* "Play on the hi hat stand": a place the Toolkit has no sound for. There will always be more of those than
   sounds, so instead of a longer list there's a rule: it's the thing named after "play on" that isn't
   a drum or cymbal we know, or any part of one that isn't where you normally hit it. */
const PART = /\b(stand|stands|hoop|shell|rack|pole|leg|hardware|wing ?nut|rod|tube|case|chair|floor(?! tom)|wall|knees?|stool|throne)\b/;
// "Play on the beat", "go to the chorus": not things you hit.
const MOMENT = /\b(beats?|down ?beats?|up ?beats?|cue|chorus|verse|bridge|intro|outro|coda|solo|end|top|ending|break|head|letter|bars?|one|two|three|four|\d+|[a-z])$/;
const PLAY_ON = /\b(?:play(?:ed)?|hit|strike|tap|ride|switch|move|go|stay)\b(?: [a-z']+){0,2}? (?:on|to|over to|onto)(?: the| your| a| an)? (.+)$/;
/* The stand-in, until you choose: something that's at least made of the same stuff. Only a rough guess. */
const LIKE = [[/wood|shell|chair|table|case|floor|hoop|rim/, 'sideStick'], [/stand|metal|steel|rack|pole|hardware|nut|rod|tube|pipe|anvil|brake|bell/, 'rideBell']];
const STICK = /\b(cross[- ]?sticks?|x[- ]?sticks?|side[- ]?sticks?|rim ?clicks?|rim ?knocks?)\b/;
const NTH = { '1': 1, first: 1, one: 1, '2': 2, second: 2, two: 2, '3': 3, third: 3, three: 3, '4': 4, fourth: 4, four: 4 };

/**
 * One line of text → a list of what it asks for (usually one thing, often nothing).
 * Each: { kind: 'sound', of, to } | { kind: 'only', of, pass } | { kind: 'road', … a mark for road.js }
 *       | { kind: 'skip' } for text that isn't an instruction | { kind: 'note' } for words we don't understand.
 */
export function understand(text) {
  const t = clean(text).toLowerCase(), out = [];
  if (/©|\(c\)|copyright|all rights|www\.|https?:|\.com\b|transcri(bed|ption)|arr(anged)?\.? by|written by|(words|music|lyrics|drums) (and|&|by)\b|^page\b|^drum ?(set|kit|s)?$|^percussion$/.test(t)) return [{ kind: 'skip' }];
  // --- the route ---
  const d = /\b(d\. ?s\.?|ds|dal segno)(?![a-z])|\b(d\. ?c\.?|dc|da capo)(?![a-z])/.exec(t);
  if (d) return [{ kind: 'road', jump: d[1] ? 'DS' : 'DC', al: /\bcoda\b/.test(t) ? 'coda' : /\bfine\b/.test(t) ? 'fine' : null }];
  if (/^to (the )?coda\b/.test(t)) return [{ kind: 'road', toCoda: true }];
  if (/^coda\b/.test(t)) return [{ kind: 'road', coda: true }];
  if (/^segno\b/.test(t)) return [{ kind: 'road', segno: true }];
  if (/^(al )?fine\.?$/.test(t)) return [{ kind: 'road', fine: true }];
  const times = /^\(?(?:play|repeat)? ?(\d{1,2}|two|three|four) ?(?:x'?s?|times)\)?\.?$/.exec(t);
  if (times) { const n = NTH[times[1]] || +times[1]; if (n >= 2 && n <= 16) return [{ kind: 'road', times: n }]; }
  // --- "only the first time" ---
  const only = /\b(1st|2nd|3rd|4th|first|second|third|fourth|\d)[ -]?(?:x|times?)?,? only\b|\bonly (?:the |on |on the )*(1st|2nd|3rd|4th|first|second|third|fourth)\b/.exec(t);
  const place = PLACES.find(([re]) => re.test(t));
  if (only) {
    const pass = NTH[(only[1] || only[2]).replace(/(st|nd|rd|th)$/, '')] || parseInt(only[1] || only[2]);
    const of = place?.[1] || (HAT.test(t) ? 'hihat' : null);
    return [of ? { kind: 'only', of, pass } : { kind: 'note' }];
  }
  // --- "play it on …" ---
  if (STICK.test(t)) out.push({ kind: 'sound', of: 'snare', to: 'sideStick' });
  else if (/\b(reg(ular)?|normal|full|on) snare\b|\bsnare on\b/.test(t)) out.push({ kind: 'sound', of: 'snare', to: 'snare' });
  const half = /\b(half|semi|slightly|partially|partly|1\/2)[- ]?(way )?(open|closed)\b|\b(loose|sloshy|slosh|sizzle|washy)\b/.test(t);
  const on = PLAY_ON.exec(t)?.[1]?.replace(/[.,;:!]+$/, ''), odd = PART.test(on || t) || on && !MOMENT.test(on) && !place && !HAT.test(on) && !STICK.test(on);
  if (odd && (on || t.split(' ').length < 5)) return [{ kind: 'sound', of: 'hihat', to: LIKE.find(([re]) => re.test(on || t))?.[1] || 'hihat', want: on || t }];
  if (HAT.test(t) || half) {
    if (half) out.push({ kind: 'sound', of: 'hihat', to: 'hihatHalf' });
    else if (/\bopen\b/.test(t)) out.push({ kind: 'sound', of: 'hihat', to: 'hihatOpen' });
    else if (/\b(closed?|tight|back|to|on)\b/.test(t) || HAT.exec(t)[0] === t) out.push({ kind: 'sound', of: 'hihat', to: 'hihat' });
  } else if (place && !out.length && (/\b(play|on|to|hit|strike|switch)\b/.test(t) || place[0].exec(t)[0] === t)) out.push({ kind: 'sound', of: 'hihat', to: place[1] });
  return out.length ? out : [{ kind: 'note' }];
}

/* ---------- where does it belong? ---------- */

/**
 * Words and signs → the bars they belong to.
 *   found   from sortText()
 *   lines   the page's lines of music: [{ top (the top staff line), space (between two staff lines), x0, x1 (ends), all in
 *           pixels, bars: [{ a, b (left and right edge), at: its printed number, from 0 }] }]
 * Returns { rules, marks }, as described at the top of this file and in road.js.
 *
 * WHICH LINE: an instruction is printed above the music it's about. So it belongs to the next
 * line below it, unless that's far away: then it's a title or a footer.
 */
export function place({ words, signs }, lines) {
  const rules = [], marks = {}, FAR = 13;
  const mark = (i, m) => { marks[i] = { ...marks[i], ...m }; };
  const below = it => {
    const mid = it.y + it.h / 2, cx = it.x + it.w / 2; let best = null;
    for (const [k, l] of lines.entries()) {
      const d = (l.top - mid) / l.space; if (d < -0.5 || d > FAR || cx < l.x0 - 12 * l.space || it.x > l.x1 + 2 * l.space) continue;
      if (!best || d < best.d) best = { d, k, l };
    }
    return best;
  };
  const barAt = (l, x) => l.bars.find(b => x < b.b) || l.bars[l.bars.length - 1];
  // A sign that starts something: the bar line nearest to its left edge.
  const barFrom = (l, x) => l.bars.reduce((m, b) => Math.abs(b.a - x) < Math.abs(m.a - x) ? b : m);
  const tos = [];
  for (const w of words) {
    const on = below(w); if (!on || !on.l.bars.length) continue;
    const { l, k } = on, left = barAt(l, w.x + 0.5 * l.space).at, mid = barAt(l, w.x + w.w / 2).at;
    // Only numbers: "(4)" above a repeat-the-bar sign just counts bars, and the numbers of endings are read in marks.js. "3x" is the one that matters.
    if (w.n) { const { times } = understand(w.t)[0]; if (times) mark(mid, { times }); continue; }
    for (const u of understand(w.t)) {
      if (u.kind === 'skip') continue;
      const { kind, ...what } = u;
      if (kind !== 'road') rules.push({ bar: left, text: w.t, kind, ...what });
      else if (u.toCoda) { tos.push({ k, x: w.x, w: w.w }); mark(mid, { toCoda: true }); }
      else if (u.coda || u.segno) mark(barFrom(l, w.x).at, what);
      else mark(mid, what);                               // D.S., Fine, "3x": said at the end of a bar, and printed across it
    }
  }
  // Signs. A coda sign next to the words "To Coda" is part of those, not the place itself. Without
  // the words: if there are two, the first means "leave here" and the last is where you arrive.
  const codas = [];
  for (const s of signs) {
    const on = below(s); if (!on || !on.l.bars.length) continue;
    if (s.sign === 'segno') mark(barFrom(on.l, s.x).at, { segno: true });
    else if (!tos.some(t => t.k === on.k && Math.abs(s.x + s.w / 2 - t.x - t.w / 2) < t.w / 2 + 3 * s.h)) codas.push({ start: barFrom(on.l, s.x).at, end: barAt(on.l, s.x).at });
  }
  codas.sort((a, b) => a.start - b.start);
  if (codas.length) {
    if (codas.length > 1 && !tos.length) mark(Math.max(0, codas[0].end), { toCoda: true });
    for (const i in marks) delete marks[i].coda;           // the sign beats the word
    mark(codas[codas.length - 1].start, { coda: true });
  }
  rules.sort((a, b) => a.bar - b.bar);
  return { rules, marks };
}
