/* =====================================================================
   rudiments/view.js — the Rudiments screen
   ---------------------------------------------------------------------
   Left: the 40 rudiments by category, with a search box.
   Right: the selected rudiment's notation, playback controls, speed
   trainer and "log this practice".

   HOW PLAYBACK FITS THE GLOBAL METRONOME
   There's one transport (clock) for the whole app. Pressing Play here:
     - sets the metronome's meter to the rudiment's meter,
     - if nothing was running: starts the clock, with a one-bar count-in,
     - if the metronome was already running: joins at the next bar line,
   and the tempo you see in the bottom bar is the tempo it plays at.
   Stopping here only stops what this screen started.

   EVERY MODULE HAS THE SAME SHAPE
   export default { id, title, mount(el, app), unmount() }
   main.js shows one module at a time. New sections (Techniques, Rhythm
   Lab, Songs ...) are added the same way, without touching this one.
   ===================================================================== */

import { CATEGORIES, RUDIMENTS, fullPattern } from './data.js';
import { HYBRIDS } from './hybrids.js';
import { parse, expand, swapHands } from '../../core/notation.js';
import { planWords, voice } from '../../core/spoken.js';
import { songList } from '../finder/library.js';

/* Two sets share this screen: the 40 PAS rudiments and Vic Firth's 52
   hybrids. Each entry carries `set` so the list knows where it belongs. */
const ALL = [...RUDIMENTS.map(r => ({ ...r, set: 'pas' })), ...HYBRIDS];
const SETS = { pas: 'PAS 40', hybrid: `Hybrids (${HYBRIDS.length})` };
import { renderPattern } from '../../core/render.js';
import { store, esc, fmtDay } from '../../core/storage.js';
import { toDisplay, fromDisplay, unitFor } from '../../core/metronome.js';

const RATINGS = ['Rough', 'Shaky', 'Okay', 'Clean', 'Effortless']; // 4+ counts as "clean"

let el, app, cur, parsed, noteEls = [], startedHere = false, raf = 0, ro, listDrawer;
let trainer = { on: false, step: 4, every: 4, target: 120 };

