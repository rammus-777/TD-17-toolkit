/* =====================================================================
   meterpanel.js — "7/8 from bar 12 on", "150 BPM from bar 33 on"
   ---------------------------------------------------------------------
   Choosing where the meter and the tempo change: a small form plus the
   list of changes so far. It appears in two places:
   under a drum part (opened with the meter button next to the bar number,
   and filled in with the bar you're looking at) and under "Tempo and beats",
   which also works for a song without a drum part.

   It only asks and shows. What a change does to the bars and beats is worked
   out in core/meters.js, and whoever made the panel applies it.

   FINE-TUNING A TEMPO CHANGE
   Bar 33 starts where the tempo before it says. In a recording that's
   seldom exact: the band takes a breath, or the first tempo is 119.9 and
   not 120. So for a song, you can also say when a change really starts:
   at the playhead, 10 ms earlier or later, or wherever the drum hits say.
   ===================================================================== */

import { esc } from '../../core/storage.js';
import { barsOf, setMeter, removeMeter, validMeter, nameOfMeter, pulseOf, DENOMS, MAX_TOP,
  gridFor, setTempo, removeTempo, tempoOf, startTempoAt, MIN_BPM, MAX_BPM } from '../../core/meters.js';

// "For how long?" Odd bars often come alone or in short groups, so those are one tap away.
const LENGTHS = [[0, 'from here on'], [1, 'for this bar only'], ...[2, 3, 4, 5, 6, 7, 8, 12, 16].map(n => [n, `for ${n} bars`])];

