/* =====================================================================
   techniques/view.js — the Techniques/Exercises screen
   ---------------------------------------------------------------------
   Left: the list, in two groups. Techniques (suggested ones, then your
   own) and Exercises (your own), with a "+ New" button for each.
   Right: the technique or exercise, its variants (tabs), notation, playback, the
   speed ladder, sources and "find more" links, and the practice log.

   SPEED LADDER
   Each variant has rungs (e.g. 120, 130 ... 220 BPM). A rung counts as
   cleared once you've logged a session at that tempo or faster rated
   Clean or Effortless. Tapping a rung sets the tempo there, so the usual
   routine is: tap the next rung, play, log how it went.

   YOUR OWN TECHNIQUES AND EXERCISES
   "New technique" and "New exercise" open the same editor: name, notes,
   sources, and variants written by tapping cells in a drum grid. They're
   saved with the rest of your data (and included in backups).

   A technique and an exercise are the same kind of object; the only
   difference is a label on it, kind: 'exercise'. So they share one saved
   list (custom.techniques), and everything that reads that list (the
   practice log, the song finder, backups) works for both. No label means
   technique, which is what everything saved before exercises existed is.
   ===================================================================== */

import { TECHNIQUES, rungs } from './data.js';
import { parseKit, INSTRUMENTS, LANE_ORDER, stepsPerBar, stepsPerPulse, setKit } from '../../core/kit.js';
import { kitOptions } from '../../core/kits.js';
import { renderPattern } from '../../core/render.js';
import { store, esc, save } from '../../core/storage.js';
import { toDisplay, fromDisplay, unitFor } from '../../core/metronome.js';
import { makePlayer, logPanel, bestClean, bestText } from '../../core/practice.js';
import { songList } from '../finder/library.js';
import { FootDiagram, kickGap, POSE_TEXT } from './feet.js';

let el, app, player, log, ro, raf, cur, variant, parsed, noteEls = [];
let diagram = null, poseShown = '';   // foot diagram (see feet.js)
const PREVIEW_BPM = 36;              // how fast the diagram moves while stopped
const kitOf = () => store.settings.kit || 'metal';   // one kit for the whole app

// The words each kind uses on screen. `eg` is the example in an empty name box.
const KINDS = {
  technique: { one: 'technique', title: 'Technique', eg: 'e.g. Linear fills' },
  exercise: { one: 'exercise', title: 'Exercise', eg: 'e.g. Ghost note warm-up' }
};
const kindOf = t => t.kind === 'exercise' ? 'exercise' : 'technique';
// A to Z, ignoring capitals, and counting numbers as numbers ("Exercise 2" before "Exercise 10").
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

const all = () => [...TECHNIQUES, ...store.data.custom.techniques];
const itemKey = () => `technique:${cur.id}:${variant.id}`;
const searchUrl = (site, q) => site === 'yt'
  ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
  : `https://duckduckgo.com/?q=${encodeURIComponent(q)}`;

export default {
  id: 'techniques', title: 'Techniques/Exercises',
  mount(root, a, rest = []) {
    el = root; app = a;
    player = makePlayer(app, { onState: syncPlay });
    el.innerHTML = `
      <div class="split">
        <aside class="picker adds"><nav id="tList" aria-label="Techniques and exercises"></nav>
          <button id="tNew" class="newbtn">+ New technique</button>
          <button id="eNew" class="newbtn">+ New exercise</button></aside>
        <article class="detail" id="tDetail"></article>
      </div>`;
    el.querySelector('#tList').onclick = e => { const b = e.target.closest('button[data-id]'); if (b) open(b.dataset.id); };
    el.querySelector('#tNew').onclick = () => editor(null, 'technique');
    el.querySelector('#eNew').onclick = () => editor(null, 'exercise');
    open(rest[0] || store.ui('technique') || 'blast-beats', rest[1]);
    window.addEventListener('kitchange', onKit);
    loop();
  },
  // #techniques/blast-beats/bomb opens that variant (links from a song).
  route(rest = []) { if (rest[0]) open(rest[0], rest[1]); },
  unmount() { window.removeEventListener('kitchange', onKit); player.dispose(); log?.dispose(); ro?.disconnect(); cancelAnimationFrame(raf); }
};