export default {
  id: 'rudiments', title: 'Rudiments',
  mount(root, a, rest = []) {
    el = root; app = a;
    trainer = { ...trainer, ...(store.ui('trainer') || {}) };
    el.innerHTML = `
      <div class="split">
        <aside class="picker">
          <div class="seg" id="rSet" role="group" aria-label="Rudiment set">${Object.entries(SETS).map(([k, v]) => `<button data-set="${k}">${v}</button>`).join('')}</div>
          <input id="rSearch" type="search" placeholder="Search rudiments" aria-label="Search rudiments">
          <nav id="rList" aria-label="Rudiments"></nav>
        </aside>
        <article class="detail">
          <header class="dhead">
            <div><p class="kicker" id="rCat"></p><h1 id="rName"></h1></div>
            <p class="best" id="rBest"></p>
          </header>
          <div class="paper"><div id="rScore" class="score" aria-label="Notation"></div><p class="countin" id="rCount" hidden></p></div>
          <div class="controls">
            <button id="rPlay" class="bigplay">Play</button>
            <div class="tbox"><span id="rUnit">♩ =</span> <b id="rBpm"></b>
              <button id="rSlower" aria-label="5 slower">−5</button><button id="rFaster" aria-label="5 faster">+5</button>
              <button id="rStart" class="ghostbtn"></button></div>
            <label class="chk"><input type="checkbox" id="rClick"> Click</label>
            <label class="chk"><input type="checkbox" id="rCountIn"> Count-in</label>
            <label class="chk"><input type="checkbox" id="rSpoken" aria-describedby="rSpokenNote"> Spoken sticking instructions</label>
            <label class="chk"><input type="checkbox" id="rLeft"> Lead with left</label>
          </div>
          <p class="hint" id="rSpokenNote" role="status" hidden></p>
          <details class="trainer" id="rTrainer">
            <summary>Speed trainer <span id="rTrainerState"></span></summary>
            <div class="trow">
              <label class="chk"><input type="checkbox" id="tOn"> On</label>
              <label>Add <input type="number" id="tStep" min="1" max="20"> BPM</label>
              <label>every <input type="number" id="tEvery" min="1" max="32"> repeats</label>
              <label>up to <input type="number" id="tTarget" min="20" max="300"></label>
            </div>
          </details>
          <p class="about" id="rAbout"></p>
          <p class="check" id="rCheck" hidden></p>
          <section class="logit" aria-labelledby="lgTitle">
            <h2 id="lgTitle">Log this practice</h2>
            <p class="hint" id="lgHint"></p>
            <div class="rating" id="lgRating" role="radiogroup" aria-label="How clean was it?">
              ${RATINGS.map((r, i) => `<button role="radio" aria-checked="false" data-v="${i + 1}">${r}</button>`).join('')}
            </div>
            <div class="trow">
              <label>Minutes <input type="number" id="lgMin" min="0" max="600" placeholder="10"></label>
              <label class="grow">Note <input type="text" id="lgNote" placeholder="e.g. left hand drags behind"></label>
              <button id="lgSave" class="primary">Save</button>
            </div>
            <p class="saved" id="lgSaved" role="status"></p>
          </section>
          <section id="rSongs"></section>
          <p class="source" id="rSource"></p>
        </article>
      </div>`;
    const $ = id => el.querySelector('#' + id);

    // ---- list ----
    // The list: PAS rudiments by category; hybrids alphabetically by first letter.
    // Search looks through both sets at once.
    const drawList = (q = $('rSearch').value) => {
      q = q.trim().toLowerCase();
      const set = store.ui('rudSet') || 'pas';
      el.querySelectorAll('#rSet button').forEach(b => b.setAttribute('aria-pressed', String(!q && b.dataset.set === set)));
      const pool = ALL.filter(r => q ? r.name.toLowerCase().includes(q) : r.set === set);
      const groupOf = r => r.set === 'pas' ? r.cat : r.name[0].toUpperCase();
      const groups = [...new Set(pool.map(groupOf))];
      if (pool.some(r => r.set === 'pas')) groups.sort((a, b) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b));
      $('rList').innerHTML = groups.map(g => `<h3>${g}</h3>` + pool.filter(r => groupOf(r) === g)
        .map(r => `<button data-id="${r.id}" aria-current="${cur && r.id === cur.id}">${r.n ? `<span class="num">${r.n}</span>` : ''}${r.name}${r.check ? ' <span class="flag" title="Check against the video">?</span>' : ''}</button>`).join('')).join('')
        || '<p class="hint">No rudiment matches.</p>';
    };
    listDrawer = drawList;
    $('rSearch').oninput = () => drawList();
    $('rSet').onclick = e => { const b = e.target.closest('button[data-set]'); if (!b) return; store.ui('rudSet', b.dataset.set); $('rSearch').value = ''; drawList(); };
    $('rLeft').checked = !!store.ui('leftLead');
    $('rLeft').onchange = e => { store.ui('leftLead', e.target.checked); select(cur.id, false); };
    $('rList').onclick = e => { const b = e.target.closest('button[data-id]'); if (b) select(b.dataset.id, true); };

    // ---- controls ----
    $('rPlay').onclick = () => (app.pattern.playing ? stopHere() : play());
    $('rSlower').onclick = () => nudge(-5);
    $('rFaster').onclick = () => nudge(5);
    $('rStart').onclick = () => { app.transport.setBpm(cur.bpm); store.set('bpm', app.transport.bpm); };
    $('rClick').checked = store.settings.clickWithPattern;
    $('rCountIn').checked = store.settings.countIn;
    $('rClick').onchange = e => { store.set('clickWithPattern', e.target.checked); if (app.pattern.playing && startedHere) app.click.enabled = e.target.checked; };
    $('rCountIn').onchange = e => store.set('countIn', e.target.checked);
    $('rSpoken').checked = store.settings.spokenSticking;
    $('rSpoken').onchange = e => { store.set('spokenSticking', e.target.checked); app.spoken.set(e.target.checked); drawSpoken(); };
    app.spoken.set(store.settings.spokenSticking);      // only on this screen: unmount() switches it off

    // ---- trainer ----
    const tInputs = { tOn: 'on', tStep: 'step', tEvery: 'every', tTarget: 'target' };
    for (const [id, k] of Object.entries(tInputs)) {
      const inp = $(id);
      if (inp.type === 'checkbox') inp.checked = trainer[k]; else inp.value = trainer[k];
      inp.onchange = () => { trainer[k] = inp.type === 'checkbox' ? inp.checked : +inp.value; store.ui('trainer', trainer); drawTrainer(); };
    }
    if (trainer.on) $('rTrainer').open = true;

    // ---- log ----
    let rating = 0;
    $('lgRating').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      rating = +b.dataset.v;
      [...$('lgRating').children].forEach(x => x.setAttribute('aria-checked', String(x === b)));
    };
    $('lgSave').onclick = () => {
      if (!rating) { $('lgSaved').textContent = 'Pick how clean it was first.'; return; }
      const disp = toDisplay(app.transport.bpm, cur.meter);
      store.addSession({
        item: 'rudiment:' + cur.id, name: cur.name, bpm: app.transport.bpm,
        shown: disp, unit: unitFor(cur.meter).sym, rating,
        minutes: +$('lgMin').value || 0, note: $('lgNote').value.trim()
      });
      $('lgSaved').textContent = `Saved: ${cur.name} at ${unitFor(cur.meter).sym} = ${disp}, ${RATINGS[rating - 1].toLowerCase()}.`;
      $('lgNote').value = ''; rating = 0;
      [...$('lgRating').children].forEach(x => x.setAttribute('aria-checked', 'false'));
      drawBest();
    };

    app.transport.addEventListener('tempo', onTempo);
    app.transport.addEventListener('state', onState);
    addEventListener('recorded', drawSpoken);           // the words have arrived (or couldn't be fetched)
    ro = new ResizeObserver(() => drawScore()); ro.observe($('rScore'));

    drawList();
    select(rest[0] || store.ui('rudiment') || 'single-paradiddle', false);
    loop();
  },

  // #rudiments/flam-tap opens that rudiment (links from a song).
  route(rest = []) { if (rest[0]) select(rest[0], true); },

  unmount() {
    stopHere();
    app.spoken.set(false);
    removeEventListener('recorded', drawSpoken);
    cancelAnimationFrame(raf);
    ro?.disconnect();
    app.transport.removeEventListener('tempo', onTempo);
    app.transport.removeEventListener('state', onState);
  }
};

