/* =====================================================================
   roadpanel.js — "Repeats and instructions" under a scanned chart
   ---------------------------------------------------------------------
   Shows what the page says besides the notes, and lets you decide:
   - REPEATS AND JUMPS: follow them or not, the route in bar numbers, and
     the signs themselves, which you can add or take out if the scan got one wrong.
   - INSTRUCTIONS: one card for each ("half open hi hat"), with the drum it's
     about and the sound to use for it. If it names something the Toolkit has no
     sound for ("play on hi hat stand"), the card says so, and asks for a choice. You can add your own, which is
     how it's done for photos: their words aren't read.

   It only asks and shows. Every choice goes to `set()`, and chart.js
   works out what it does to the notes.
   ===================================================================== */

import { esc } from '../../core/storage.js';
import { KIT_SOUNDS, PERC_SOUNDS, INSTRUMENTS } from '../../core/kit.js';
import { route, routeText, problems, hasSigns, againMatters, spanOf } from './road.js';
import { ruleFor } from './chart.js';

/* The signs you can add: [id, name, what it puts on the bar]. */
const SIGNS = [
  ['repeatStart', '‖: Repeat starts', { repeatStart: true }], ['repeatEnd', ':‖ Repeat ends', { repeatEnd: true }], ['x3', ':‖ Repeat ends, played 3 times', { repeatEnd: true, times: 3 }], ['x4', ':‖ Repeat ends, played 4 times', { repeatEnd: true, times: 4 }],
  ['e1', '1st ending', { ending: [1] }], ['e2', '2nd ending', { ending: [2] }], ['e3', '3rd ending', { ending: [3] }], ['e12', '1st and 2nd ending', { ending: [1, 2] }],
  ['segno', '𝄋 Segno', { segno: true }], ['coda', '𝄌 Coda', { coda: true }], ['toCoda', 'To Coda', { toCoda: true }], ['fine', 'Fine', { fine: true }],
  ['ds', 'D.S.', { jump: 'DS', al: null }], ['dsc', 'D.S. al Coda', { jump: 'DS', al: 'coda' }], ['dsf', 'D.S. al Fine', { jump: 'DS', al: 'fine' }],
  ['dc', 'D.C.', { jump: 'DC', al: null }], ['dcc', 'D.C. al Coda', { jump: 'DC', al: 'coda' }], ['dcf', 'D.C. al Fine', { jump: 'DC', al: 'fine' }]
];
const nth = n => `${n}${['th', 'st', 'nd', 'rd'][n] || 'th'}`;

/** The signs on one bar, each with its name and the fields to delete if it's taken out. */
function signsOn(m, count, i, marks) {
  const out = [];
  if (m.repeatStart) out.push(['‖: repeat starts', ['repeatStart']]);
  if (m.ending) { const s = spanOf(marks, i); out.push([`${m.ending.map(nth).join(' and ')} ending${s > 1 ? ` (${s} bars)` : ''}`, ['ending', 'span']]); }
  if (m.segno) out.push(['𝄋 segno', ['segno']]);
  if (m.coda) out.push(['𝄌 coda', ['coda']]);
  if (m.toCoda) out.push(['To Coda', ['toCoda']]);
  if (m.fine) out.push(['Fine', ['fine']]);
  if (m.repeatEnd) out.push([`:‖ repeat ends${m.times ? ` (played ${m.times} times)` : ''}`, ['repeatEnd', 'times']]);
  if (m.jump) out.push([`${m.jump === 'DS' ? 'D.S.' : 'D.C.'}${m.al ? ` al ${m.al === 'coda' ? 'Coda' : 'Fine'}` : ''}`, ['jump', 'al']]);
  return out;
}

export class RoadPanel {
  /** ctx: { get() → score.chart, set(change), count (printed bars), one() → the first bar's number,
             sounds() → the sounds the symbols stand for, hear(sound), go(printed bar), note: what comparing with a song said } */
  constructor(box, ctx) { Object.assign(this, ctx); this.box = box; this.open = false; this.draw(); }