function drawList() {
  // filter() makes a new list, so sorting it leaves the saved order alone.
  const mine = kind => store.data.custom.techniques.filter(t => kindOf(t) === kind).sort(byName);
  const btn = t => `<button data-id="${esc(t.id)}" aria-current="${cur && t.id === cur.id}">${esc(t.name)}</button>`;
  const rows = list => list.length ? list.map(btn).join('') : '<p class="hint">None yet.</p>';
  // Exercises has no "Suggested" part, because the Toolkit doesn't come with any.
  el.querySelector('#tList').innerHTML =
    `<h3>Techniques</h3><h4>Suggested</h4>${TECHNIQUES.map(btn).join('')}<h4>Yours</h4>${rows(mine('technique'))}` +
    `<h3>Exercises</h3><h4>Yours</h4>${rows(mine('exercise'))}`;
  // On a phone the list scrolls in its own box: bring the open item into sight (e.g. an exercise you've just
  // saved). Moving the box's own scrollTop, not scrollIntoView(), because that would scroll the page too.
  const box = el.querySelector('#tList'), here = box.querySelector('[aria-current=true]');
  if (here && (here.offsetTop < box.scrollTop || here.offsetTop + here.offsetHeight > box.scrollTop + box.clientHeight))
    box.scrollTop = here.offsetTop - box.clientHeight / 2;
}