const q = id => el.querySelector('#' + id);

function select(id, userClick) {
  const r = ALL.find(x => x.id === id) || RUDIMENTS[15];
  const wasPlaying = app.pattern.playing;
  if (wasPlaying) stopHere();
  cur = r; store.ui('rudiment', r.id);
  const text = fullPattern(r);
  parsed = parse(store.ui('leftLead') ? swapHands(text) : text);
  q('rCat').textContent = r.set === 'pas' ? `PAS no. ${r.n} · ${r.cat}` : `Hybrid rudiment · Vic Firth lesson by ${r.by}`;
  q('rName').textContent = r.name;
  q('rAbout').textContent = r.about;
  q('rCheck').hidden = !r.check;
  q('rCheck').textContent = r.check ? 'Check against the video: ' + r.check : '';
  q('rSource').innerHTML = r.set === 'pas'
    ? 'Stroke patterns: the 40 PAS International Drum Rudiments. Roll rhythms follow the roll chart in your W5PR-Drums book.'
    : `Transcribed from the notation in Vic Firth's hybrid rudiment series. <a href="${r.url}" target="_blank" rel="noopener">Open the ${r.name} lesson and video</a>`;
  if (r.set !== (store.ui('rudSet') || 'pas') && !q('rSearch').value) { store.ui('rudSet', r.set); listDrawer?.(); }
  el.querySelectorAll('#rList button').forEach(b => b.setAttribute('aria-current', String(b.dataset.id === r.id)));
  app.click.meter = r.meter; store.set('meter', r.meter); app.refreshBar?.();
  if (userClick && !app.transport.running) { app.transport.setBpm(r.bpm); store.set('bpm', app.transport.bpm); }
  drawScore(); onTempo(); drawBest(); drawTrainer();
  songList(q('rSongs'), 'rudiment:' + r.id);
  if (wasPlaying) play();
  if (userClick && innerWidth < 800) q('rName').scrollIntoView({ block: 'start' });
}

function drawScore() {
  if (!cur) return;
  noteEls = renderPattern(q('rScore'), parsed, cur.meter);
}

function onTempo() {
  if (!cur) return;
  q('rUnit').textContent = unitFor(cur.meter).sym + ' =';
  q('rBpm').textContent = toDisplay(app.transport.bpm, cur.meter);
  q('rStart').textContent = `Start tempo (${toDisplay(cur.bpm, cur.meter)})`;
  q('lgHint').textContent = `At ${unitFor(cur.meter).sym} = ${toDisplay(app.transport.bpm, cur.meter)}. How clean was it?`;
  drawSpoken();
}