  draw() {
    const c = this.get(), one = this.one(), no = i => i + one, signs = Object.entries(c.marks).map(([i, m]) => [+i, m]).filter(([, m]) => signsOn(m, this.count, 0, {}).length).sort((a, b) => a[0] - b[0]);
    const full = route(this.count, c.marks, { again: c.again }), jumps = hasSigns(c.marks);
    this.drawn = JSON.stringify([c, one]);
    this.box.innerHTML = `
      <h2>Repeats and instructions</h2>
      ${jumps ? `<label class="chk"><input type="checkbox" data-r="follow" ${c.follow ? 'checked' : ''}> Follow the repeat signs</label>
        ${c.follow && againMatters(this.count, c.marks) ? `<label class="chk"><input type="checkbox" data-r="again" ${c.again ? 'checked' : ''}> After the jump back (D.S. or D.C.), take the repeats again</label><p class="hint">The page doesn't say, and bands differ. "Find where it fits", below, can check it against a recording.</p>` : ''}
        <p class="hint">${c.follow ? `Plays <b>${full.length} bars</b> from the ${this.count} printed: ${routeText(full, one)}.` : `Each of the ${this.count} printed bars plays once. With the repeats it would be ${full.length}.`}</p>
        ${problems(this.count, c.marks).map(p => `<p class="${p.soft ? 'hint' : 'warn'}">Bar ${no(p.bar)}: ${esc(p.text)}.</p>`).join('')}`
      : '<p class="hint">No repeat signs or jumps were found. If the page has any, add them below.</p>'}
      ${c.old ? '<p class="hint">This chart was scanned before the Scanner knew about repeats and written instructions, so some are missing here. Scan the photos or PDF again to have them read, or add them yourself.</p>' : ''}
      <details class="signs" ${this.open ? 'open' : ''}><summary>Signs on the page (${signs.reduce((t, [, m]) => t + signsOn(m, this.count, 0, {}).length, 0)})</summary>
        <ul class="signlist">${signs.map(([i, m]) => signsOn(m, this.count, i, c.marks).map(([name, keys]) => `<li><button data-go="${i}">Bar ${no(i)}: <b>${esc(name)}</b></button><button data-off="${i}" data-keys="${keys.join()}" aria-label="Remove: ${esc(name)} at bar ${no(i)}">✕</button></li>`).join('')).join('')}</ul>
        <div class="trow"><label>Bar <input type="number" data-r="sbar" value="${one}" min="${one}" max="${no(this.count - 1)}"></label>
          <select data-r="sign" aria-label="Sign">${SIGNS.map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select><button data-r="sadd">Add this sign</button></div>
        <p class="hint">Use the printed bar numbers. An ending starts at its bar and runs to the repeat sign.</p>
      </details>
      <h3>Written instructions</h3>
      ${c.rules.some(r => r.want && !r.chosen) ? `<p class="warn">The page asks for something the Toolkit has no sound for. Choose what to play instead in the marked card${c.rules.filter(r => r.want && !r.chosen).length > 1 ? 's' : ''}.</p>` : ''}
      ${c.rules.length ? `<ul class="rules">${c.rules.map((r, k) => this.card(c, r, k, no)).join('')}</ul>` : '<p class="hint">None found. Words are only read from PDFs that contain real text, not from photos or scans.</p>'}
      <div class="trow addrule"><span>From bar</span> <input type="number" data-r="rbar" value="${one}" min="${one}" max="${no(this.count - 1)}" aria-label="From bar">
        <span>play the</span> <select data-r="rof" aria-label="Which part">${this.parts('hihat')}</select> <span>on</span> <select data-r="rto" aria-label="Sound">${this.options('hihatHalf')}</select> <button data-r="radd">Add</button></div>
      <p class="hint">An instruction lasts until the next one about the same drum. A single note printed with an "o" stays an open hi-hat.</p>`;
    this.bind(c, one);
  }