function open(id, variantId) {
  player.stop();
  cur = all().find(t => t.id === id) || TECHNIQUES[0];
  store.ui('technique', cur.id);
  variant = cur.variants.find(v => v.id === (variantId || store.ui('techVariant:' + cur.id))) || cur.variants[0];
  drawList();
  const custom = !TECHNIQUES.includes(cur), word = KINDS[kindOf(cur)].one;
  const srcs = [...(cur.sources || []), ...(variant.sources || [])].filter((x, n, all) => all.findIndex(y => y.url === x.url) === n);
  el.querySelector('#tDetail').innerHTML = `
    <header class="dhead">
      <div><p class="kicker">${custom ? `Your ${word}` : 'Suggested technique'}</p><h1>${esc(cur.name)}</h1></div>
      <p class="best" id="tBest"></p>
    </header>
    <p class="about">${esc(cur.about || '')}</p>
    ${cur.setup?.length ? `<details class="setup"><summary>Setup before you start</summary><ul class="tips">${cur.setup.map(t => `<li>${esc(t)}</li>`).join('')}</ul></details>` : ''}
    <div class="tabs" role="tablist">${cur.variants.map(v => `<button role="tab" data-v="${esc(v.id)}" aria-selected="${v === variant}">${esc(v.name)}</button>`).join('')}</div>
    <p class="about">${esc(variant.about || '')}</p>
    ${variant.note ? `<p class="check">${esc(variant.note)}</p>` : ''}
    <div class="paper"><div id="tScore" class="score"></div><p class="countin" id="tCount" hidden></p></div>
    <div class="controls">
      <button id="tPlay" class="bigplay">Play</button>
      <div class="tbox"><span id="tUnit"></span> <b id="tBpm"></b>
        <button id="tSlower" aria-label="5 slower">−5</button><button id="tFaster" aria-label="5 faster">+5</button></div>
      <label class="chk"><input type="checkbox" id="tClick"> Click</label>
      <label class="chk"><input type="checkbox" id="tCountIn"> Count-in</label>
      <label class="kitpick">Sounds <select id="tKit">${kitOptions(kitOf())}</select></label>
    </div>
    ${variant.foot ? `<section class="feet"><h2>Foot position</h2>
      <div class="footgrid"><div id="tFoot" class="footbox"></div>
        <div><p class="hint" id="tMode">Slow preview. Press Play and it follows the pattern.</p>
          <ul class="poselist" id="tPoses">${[...new Set(variant.foot.poses)].map(k => `<li data-pose="${k}"><b>${POSE_TEXT[k][0]}</b> ${esc(POSE_TEXT[k][1])}</li>`).join('')}</ul>
          ${variant.steps?.length ? `<ol class="steps">${variant.steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
          <p class="hint" id="tGap"></p></div></div></section>` : ''}
    <section class="ladder"><h2>Speed ladder</h2><p class="hint">Tap a rung to set the tempo. A rung is cleared when you log it as Clean or Effortless.</p><div id="tRungs" class="rungs"></div></section>
    <section class="logit" id="tLog"></section>
    <section id="tSongs"></section>
    ${cur.tips?.length ? `<section><h2>Tips</h2><ul class="tips">${cur.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
    <section class="refs"><h2>Learn more</h2>
      ${srcs.length ? `<ul>${srcs.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a></li>`).join('')}</ul>` : '<p class="hint">No sources added.</p>'}
      <div class="trow">
        <a class="btnlink" target="_blank" rel="noopener" href="${searchUrl('yt', variant.name + ' drum lesson')}">Find videos: ${esc(variant.name)}</a>
        <a class="btnlink" target="_blank" rel="noopener" href="${searchUrl('web', variant.name + ' drums how to')}">Search the web</a>
      </div>
    </section>
    ${custom ? `<div class="trow"><button id="tEdit">Edit ${word}</button><button id="tDel" class="danger">Delete ${word}</button></div>` : ''}`;
  const q = id => el.querySelector('#' + id);
  el.querySelector('.tabs').onclick = e => { const b = e.target.closest('button[data-v]'); if (b) { store.ui('techVariant:' + cur.id, b.dataset.v); open(cur.id, b.dataset.v); } };
  q('tPlay').onclick = () => player.playing ? player.stop() : player.play(parsed, variant.meter);
  q('tSlower').onclick = () => nudge(-5);
  q('tFaster').onclick = () => nudge(5);
  q('tClick').checked = store.settings.clickWithPattern;
  q('tCountIn').checked = store.settings.countIn;
  q('tClick').onchange = e => { store.set('clickWithPattern', e.target.checked); if (player.playing) app.click.enabled = e.target.checked; };
  q('tCountIn').onchange = e => store.set('countIn', e.target.checked);
  q('tKit').onchange = e => setKit(e.target.value);
  q('tRungs').onclick = e => { const b = e.target.closest('button[data-bpm]'); if (b) { app.transport.setBpm(fromDisplay(+b.dataset.bpm, variant.meter)); store.set('bpm', app.transport.bpm); } };
  if (custom) {
    q('tEdit').onclick = () => editor(cur);
    q('tDel').onclick = () => {
      if (q('tDel').dataset.armed !== '1') { q('tDel').dataset.armed = '1'; q('tDel').textContent = 'Tap again to delete (sessions stay in your log)'; return; }
      store.data.custom.techniques = store.data.custom.techniques.filter(t => t.id !== cur.id); save();
      open('blast-beats');
    };
  }
  log?.dispose();
  log = logPanel(q('tLog'), app, () => ({ item: itemKey(), name: `${cur.name}: ${variant.name}`, meter: variant.meter }), drawProgress);

  songList(q('tSongs'), itemKey());

  parsed = parseKit(variant, kitOf());
  diagram = variant.foot ? new FootDiagram(q('tFoot'), variant.foot, parsed) : null;
  poseShown = '';
  app.click.meter = variant.meter; app.refreshBar?.();
  ro?.disconnect(); ro = new ResizeObserver(drawScore); ro.observe(q('tScore'));
  drawScore(); onTempo(); drawProgress(); syncPlay();
  app.transport.removeEventListener('tempo', onTempo); app.transport.addEventListener('tempo', onTempo);
}

// The kit changed (here or in the bottom bar). Same notes, new sounds:
// swap them in without restarting. The bar's listener saves the setting.
function onKit(e) {
  const k = el.querySelector('#tKit'); if (k) k.value = e.detail;
  if (!variant || !parsed) return;
  parsed = parseKit(variant, e.detail);
  if (player.playing) app.pattern.strokes = parsed.strokes;
}

function drawScore() { const box = el.querySelector('#tScore'); if (box) noteEls = renderPattern(box, parsed, variant.meter); }

function onTempo() {
  const t = el.querySelector('#tBpm'); if (!t) return;
  el.querySelector('#tUnit').textContent = unitFor(variant.meter).sym + ' =';
  t.textContent = toDisplay(app.transport.bpm, variant.meter);
  drawRungs();
  const gapEl = el.querySelector('#tGap'), g = variant.foot && kickGap(parsed);
  if (gapEl && g) {
    const ms = Math.round(g * 60000 / app.transport.bpm);
    gapEl.textContent = `At this tempo your kick notes are ${ms} ms apart. On the TD-17, the kick's Mask Time must be shorter than that or notes will be dropped.`;
    gapEl.classList.toggle('warn', ms < 40);
  }
}
function nudge(d) {
  app.transport.setBpm(fromDisplay(toDisplay(app.transport.bpm, variant.meter) + d, variant.meter));
  store.set('bpm', app.transport.bpm);
}
function drawProgress() { el.querySelector('#tBest').innerHTML = bestText(itemKey()); drawRungs(); }
function drawRungs() {
  const box = el.querySelector('#tRungs'); if (!box) return;
  const best = bestClean(itemKey()).clean;
  const top = best ? +best.shown : 0;
  const now = toDisplay(app.transport.bpm, variant.meter);
  const list = rungs(variant.ladder || [80, 200, 10]);
  const next = list.find(v => v > top);
  box.innerHTML = list.map(v => `<button data-bpm="${v}" class="${v <= top ? 'done' : v === next ? 'next' : ''}" aria-pressed="${v === now}">${v}</button>`).join('');
}
function syncPlay() {
  const b = el.querySelector('#tPlay'); if (!b) return;
  b.textContent = player.playing ? 'Stop' : 'Play'; b.classList.toggle('on', player.playing);
  if (!player.playing) { noteEls.forEach(n => n?.classList.remove('on')); const c = el.querySelector('#tCount'); if (c) c.hidden = true; }
}
function loop() {
  raf = requestAnimationFrame(loop);
  if (!parsed || !el.querySelector('#tScore')) return;
  const w = player.where(parsed.notes);
  const c = el.querySelector('#tCount');
  if (c) { c.hidden = !w.countIn; if (w.countIn) c.textContent = `Count-in… ${w.countIn}`; }
  noteEls.forEach((n, i) => n?.classList.toggle('on', i === w.on));
  if (variant.foot) drawFoot(w);
}

