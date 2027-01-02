/* =====================================================================
   finder/panel.js — "Techniques in this song"
   ---------------------------------------------------------------------
   Sits under the drum part, on a song's Practice tab and on a scanned chart.
   For each technique found: how sure it is, how fast, where in the song
   (the strip), and a button for each passage that loops it. What you
   practice comes first, with the song's speed next to your best clean one.

   The finding itself is in detect.js. This file only shows it.
   ===================================================================== */

import { store, esc, save } from '../../core/storage.js';
import { fmtTime } from '../../core/audiofile.js';
import { barsOf } from '../../core/meters.js';
import { find, remember } from './library.js';
import { itemOf, progress } from './catalog.js';

const SURE = {
  clear: ['Clear', 'The notes settle it, as long as they were written down correctly.'],
  likely: ['Likely', 'The best explanation for these notes, but not the only one.'],
  fits: ['Could be', 'The notes fit, but other techniques sound the same.']
};
const WHAT = { traditional: '16ths', skank: '16ths', bomb: '16ths on the kick', hammer: '8ths', gravity: '16ths', 'kick-16ths': '16ths', 'kick-gaps': '16ths', blast: '16ths', 'kick-triplets': '16th triplets', gallop: '16ths' };
const SHOWN = 24;                                   // passages listed before "Show all"

export class FinderPanel {
  /** ctx: { song, scan, go(fromBeat, toBeat) → loop and show those beats } */
  constructor(box, ctx) { Object.assign(this, ctx); this.box = box; this.openKinds = new Set(); this.all = new Set(); }

  /** The drum part appeared, changed or was deleted. */
  setScore(score) {
    this.score = score;
    if (!score?.notes.length) { this.box.innerHTML = ''; this.box.hidden = true; return; }
    this.box.hidden = false;
    this.finds = find(score, this.song);
    remember(this.song, this.finds);
    this.draw();
  }

  groups() {
    const by = new Map();
    for (const f of this.finds) {
      if (!by.has(f.kind)) by.set(f.kind, { kind: f.kind, list: [], keys: f.keys, maybe: f.maybe || [], name: f.name });
      by.get(f.kind).list.push(f);
    }
    return [...by.values()].map(g => {
      const items = g.keys.map(k => ({ key: k, ...itemOf(k), ...progress(k) })).filter(x => x.href);
      const rank = { clear: 0, likely: 1, fits: 2 }, sure = g.list.reduce((a, f) => rank[f.sure] < rank[a] ? f.sure : a, 'fits');
      return { ...g, items, sure, practicing: items.some(x => x.practicing), secs: g.list.reduce((s, f) => s + f.t1 - f.t0, 0), top: Math.max(0, ...g.list.map(f => f.ladder || 0)) };
    }).filter(g => g.items.length).sort((a, b) => b.practicing - a.practicing || b.secs - a.secs);
  }

  title(g) {
    const n = g.list[0].count;
    if (n) return `${n} fast strokes`;
    if (g.kind === 'roll') return 'Roll';
    if (g.kind === 'kick-16ths') return 'Double bass: 16ths';
    if (g.kind === 'kick-gaps') return 'Double bass with gaps';
    if (g.kind === 'blast') return 'Blast beat, type unclear';
    if (g.kind === 'kick-triplets') return 'Double bass: triplets';
    return g.name || g.items[0].name;
  }

