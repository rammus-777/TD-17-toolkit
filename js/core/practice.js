/* =====================================================================
   practice.js — pieces every practice screen shares
   ---------------------------------------------------------------------
   makePlayer(): start/stop a pattern on the shared clock, with count-in,
     "click on/off", joining a running metronome at the next bar line,
     and stopping only what this screen started.
   logPanel(): the "How clean was it?" box that saves a practice session.
   bestClean(): your best tempo rated Clean or better for an item.

   (The Rudiments screen was written first and has its own copy of the
   player logic; new screens use this one. Folding Rudiments into it is
   a tidy-up for later.)
   ===================================================================== */

import { store, esc, fmtDay } from './storage.js';
import { toDisplay, unitFor } from './metronome.js';

export const RATINGS = ['Rough', 'Shaky', 'Okay', 'Clean', 'Effortless']; // 4+ = clean

export function makePlayer(app, { onState } = {}) {
  let startedHere = false;
  const p = {
    get playing() { return app.pattern.playing; },
    /** pattern: { notes, length, strokes? }; meter: [n, d]; onLoop(k) optional */
    play(pattern, meter, onLoop) {
      const { transport, click } = app;
      click.meter = meter; app.refreshBar?.();
      let start;
      if (!transport.running) {
        start = store.settings.countIn ? click.bar : 0;
        click.enabled = store.settings.clickWithPattern;
        click.forceUntil = start;
        startedHere = true;
        app.pattern.set(pattern, start);
        transport.start();
      } else {
        start = Math.ceil((transport.beat + 0.1) / click.bar) * click.bar;
        app.pattern.set(pattern, start);
      }
      app.pattern.onLoop = onLoop || null;
      onState?.();
    },
    stop() {
      if (!app.pattern.playing) return;
      app.pattern.clear();
      app.click.enabled = true; app.click.forceUntil = 0;
      if (startedHere) app.transport.stop();
      startedHere = false;
      onState?.();
    },
    /** Swap in a new pattern without stopping (e.g. tempo ladder, edits). */
    replace(pattern, meter) { if (this.playing) { this.stop(); this.play(pattern, meter); } },
    /** Index of the note sounding now, or -1; plus count-in beats left. */
    where(notes) {
      const pos = app.pattern.playing && app.transport.running ? app.pattern.position(app.transport.beat) : null;
      if (!pos) return { on: -1 };
      if (pos.countIn) return { on: -1, countIn: Math.ceil(pos.left / app.click.pulse - 1e-6) };
      for (const n of notes) if (n.beat <= pos.pos + 1e-6 && pos.pos < n.beat + n.dur) return { on: n.i };
      return { on: -1 };
    }
  };
  // Stopped from the bottom bar: reset our state too.
  const onTransport = () => {
    if (!app.transport.running) { startedHere = false; app.click.enabled = true; app.click.forceUntil = 0; onState?.(); }
  };
  app.transport.addEventListener('state', onTransport);
  p.dispose = () => { p.stop(); app.transport.removeEventListener('state', onTransport); };
  return p;
}

export function bestClean(item) {
  const mine = store.data.sessions.filter(s => s.item === item);
  const clean = mine.filter(s => s.rating >= 4).sort((a, b) => b.bpm - a.bpm)[0];
  return { count: mine.length, clean };
}

/** Render the log panel into `el`. getItem() returns { item, name, meter },
    plus optionally `hint` (text to show instead of the tempo line) and
    `extra` (more fields to save with the session, e.g. a song's speed). */
export function logPanel(el, app, getItem, onSaved) {
  el.innerHTML = `
    <h2>Log this practice</h2>
    <p class="hint lp-hint"></p>
    <div class="rating" role="radiogroup" aria-label="How clean was it?">
      ${RATINGS.map((r, i) => `<button role="radio" aria-checked="false" data-v="${i + 1}">${r}</button>`).join('')}
    </div>
    <div class="trow">
      <label>Minutes <input type="number" class="lp-min" min="0" max="600" placeholder="10"></label>
      <label class="grow">Note <input type="text" class="lp-note" placeholder="What felt hard?"></label>
      <button class="primary lp-save">Save</button>
    </div>
    <p class="saved lp-saved" role="status"></p>`;
  const q = s => el.querySelector(s);
  let rating = 0;
  q('.rating').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    rating = +b.dataset.v;
    el.querySelectorAll('.rating button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
  };
  const hint = () => {
    const { meter, hint: h } = getItem();
    q('.lp-hint').textContent = h || `At ${unitFor(meter).sym} = ${toDisplay(app.transport.bpm, meter)}. How clean was it?`;
  };
  app.transport.addEventListener('tempo', hint);
  q('.lp-save').onclick = () => {
    if (!rating) { q('.lp-saved').textContent = 'Pick how clean it was first.'; return; }
    const { item, name, meter, extra } = getItem();
    const shown = toDisplay(app.transport.bpm, meter);
    store.addSession({ item, name, bpm: app.transport.bpm, shown, unit: unitFor(meter).sym, rating,
      minutes: +q('.lp-min').value || 0, note: q('.lp-note').value.trim(), ...(extra || {}) });
    q('.lp-saved').textContent = `Saved: ${name} at ${unitFor(meter).sym} = ${shown}, ${RATINGS[rating - 1].toLowerCase()}.`;
    q('.lp-note').value = ''; rating = 0;
    el.querySelectorAll('.rating button').forEach(x => x.setAttribute('aria-checked', 'false'));
    onSaved?.();
  };
  hint();
  return { refresh: hint, dispose: () => app.transport.removeEventListener('tempo', hint) };
}

export const bestText = item => {
  const { count, clean } = bestClean(item);
  return clean
    ? `Best clean: <b>${esc(clean.unit)} = ${esc(clean.shown)}</b> <span>${fmtDay(clean.at)} · ${count} session${count === 1 ? '' : 's'}</span>`
    : count ? `${count} session${count === 1 ? '' : 's'} logged, none rated clean yet` : 'Not practiced yet';
};