/* The foot diagram. Playing: follow the pattern's position (held at the
   start during the count-in). Stopped: run the same motion slowly. The
   pose list only changes a highlight, so the text never moves. */
function drawFoot(w) {
  if (!diagram || !el.querySelector('#tFoot')) return;
  let b;
  if (player.playing) {
    const tr = app.transport, pl = app.pattern;
    b = w.countIn || !pl.playing || tr.beat < pl.startBeat ? 0 : tr.beat - pl.startBeat;
  } else b = performance.now() / 1000 * PREVIEW_BPM / 60;
  const hit = diagram.draw(b);
  const key = hit ? hit.pose : '';
  if (key !== poseShown) {
    poseShown = key;
    el.querySelectorAll('#tPoses li').forEach(li => li.classList.toggle('on', li.dataset.pose === key));
  }
  const mode = el.querySelector('#tMode');
  const text = player.playing ? 'Following the pattern.' : 'Slow preview. Press Play and it follows the pattern.';
  if (mode.textContent !== text) mode.textContent = text;
}

/* ---------------- editor for your own techniques and exercises ---------------- */
const METERS = ['4/4', '3/4', '2/4', '6/8', '12/8', '5/4', '7/8'];
const GRIDS = [['8', '8th notes'], ['16', '16th notes'], ['16t', '16th triplets'], ['32', '32nd notes']];
const CYCLE = { '.': 'x', x: 'X', X: 'g', g: '.' };