/* Under the checkboxes: tell you when the voice has to leave something out at this tempo. */
function drawSpoken() {
  const note = q('rSpokenNote');
  let text = '';
  if (store.settings.spokenSticking && voice.state === 'failed') {
    text = "The voice couldn't be downloaded. Check your connection, then switch it off and on again.";
  } else if (store.settings.spokenSticking && cur) {
    const plan = planWords({ ...parsed, strokes: expand(parsed.notes) }, unitFor(cur.meter).factor, app.transport.bpm);
    if (plan?.skipped) text = 'Too fast to say every stroke, so the voice leaves some out.';
    if (plan?.shortened.length) text += `${text ? ' ' : ''}No time to say "${plan.shortened.join('" or "')}", so you ${text ? 'also ' : ''}only hear which hand.`;
  }
  note.textContent = text; note.hidden = !text;
}
function onState() {
  // Stopped from the bottom bar: put the metronome back to normal.
  if (!app.transport.running) { startedHere = false; app.click.enabled = true; app.click.forceUntil = 0; }
  q('rPlay').textContent = app.pattern.playing ? 'Stop' : 'Play';
  q('rPlay').classList.toggle('on', app.pattern.playing);
}

function nudge(d) {
  const v = toDisplay(app.transport.bpm, cur.meter) + d;
  app.transport.setBpm(fromDisplay(v, cur.meter)); store.set('bpm', app.transport.bpm);
}

function play() {
  const { transport, click, pattern } = app;
  click.meter = cur.meter; app.refreshBar?.();
  const bar = click.bar;
  let start;
  if (!transport.running) {
    start = store.settings.countIn ? bar : 0;
    click.enabled = store.settings.clickWithPattern;
    click.forceUntil = start;              // count-in clicks even if Click is off
    startedHere = true;
    pattern.set(parsed, start);
    transport.start();
  } else {
    start = Math.ceil((transport.beat + 0.1) / bar) * bar; // join at the next bar line
    pattern.set(parsed, start);
  }
  pattern.onLoop = k => trainerStep(k);
  onState();
}

function stopHere() {
  if (!app?.pattern.playing) return;
  app.pattern.clear();
  app.click.enabled = true; app.click.forceUntil = 0;
  if (startedHere) app.transport.stop();
  startedHere = false;
  noteEls.forEach(n => n?.classList.remove('on'));
  q('rCount').hidden = true;
  onState();
}

/* Speed trainer: every N repeats, add M BPM until the target. */
function trainerStep(k) {
  if (!trainer.on || k === 0 || k % trainer.every) return;
  const shown = toDisplay(app.transport.bpm, cur.meter);
  if (shown >= trainer.target) return;
  app.transport.setBpm(fromDisplay(Math.min(trainer.target, shown + trainer.step), cur.meter));
}
function drawTrainer() {
  q('rTrainerState').textContent = trainer.on ? `· on: +${trainer.step} every ${trainer.every} repeats, up to ${trainer.target}` : '· off';
}

function drawBest() {
  const mine = store.data.sessions.filter(s => s.item === 'rudiment:' + cur.id);
  const clean = mine.filter(s => s.rating >= 4).sort((a, b) => b.bpm - a.bpm)[0];
  q('rBest').innerHTML = clean
    ? `Best clean: <b>${esc(clean.unit)} = ${esc(clean.shown)}</b> <span>${fmtDay(clean.at)} · ${mine.length} session${mine.length === 1 ? '' : 's'}</span>`
    : mine.length ? `${mine.length} session${mine.length === 1 ? '' : 's'} logged, none rated clean yet` : 'Not practiced yet';
}

/* Highlight the note being played, and show the count-in. */
function loop() {
  raf = requestAnimationFrame(loop);
  const p = app.pattern.playing && app.transport.running ? app.pattern.position(app.transport.beat) : null;
  const ci = q('rCount');
  if (p?.countIn) {
    const beatsLeft = Math.ceil(p.left / app.click.pulse - 1e-6);
    ci.hidden = false; ci.textContent = `Count-in… ${beatsLeft}`;
  } else ci.hidden = true;
  let on = -1;
  if (p && !p.countIn) {
    for (const n of parsed.notes) if (n.beat <= p.pos + 1e-6 && p.pos < n.beat + n.dur) { on = n.i; break; }
  }
  noteEls.forEach((n, i) => n?.classList.toggle('on', i === on));
}