// "1:04.250": to the thousandth of a second, since that's what the fine-tuning is about.
const exactTime = sec => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(3).padStart(6, '0')}`;

export class MeterPanel {
  /** ctx: {
        get()      → the song or score: whatever has `meter` and `meters`, `bpm` and `tempos`
        set(m)     apply the new { meter, meters } or { bpm, tempos }
        bar()      → which bar to start from, counted from 0
        one()      → the number shown for that first bar (1, unless a book numbers it differently)
        where      what bar() is, in words, for the button that fills it in again
        go(bar)    show a bar (optional: makes the list tappable)
      Only for a recording:
        at()       → where the playhead is, in seconds
        fit(bar)   → { bpm, tempos, v } that fits the drum hits after the change at this bar, null if there are too few,
                     undefined without a drum part (optional) } */
  constructor(box, ctx) { Object.assign(this, ctx); this.box = box; this.taps = []; this.draw(); }

  /** note: what just happened, in words. bar: keep this one in the form, instead of the one you're at. */
  draw(note = '', bar = Math.max(0, this.bar())) {
    const x = this.get(), one = this.one(), [n, d] = barsOf(x).meterOf(bar), bpm = b => x.bpm ? Math.round(tempoOf(x, b) * 100) / 100 : '';
    // One list for both kinds of change, in the order they come.
    const list = [...(x.meters || []).map(c => ({ bar: c.bar, kind: 'meter', text: nameOfMeter(c.meter) })), ...(x.tempos || []).map(c => ({ bar: c.bar, kind: 'tempo', text: `${c.bpm} BPM` }))].sort((a, b) => a.bar - b.bar);
    this.box.innerHTML = `
      <div class="trow mform">
        <label>From bar <input type="number" data-m="bar" inputmode="numeric" min="${one}" step="1" value="${bar + one}"></label>
        <button type="button" data-m="here">${esc(this.where)}</button>
        <select data-m="count" aria-label="For how long">${LENGTHS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      </div>
      <div class="trow mform">
        <span class="mpick">Meter <input type="number" data-m="top" inputmode="numeric" min="1" max="${MAX_TOP}" step="1" value="${n}" aria-label="Beats in a bar (top number)"> /
          <select data-m="low" aria-label="Note value (bottom number)">${DENOMS.map(v => `<option ${v === d ? 'selected' : ''}>${v}</option>`).join('')}</select></span>
        <button type="button" class="primary" data-m="set" aria-label="Set meter">Set</button>
      </div>
      <div class="trow mform">
        <label class="mpick">Tempo ♩ = <input type="number" data-m="bpm" inputmode="decimal" min="${MIN_BPM}" max="${MAX_BPM}" step="0.1" value="${bpm(bar)}" ${x.bpm ? '' : 'disabled'} aria-label="Tempo in quarter notes per minute"></label>
        <button type="button" data-m="tap" ${x.bpm ? '' : 'disabled'}>Tap</button>
        <button type="button" class="primary" data-m="tempo" aria-label="Set tempo" ${x.bpm ? '' : 'disabled'}>Set</button>
      </div>
      <p class="hint" data-m="note" role="status">${esc(note)}</p>
      <div data-m="fine"></div>
      ${list.length ? `<ul class="mlist"><li><span>Starts in <b>${nameOfMeter(x.meter || [4, 4])}</b>${x.tempos ? ` at <b>${bpm(0)} BPM</b>` : ''}</span></li>${list.map(c => `<li>
        ${this.go ? `<button type="button" data-go="${c.bar}">Bar ${c.bar + one}: <b>${c.text}</b></button>` : `<span>Bar ${c.bar + one}: <b>${c.text}</b></span>`}
        <button type="button" data-del="${c.bar}" data-kind="${c.kind}" aria-label="Remove the ${c.kind} change at bar ${c.bar + one}">✕</button></li>`).join('')}</ul>` : ''}
      <p class="hint">${x.bpm ? '' : 'Tempo changes need the song\'s BPM first. '}"From here on" lasts until the next change. Bars are counted as they're played, so if a printed part says "repeat", those bars count again.${pulseOf([n, d]) === 1 ? '' : ` The tempo counts quarter notes (♩), in ${nameOfMeter([n, d])} too.`}</p>`;
    const $ = k => this.box.querySelector(`[data-m="${k}"]`);
    const say = t => { $('note').textContent = t; };
    // The bar in the form, counted from 0, or null (and a message) if it isn't one.
    const chosen = () => { const b = +$('bar').value - one; if ($('bar').value === '' || !Number.isInteger(b) || b < 0) { say(`Type a bar number, ${one} or higher.`); return null; } return b; };
    $('here').onclick = () => this.draw();
    // Typing another bar number shows what that bar has now, as the starting point.
    $('bar').onchange = () => { const b = +$('bar').value - one; if (Number.isInteger(b) && b >= 0) { const m = barsOf(x).meterOf(b); $('top').value = m[0]; $('low').value = m[1]; $('bpm').value = bpm(b); this.fine(b); } };
    // "Bar 33 is" / "Bars 33–36 are", and until when something lasts.
    const span = (b, count) => count === 1 ? `Bar ${b + one} is` : `Bars ${b + one}–${b + one + count - 1} are`;
    $('set').onclick = () => {
      const b = chosen(), m = [+$('top').value, +$('low').value], count = +$('count').value; if (b == null) return;
      if (!validMeter(m)) return say(`The top number must be between 1 and ${MAX_TOP}.`);
      this.set(setMeter(this.get(), b, m, count));
      const until = (this.get().meters || []).find(c => c.bar > b), name = nameOfMeter(m);
      this.draw(count ? `${span(b, count)} ${name} now.`
        : `${name} from bar ${b + one} on${until ? `, until bar ${until.bar + one} changes to ${nameOfMeter(until.meter)}` : ''}.`, b);
    };
    $('tempo').onclick = () => {
      const b = chosen(), v = Math.round(parseFloat($('bpm').value) * 100) / 100, count = +$('count').value; if (b == null) return;
      if (!(v >= MIN_BPM && v <= MAX_BPM)) return say(`The tempo must be between ${MIN_BPM} and ${MAX_BPM} BPM.`);
      const now = this.get(), follows = !!(now.map || now.tempoMap), to = setTempo(now, b, v, count);
      this.set(to);
      const until = (this.get().tempos || []).find(c => c.bar > b);
      this.draw((count ? `${span(b, count)} ${v} BPM now.` : `${v} BPM from bar ${b + one} on${until ? `, until bar ${until.bar + one} changes to ${until.bpm}` : ''}.`)
        + (follows && to.tempos ? ' The beats follow your tempos now, not the band.' : ''), b);
    };
    // Tap along: the average gap between all your taps. A pause of 3 seconds starts again.
    $('tap').onclick = () => {
      const t = performance.now(), last = this.taps[this.taps.length - 1];
      if (!last || t - last > 3000) this.taps = [];
      this.taps.push(t);
      const k = this.taps.length;
      if (k >= 3) $('bpm').value = Math.round(600000 * (k - 1) / (t - this.taps[0])) / 10;
      say(k < 3 ? 'Keep tapping on the beat…' : k < 9 ? 'Keep going: more taps make it more exact. Then press Set.' : 'Good. Now press Set.');
    };
    this.box.onclick = e => {
      const del = e.target.closest('[data-del]'), go = e.target.closest('[data-go]');
      if (del) {
        const b = +del.dataset.del, kind = del.dataset.kind;
        this.set((kind === 'tempo' ? removeTempo : removeMeter)(this.get(), b)); this.draw(`Removed. Bar ${b + one} carries on in the ${kind} before it.`, b);
      }
      if (go) { this.go(+go.dataset.go); this.draw('', +go.dataset.go); }
    };
    this.fine(bar);
  }

  /** Under the form, if the tempo changes at this bar of a recording: exactly when. */
  fine(bar) {
    const x = this.get(), box = this.box.querySelector('[data-m="fine"]'), here = x.tempos?.find(c => c.bar === bar), nr = bar + this.one();
    if (!here || !this.at) { box.innerHTML = ''; return; }
    const when = y => gridFor(y).secAt(barsOf(y).start(bar));
    box.innerHTML = `<p>The change at bar ${nr} starts at <b>${exactTime(when(x))}</b> in the song.</p>
      <div class="trow"><button type="button" data-f="-0.01" aria-label="10 ms earlier">◀ 10 ms</button><button type="button" data-f="0.01" aria-label="10 ms later">10 ms ▶</button>
        <button type="button" data-f="here">Start it at the playhead</button>${this.fit ? '<button type="button" data-f="fit">Fit it to the drum hits</button>' : ''}</div>`;
    for (const b of box.querySelectorAll('[data-f]')) b.onclick = () => {
      const now = this.get(), was = when(now), how = b.dataset.f; let to, text;
      if (how === 'fit') {
        to = this.fit(bar);
        // 0.3: hits that ignore the tempo score under 0.15, and hits that follow it above 0.5 (see neatness() in tempomap.js).
        if (to === undefined) return this.draw('That needs the drum transcription: make one first.', bar);
        if (!to || to.v < 0.3) return this.draw(to ? `The drum hits after bar ${nr} don't fit a steady tempo near ${here.bpm}. Check the tempo and the bar number first.` : `There are too few drum hits after bar ${nr} to go by.`, bar);
        text = `Fitted to the drum hits: ${tempoOf(to, bar)} BPM`;
      } else {
        const sec = how === 'here' ? this.at() : was + +how, before = now.tempos.filter(c => c.bar < bar).at(-1);
        const least = before ? gridFor(now).secAt(barsOf(now).start(before.bar)) : now.offset || 0;
        if (sec < least + 0.1) return this.draw('That\'s before the previous change. Move the playhead to where the new tempo starts.', bar);
        to = startTempoAt(now, bar, sec); text = 'Moved';
      }
      this.set(to);
      const by = Math.round((when(this.get()) - was) * 1000);
      this.draw(`${text}${by ? `, starting ${Math.abs(by)} ms ${by > 0 ? 'later' : 'earlier'}` : ''}.`, bar);
    };
  }
}