// t: the one to edit, or null for a new one of this kind.
function editor(t, kind = kindOf(t)) {
  player.stop(); ro?.disconnect(); noteEls = [];
  const draft = t ? JSON.parse(JSON.stringify(t)) : {
    id: 'my-' + Date.now().toString(36), kind, name: '', about: '', tips: [], sources: [],
    variants: [blankVariant('Basic')]
  };
  let vi = 0;
  const box = el.querySelector('#tDetail');
  const render = () => {
    const v = draft.variants[vi];
    const steps = stepsPerBar(v.meter, v.grid) * (v.bars || 1);
    const words = KINDS[kindOf(draft)];
    const used = LANE_ORDER.filter(k => v.lanes[k] !== undefined);
    box.innerHTML = `
      <h1>${t ? 'Edit' : 'New'} ${words.one}</h1>
      <div class="form">
        <label>Type <select id="eKind">${Object.keys(KINDS).map(k => `<option value="${k}" ${k === kindOf(draft) ? 'selected' : ''}>${KINDS[k].title}</option>`).join('')}</select></label>
        <label>Name <input id="eName" type="text" value="${esc(draft.name)}" placeholder="${words.eg}"></label>
        <label>What it is <textarea id="eAbout" rows="2">${esc(draft.about)}</textarea></label>
        <label>Sources, one per line as "label | link" <textarea id="eSrc" rows="2" placeholder="Drumeo lesson | https://...">${esc((draft.sources || []).map(s => `${s.label} | ${s.url}`).join('\n'))}</textarea></label>
      </div>
      <h2>Variants</h2>
      <div class="tabs">${draft.variants.map((x, i) => `<button data-i="${i}" aria-selected="${i === vi}">${esc(x.name || 'Untitled')}</button>`).join('')}<button id="eAddV">+ Variant</button></div>
      <div class="form">
        <div class="trow">
          <label>Variant name <input id="vName" type="text" value="${esc(v.name)}"></label>
          <label>Meter <select id="vMeter">${METERS.map(m => `<option ${m === v.meter.join('/') ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
          <label>Grid <select id="vGrid">${GRIDS.map(([g, l]) => `<option value="${g}" ${g === v.grid ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Bars <select id="vBars">${[1, 2].map(b => `<option ${b === (v.bars || 1) ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
        </div>
        <fieldset class="lanes"><legend>Instruments</legend>${LANE_ORDER.filter(k => k !== 'cymbal').map(k => `<label class="chk"><input type="checkbox" data-lane="${k}" ${used.includes(k) ? 'checked' : ''}> ${INSTRUMENTS[k].name}</label>`).join('')}</fieldset>
        <p class="hint">Tap a cell: hit → accent → ghost → off.</p>
        <div class="scroll"><table class="grid"><tbody>
          ${used.map(k => `<tr><th>${INSTRUMENTS[k].name}</th>${Array.from({ length: steps }, (_, i) => {
            const c = (v.lanes[k] || '')[i] || '.';
            const beat = i % stepsPerPulse(v.meter, v.grid) === 0;
            return `<td><button data-k="${k}" data-i="${i}" class="c${c === '.' ? '' : c === 'X' ? ' acc' : c === 'g' ? ' gho' : ' hit'}${beat ? ' beat' : ''}" aria-label="${INSTRUMENTS[k].name} step ${i + 1}">${c === 'X' ? '>' : c === 'g' ? '(·)' : c === 'x' ? '●' : ''}</button></td>`;
          }).join('')}</tr>`).join('')}
        </tbody></table></div>
        <label>Sticking (optional, one letter per step, space for none) <input id="vHands" type="text" value="${esc(v.hands || '')}" placeholder="RLRLRLRL"></label>
        <div class="trow">
          <label>Ladder from <input id="vL0" type="number" value="${v.ladder[0]}"></label>
          <label>to <input id="vL1" type="number" value="${v.ladder[1]}"></label>
          <label>step <input id="vL2" type="number" value="${v.ladder[2]}"></label>
          ${draft.variants.length > 1 ? '<button id="eDelV" class="danger">Remove variant</button>' : ''}
        </div>
      </div>
      <p class="saved" id="eMsg" role="status"></p>
      <div class="trow"><button id="eSave" class="primary">Save ${words.one}</button><button id="eCancel">Cancel</button></div>`;
    const q = s => box.querySelector(s);
    const keepText = () => {
      draft.name = q('#eName').value.trim(); draft.about = q('#eAbout').value.trim();
      draft.sources = q('#eSrc').value.split('\n').map(l => l.split('|').map(s => s.trim())).filter(([l, u]) => l && /^https?:\/\//.test(u || '')).map(([label, url]) => ({ label, url }));
      v.name = q('#vName').value.trim() || 'Untitled'; v.hands = q('#vHands').value;
      v.ladder = [+q('#vL0').value || 60, +q('#vL1').value || 200, Math.max(1, +q('#vL2').value || 10)];
    };
    const resize = () => { const n = stepsPerBar(v.meter, v.grid) * (v.bars || 1); for (const k in v.lanes) v.lanes[k] = (v.lanes[k] + '.'.repeat(n)).slice(0, n); };
    // Changing the type moves it to the other group. Its id stays the same, so its logged sessions stay with it.
    q('#eKind').onchange = e => { keepText(); draft.kind = e.target.value; render(); };
    q('.tabs').onclick = e => { const b = e.target.closest('button[data-i]'); if (b) { keepText(); vi = +b.dataset.i; render(); } };
    q('#eAddV').onclick = () => { keepText(); draft.variants.push(blankVariant('Variant ' + (draft.variants.length + 1))); vi = draft.variants.length - 1; render(); };
    if (q('#eDelV')) q('#eDelV').onclick = () => { draft.variants.splice(vi, 1); vi = 0; render(); };
    q('#vMeter').onchange = e => { keepText(); v.meter = e.target.value.split('/').map(Number); resize(); render(); };
    q('#vGrid').onchange = e => { keepText(); v.grid = e.target.value; resize(); render(); };
    q('#vBars').onchange = e => { keepText(); v.bars = +e.target.value; resize(); render(); };
    q('.lanes').onchange = e => { const k = e.target.dataset.lane; if (!k) return; keepText();
      if (e.target.checked) v.lanes[k] = '.'.repeat(stepsPerBar(v.meter, v.grid) * (v.bars || 1)); else delete v.lanes[k]; render(); };
    q('.grid').onclick = e => { const b = e.target.closest('button[data-k]'); if (!b) return; keepText();
      const s = v.lanes[b.dataset.k].split(''); s[+b.dataset.i] = CYCLE[s[+b.dataset.i]] || 'x'; v.lanes[b.dataset.k] = s.join(''); render(); };
    q('#eCancel').onclick = () => open(t ? t.id : cur.id);
    q('#eSave').onclick = () => {
      keepText();
      if (!draft.name) { q('#eMsg').textContent = `Give the ${words.one} a name.`; return; }
      if (draft.variants.some(x => !Object.values(x.lanes).some(l => /[xXg]/.test(l)))) { q('#eMsg').textContent = 'Every variant needs at least one note.'; return; }
      draft.variants.forEach((x, i) => { x.id = x.id || 'v' + i; });
      const list = store.data.custom.techniques, i = list.findIndex(x => x.id === draft.id);
      if (i >= 0) list[i] = draft; else list.push(draft);
      save();
      open(draft.id);
    };
  };
  render();
}

function blankVariant(name) {
  return { id: 'v' + Date.now().toString(36), name, meter: [4, 4], grid: '16', bars: 1, ladder: [80, 200, 10],
    lanes: { hihat: 'x.x.x.x.x.x.x.x.', snare: '....x.......x...', kick: 'x.......x.......' }, hands: '' };
}