  draw() {
    const groups = this.groups(), main = groups.filter(g => g.sure !== 'fits' || g.kind.startsWith('kick') || g.kind === 'gravity' || this.song.scan && g.practicing), rest = groups.filter(g => !main.includes(g));
    const focus = store.ui('findOpen'), here = focus && groups.find(g => g.keys.includes(focus) || g.maybe.includes(focus));
    if (focus) store.ui('findOpen', null);
    if (here) this.openKinds.add(here.kind);
    const inRest = here && rest.includes(here);
    this.box.innerHTML = `
      <h2>Techniques in this ${this.scan ? 'chart' : 'song'}</h2>
      ${this.scan && !this.score.tempos ? `<p><label>Tempo it's played at: ♩ = <input type="number" id="fTempo" min="20" max="400" inputmode="numeric" value="${this.song.tempo || ''}" placeholder="?"></label>
        <span class="hint">${this.song.tempo ? '' : 'Blast beats and double bass depend on speed, so type it for a better answer.'}</span></p>` : ''}
      ${main.length ? `<ul class="finds">${main.map(g => this.card(g)).join('')}</ul>` : `<p class="hint">No blast beats, double bass, polyrhythms, or techniques or exercises of your own found${rest.length ? '' : ', and no rudiments'}.</p>`}
      ${rest.length ? `<details class="findmore" ${inRest || this.restOpen ? 'open' : ''}><summary>Rudiments that would fit (${rest.length})</summary>
        <p class="hint">The rhythm${this.scan ? '' : ' and accents'} match these, so they're good places to practice them. Whether the drummer played them that way ${this.scan ? 'isn\'t printed' : 'can\'t be heard'}.</p>
        <ul class="finds">${rest.map(g => this.card(g)).join('')}</ul></details>` : ''}
      <p class="hint">Worked out from the notes above, so a wrong note there can mean a wrong answer here. Correct the notes and this updates.${this.scan ? '' : ' Flams, drags and sticking aren\'t in a transcription, so rudiments that need them are only found on charts that print them.'}</p>`;
    const t = this.box.querySelector('#fTempo');
    if (t) t.onchange = () => { const v = +t.value; if (v >= 20 && v <= 400) this.song.tempo = v; else delete this.song.tempo; save(); this.setScore(this.score); };
    const more = this.box.querySelector('.findmore'); if (more) more.ontoggle = () => { this.restOpen = more.open; };
    for (const d of this.box.querySelectorAll('details[data-kind]')) d.ontoggle = () => { d.open ? this.openKinds.add(d.dataset.kind) : this.openKinds.delete(d.dataset.kind); };
    this.box.onclick = e => {
      const p = e.target.closest('button[data-f]'), all = e.target.closest('button[data-all]');
      if (all) { this.all.add(all.dataset.all); this.draw(); }
      if (!p) return;
      this.box.querySelectorAll('button[data-f]').forEach(b => b.setAttribute('aria-pressed', String(b === p)));
      const f = this.finds[+p.dataset.f], bars = barsOf(this.score);
      // Whole bars make a loop you can count.
      const a = Math.floor(bars.pos(f.from) + 0.02), z = Math.max(Math.ceil(bars.pos(f.to) - 0.02), a + 1);
      this.go(bars.start(a), bars.start(z));
    };
    if (here) this.box.querySelector(`[data-kind="${CSS.escape(here.kind)}"]`)?.scrollIntoView({ block: 'center' });
  }

  card(g) {
    const bars = barsOf(this.score), one = this.scan ? this.song.first ?? 1 : 1, last = Math.max(...this.score.notes.map(n => n.b), 1), first = Math.min(0, ...this.score.notes.map(n => n.b));
    const at = b => 100 * (b - first) / (last - first), bar = b => Math.floor(bars.pos(b) + 0.02) + one;
    const fast = g.list.reduce((a, f) => (f.ladder || 0) > (a.ladder || 0) ? f : a), slow = g.list.every(f => f.slow);
    const speed = g.top && WHAT[g.kind] ? `Fastest: ${WHAT[g.kind]} at ♩ = ${Math.round(g.top)}${fast.rate ? ` (${fast.rate.toFixed(1)} strokes a second)` : ''}.` : '';
    // Your own best, when the speed ladder and the song can be compared.
    const mine = WHAT[g.kind] && g.top ? g.items.find(x => x.clean) : null;
    const compare = mine ? mine.clean >= g.top - 2 ? `Your best clean tempo is ${mine.clean}: fast enough for this song.` : `Your best clean tempo is ${mine.clean}. Slow the song to ${Math.max(5, Math.floor(20 * mine.clean / g.top) * 5)}% to play it there.` : '';
    const shown = this.all.has(g.kind) ? g.list : g.list.slice(0, SHOWN), links = xs => xs.map(x => `<a href="${x.href}">${esc(x.name)}</a>`).join(', ');
    const feet = g.maybe.map(k => ({ ...itemOf(k) }));
    return `<li class="find">
      <div class="fhead"><b>${esc(this.title(g))}</b> <span class="tag sure-${g.sure}" title="${SURE[g.sure][1]}">${SURE[g.sure][0]}</span>${g.practicing ? '<span class="tag">You practice this</span>' : ''}</div>
      <div class="strip" aria-hidden="true">${g.list.map(f => `<i style="left:${at(f.from).toFixed(2)}%;width:${Math.max(0.5, at(f.to) - at(f.from)).toFixed(2)}%"></i>`).join('')}</div>
      <p>${esc(fast.why)} ${speed}${slow ? ' That\'s slower than the 180 BPM usually called a blast beat.' : ''} ${compare}</p>
      <p class="fprac">${g.items.length > 1 ? 'Could be' : 'Practice'}: ${links(g.items)}${feet.length ? `<br><span class="hint">${g.kind === 'traditional' ? 'Could also be:' : 'Foot technique can\'t be heard. These would work:'}</span> ${links(feet)}` : ''}</p>
      <details data-kind="${esc(g.kind)}" ${this.openKinds.has(g.kind) ? 'open' : ''}><summary>${g.list.length === 1 ? '1 passage: tap it' : `${g.list.length} passages: tap one`} to loop it</summary>
        <div class="passages">${shown.map(f => { const a = bar(f.from), z = Math.max(a, bar(f.to - 0.1)); return `<button data-f="${this.finds.indexOf(f)}" aria-pressed="false"><b>${a < one ? 'Pickup' : a === z ? `Bar ${a}` : `Bars ${a}–${z}`}</b><span>${this.scan ? '' : fmtTime(f.t0)}${f.ladder && WHAT[g.kind] ? ` ♩ = ${Math.round(f.ladder)}` : ''}</span></button>`; }).join('')}
        ${g.list.length > shown.length ? `<button data-all="${esc(g.kind)}">Show all ${g.list.length}</button>` : ''}</div></details>
    </li>`;
  }
}
