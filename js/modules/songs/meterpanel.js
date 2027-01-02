/* =====================================================================
   meterpanel.js — "7/8 from bar 12 on": choosing where the meter changes
   ---------------------------------------------------------------------
   A small form plus the list of changes so far. It appears in two places:
   under a drum part (opened with the meter button next to the bar number,
   and filled in with the bar you're looking at) and under "Tempo and beats",
   which also works for a song without a drum part.

   It only asks and shows. What a change does to the bars is worked out
   in core/meters.js, and whoever made the panel applies it.
   ===================================================================== */

import { esc } from '../../core/storage.js';
import { barsOf, setMeter, removeMeter, validMeter, nameOfMeter, DENOMS, MAX_TOP } from '../../core/meters.js';

// "For how long?" Odd bars often come alone or in short groups, so those are one tap away.
const LENGTHS = [[0, 'from here on'], [1, 'for this bar only'], ...[2, 3, 4, 5, 6, 7, 8, 12, 16].map(n => [n, `for ${n} bars`])];

export class MeterPanel {
  /** ctx: {
        get()      → the song or score: whatever has `meter` and `meters`
        set(m)     apply the new { meter, meters }
        bar()      → which bar to start from, counted from 0
        one()      → the number shown for that first bar (1, unless a book numbers it differently)
        where      what bar() is, in words, for the button that fills it in again
        go(bar)    show a bar (optional: makes the list tappable) } */
  constructor(box, ctx) { Object.assign(this, ctx); this.box = box; this.draw(); }

  draw(note = '') {
    const x = this.get(), one = this.one(), bar = Math.max(0, this.bar()), [n, d] = barsOf(x).meterOf(bar), list = x.meters || [];
    this.box.innerHTML = `
      <div class="trow mform">
        <label>From bar <input type="number" data-m="bar" inputmode="numeric" min="${one}" step="1" value="${bar + one}"></label>
        <button type="button" data-m="here">${esc(this.where)}</button>
        <span class="mpick">use <input type="number" data-m="top" inputmode="numeric" min="1" max="${MAX_TOP}" step="1" value="${n}" aria-label="Beats in a bar (top number)"> /
          <select data-m="low" aria-label="Note value (bottom number)">${DENOMS.map(v => `<option ${v === d ? 'selected' : ''}>${v}</option>`).join('')}</select></span>
        <select data-m="count" aria-label="For how long">${LENGTHS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        <button type="button" class="primary" data-m="set">Set meter</button>
      </div>
      <p class="hint" data-m="note" role="status">${esc(note)}</p>
      ${list.length ? `<ul class="mlist"><li><span>Starts in <b>${nameOfMeter(x.meter)}</b></span></li>${list.map(c => `<li>
        ${this.go ? `<button type="button" data-go="${c.bar}">Bar ${c.bar + one}: <b>${nameOfMeter(c.meter)}</b></button>` : `<span>Bar ${c.bar + one}: <b>${nameOfMeter(c.meter)}</b></span>`}
        <button type="button" data-del="${c.bar}" aria-label="Remove the change at bar ${c.bar + one}">✕</button></li>`).join('')}</ul>` : ''}
      <p class="hint">"From here on" lasts until the next change. Bars are counted as they're played, so if a printed part says "repeat", those bars count again.</p>`;
    const $ = k => this.box.querySelector(`[data-m="${k}"]`);
    const say = t => { $('note').textContent = t; };
    $('here').onclick = () => this.draw();
    // Typing another bar number shows the meter that bar has now, as the starting point.
    $('bar').onchange = () => { const b = +$('bar').value - one; if (Number.isInteger(b) && b >= 0) { const m = barsOf(x).meterOf(b); $('top').value = m[0]; $('low').value = m[1]; } };
    $('set').onclick = () => {
      const b = +$('bar').value - one, m = [+$('top').value, +$('low').value], count = +$('count').value;
      if ($('bar').value === '' || !Number.isInteger(b) || b < 0) return say(`Type a bar number, ${one} or higher.`);
      if (!validMeter(m)) return say(`The top number must be between 1 and ${MAX_TOP}.`);
      this.set(setMeter(this.get(), b, m, count));
      const until = (this.get().meters || []).find(c => c.bar > b);
      const name = nameOfMeter(m), next = until && nameOfMeter(until.meter);
      this.draw(count ? `${count === 1 ? `Bar ${b + one} is` : `Bars ${b + one}–${b + one + count - 1} are`} ${name} now.`
        : `${name} from bar ${b + one} on${next ? `, until bar ${until.bar + one} changes to ${next}` : ''}.`);
    };
    this.box.onclick = e => {
      const del = e.target.closest('[data-del]'), go = e.target.closest('[data-go]');
      if (del) { this.set(removeMeter(this.get(), +del.dataset.del)); this.draw(`Removed. Bar ${+del.dataset.del + one} carries on in the meter before it.`); }
      if (go) { this.go(+go.dataset.go); this.draw(); }
    };
  }
}