  /** One instruction. Words the app doesn't understand get the same card, set to "nothing". */
  card(c, r, k, no) {
    const quote = r.text ? `“${esc(r.text)}”` : 'Added by you', head = `<button data-go="${r.bar}">Bar ${no(r.bar)}</button> <b>${quote}</b><button data-drop="${k}" class="x" aria-label="Remove this instruction">✕</button>`;
    if (r.kind === 'only') return `<li><div class="rhead">${head}</div><div class="trow"><span>${esc(INSTRUMENTS[r.of].name)} only the ${nth(r.pass)} time. Other times:</span>
      <select data-only="${k}" aria-label="The other times"><option value="hihat" ${!r.to || r.to === 'hihat' ? 'selected' : ''}>Same as the hi-hat part</option><option value="none" ${r.to === 'none' ? 'selected' : ''}>Leave it out</option>${this.options(r.to)}</select></div></li>`;
    const next = r.kind === 'sound' && c.rules.filter(x => x.kind === 'sound' && x.of === r.of && x.bar > r.bar).sort((a, b) => a.bar - b.bar)[0], replaced = r.kind === 'sound' && ruleFor(c.rules, r.of, r.bar) !== r;
    const gap = r.kind === 'sound' && r.want ? `<p class="${r.chosen ? 'hint' : 'want'}">The Toolkit has no sound called “${esc(r.want)}”. ${r.chosen ? 'You chose what to play instead.' : `For now it plays ${r.to === r.of ? `as the normal ${esc(INSTRUMENTS[r.of].name.toLowerCase())}` : `${esc(INSTRUMENTS[r.to].name.toLowerCase())}, which is only a guess`}. Pick the sound you want, or <button data-keep="${k}">Keep this one</button>`}</p>` : '';
    return `<li class="${gap && !r.chosen ? 'ask' : ''}"><div class="rhead">${head}</div>${gap}<div class="trow"><span>Play the</span> <select data-of="${k}" aria-label="Which part"><option value="">(changes nothing)</option>${this.parts(r.kind === 'sound' ? r.of : '')}</select>
      ${r.kind === 'sound' ? `<span>on</span> <select data-to="${k}" aria-label="Sound to use">${this.options(r.to)}</select><button data-hear="${r.to}" aria-label="Hear ${esc(INSTRUMENTS[r.to].name)}">▶</button>
      <span class="hint">${replaced ? 'another instruction at this bar wins' : next ? `bars ${no(r.bar)}–${no(next.bar) - 1}` : `from bar ${no(r.bar)} on`}</span>` : ''}</div></li>`;
  }
  parts(sel) { return [...new Set([...(sel ? [sel] : []), ...this.sounds()])].map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${INSTRUMENTS[k].name}</option>`).join(''); }
  options(sel) { return [['Drum kit', KIT_SOUNDS], ['Latin percussion', PERC_SOUNDS]].map(([label, list]) => `<optgroup label="${label}">${list.map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${INSTRUMENTS[k].name}</option>`).join('')}</optgroup>`).join(''); }

  bind(c, one) {
    const $ = k => this.box.querySelector(`[data-r="${k}"]`), all = (k, fn) => this.box.querySelectorAll(`[data-${k}]`).forEach(el => fn(el, el.dataset[k]));
    const change = x => { this.set(x); this.draw(); }, rule = (k, x) => change({ rules: c.rules.map((r, i) => i === +k ? { ...r, ...x } : r) });
    const bar = el => { const b = Math.round(+el.value) - one; return el.value !== '' && b >= 0 && b < this.count ? b : null; };
    if ($('follow')) $('follow').onchange = e => change({ follow: e.target.checked });
    if ($('again')) $('again').onchange = e => change({ again: e.target.checked });
    this.box.querySelector('.signs').ontoggle = e => { this.open = e.target.open; };
    $('sadd').onclick = () => {
      const i = bar($('sbar')); if (i == null) { $('sbar').focus(); return; }
      change({ follow: true, marks: { ...c.marks, [i]: { ...c.marks[i], ...SIGNS.find(s => s[0] === $('sign').value)[2] } } });
    };
    all('off', (b, i) => { b.onclick = () => { const marks = { ...c.marks, [i]: { ...c.marks[i] } }; for (const k of b.dataset.keys.split(',')) delete marks[i][k]; if (!Object.keys(marks[i]).length) delete marks[i]; change({ marks }); }; });
    all('go', (b, i) => { b.onclick = () => this.go(+i); });
    all('drop', (b, k) => { b.onclick = () => change({ rules: c.rules.filter((_, i) => i !== +k) }); });
    all('hear', (b, s) => { b.onclick = () => this.hear(s); });
    all('only', (s, k) => { s.onchange = () => rule(k, { to: s.value }); });
    all('to', (s, k) => { s.onchange = () => { this.hear(s.value); rule(k, { to: s.value, chosen: true }); }; });
    all('keep', (b, k) => { b.onclick = () => rule(k, { chosen: true }); });
    all('of', (s, k) => { s.onchange = () => rule(k, s.value ? { kind: 'sound', of: s.value, to: c.rules[k].to || s.value } : { kind: 'note' }); });
    $('radd').onclick = () => {
      const i = bar($('rbar')); if (i == null) { $('rbar').focus(); return; }
      this.hear($('rto').value);
      change({ rules: [...c.rules, { bar: i, kind: 'sound', of: $('rof').value, to: $('rto').value }].sort((a, b) => a.bar - b.bar) });
    };
  }
  /** Redraw if something else changed the chart (Undo, or a new number for the first bar). */
  refresh() { if (JSON.stringify([this.get(), this.one()]) !== this.drawn) this.draw(); }
}
