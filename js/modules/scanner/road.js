/* =====================================================================
   road.js — in which order the bars are played
   ---------------------------------------------------------------------
   Sheet music saves paper: a part that comes back is printed once, with signs that
   send you back to it. A page of 71 bars can be a song of 128. Musicians
   call the route through those signs the "road map". This file knows the
   signs and works out the route.

   THE SIGNS, each stored with the printed bar it belongs to (counted from 0):
     repeatStart   ‖:   a repeat starts at this bar
     repeatEnd     :‖   go back at the end of this bar.
                        `times`: how often it's played in all (usually 2)
     ending        1st/2nd ending: [1], [2], or [1, 2] for a shared one.
                        `span`: how many bars are under its bracket
     segno         𝄋    where "D.S." jumps back to
     coda          𝄌    where the ending of the piece starts
     toCoda        "To Coda": leave from the end of this bar, after the jump back
     fine          "Fine": stop at the end of this bar, after the jump back
     jump          'DS' (back to the segno) or 'DC' (back to the top), at the end of this bar
     al            'coda' or 'fine': where to go after the jump back

   WHY THE MARKS ARE STORED, AND NOT THE ROUTE
   You can correct a sign the scanner missed, and the route follows. Writing the
   route out by hand would mean redoing it after each correction.

   TWO THINGS CHARTS LEAVE OPEN
   1. After a D.S. or D.C., are repeats taken again? Common
      practice is said to be "no" (https://musescore.org/en/node/331858), but on the one
      chart we could check against its recording the band did. So it's a switch
      (`again`), and align.js can set it by comparing the chart with a song.
   2. "D.S. al Coda" without a "To Coda" sign anywhere. Then the only place left
      to leave from is the D.S. itself: play up to it again, and go on to the coda.
   ===================================================================== */

const MOST = 3000;          // bars: a safety net, so signs that contradict each other can't loop forever

/** How often a repeat is played in all: what's written at its end, or as many times as it has endings, or twice. */
function timesOf(marks, end) {
  if (marks[end]?.times) return marks[end].times;
  let most = 0;
  for (let i = end; i >= 0; i--) { if (marks[i]?.ending) { most = Math.max(...marks[i].ending); break; } if (marks[i]?.repeatStart) break; }
  // The endings after this one belong to the same repeat.
  for (let i = end + 1; most && marks[i]?.ending; i += spanOf(marks, i)) { const m = Math.max(...marks[i].ending); if (m <= most) break; most = m; }
  return Math.max(2, most);          // (a lone "1st ending" still means: go back once)
}
/** How many bars an ending covers: up to its repeat sign, or as long as its bracket. */
export function spanOf(marks, i) {
  const s = Math.max(1, marks[i]?.span || 1);
  for (let k = i; k < i + Math.max(s, 8); k++) { if (k > i && (marks[k]?.ending || marks[k]?.repeatStart)) break; if (marks[k]?.repeatEnd) return k - i + 1; }
  return s;
}
/** The end of the repeat that bar i is in, or -1. */
function repeatAround(marks, count, i) {
  for (let k = i; k < count; k++) { if (k > i && marks[k]?.repeatStart) return -1; if (marks[k]?.repeatEnd) return k; }
  return -1;
}

/**
 * The route: [{ i: printed bar, pass: 1, 2 … (which time through its repeat) }].
 *   count  how many bars are printed
 *   marks  { [bar]: { repeatStart, repeatEnd, … } }, see above
 *   again  take repeats again after a D.S. or D.C.
 */
export function route(count, marks, { again = true } = {}) {
  const out = [], at = i => marks[i] || {};
  const find = k => { for (let i = 0; i < count; i++) if (at(i)[k]) return i; return -1; };
  const segno = Math.max(0, find('segno')), coda = find('coda');
  let i = 0, start = 0, pass = 1, back = null, left = false;      // back: the jump we've taken. left: we're in the coda
  while (i < count && out.length < MOST) {
    const m = at(i);
    if (m.repeatStart && i !== start) { start = i; pass = 1; }
    const once = back && !left && !again;                          // on the way back, without repeats
    if (m.ending) {
      // Not this time's ending: step over it. Without repeats, only the last one is played.
      const span = spanOf(marks, i), end = repeatAround(marks, count, i), last = end < 0 ? true : timesOf(marks, end) <= Math.max(...m.ending);
      if (once ? !last : !m.ending.includes(pass) && end >= 0) { i += span; continue; }
      if (!once && !m.ending.includes(pass) && !last) { i += span; continue; }
    }
    out.push({ i, pass });
    const more = m.repeatEnd && !once && pass < timesOf(marks, i);
    if (back && !left) {
      // Leave for the coda, or stop at Fine, but not in the middle of a repeat that still has a turn to go.
      const e = repeatAround(marks, count, i), busy = e >= 0 && !once && pass < timesOf(marks, e);
      if (back === 'fine' && m.fine && !busy) break;
      if (back === 'coda' && m.toCoda && !busy && coda >= 0) { i = start = coda; pass = 1; left = true; continue; }
    }
    if (more) { pass++; i = start; continue; }
    if (m.repeatEnd) { start = i + 1; pass = 1; }
    if (m.jump) {
      if (!back) { back = m.al || 'end'; i = start = m.jump === 'DC' ? 0 : segno; pass = 1; continue; }
      if (back === 'coda' && !left && coda >= 0) { i = start = coda; pass = 1; left = true; continue; }
    }
    i++;
  }
  return out;
}

/** The same bars, in the order printed, each once. */
export const asPrinted = count => Array.from({ length: count }, (_, i) => ({ i, pass: 1 }));

/** Does this chart send you anywhere at all? */
export const hasSigns = marks => Object.values(marks).some(m => m.repeatEnd || m.jump);
/** Does it jump back to a part with repeats in it? Only then does `again` matter. */
export function againMatters(count, marks) {
  return Object.values(marks).some(m => m.jump) && route(count, marks, { again: true }).length !== route(count, marks, { again: false }).length;
}

/** A route in words: "1–4, 1–3, 5–9, …", with `one` the number of the first printed bar. */
export function routeText(list, one = 1) {
  const runs = [];
  for (const { i } of list) { const r = runs[runs.length - 1]; if (r && i === r[1] + 1) r[1] = i; else runs.push([i, i]); }
  return runs.map(([a, b]) => a === b ? `${a + one}` : `${a + one}–${b + one}`).join(', ');
}

/** What looks wrong with the signs, in plain words. */
export function problems(count, marks) {
  const out = [], all = Object.entries(marks).map(([i, m]) => [+i, m]).sort((a, b) => a[0] - b[0]), has = k => all.some(([, m]) => m[k]);
  for (const [i, m] of all) {
    if (m.repeatStart && repeatAround(marks, count, i) < 0) out.push({ bar: i, text: 'a repeat starts here, but no repeat sign ends it' });
    if (m.jump === 'DS' && !has('segno')) out.push({ bar: i, text: 'D.S. jumps back to the 𝄋 sign, but there isn\'t one. It goes back to the top instead' });
    if (m.al === 'coda' && !has('coda')) out.push({ bar: i, text: '"al Coda" needs a coda sign (𝄌), and none was found' });
    else if (m.al === 'coda' && !has('toCoda')) out.push({ bar: i, soft: true, text: 'there\'s no "To Coda" sign, so it plays up to this bar again and then goes to the coda' });
    if (m.al === 'fine' && !has('fine')) out.push({ bar: i, text: '"al Fine" needs a "Fine", and none was found' });
  }
  return out;
}
