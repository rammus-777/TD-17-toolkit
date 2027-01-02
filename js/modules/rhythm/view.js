/* =====================================================================
   rhythm/view.js — the Rhythm Lab (polyrhythms)
   ---------------------------------------------------------------------
   Pick "A against B" (presets or your own, 2 to 9), hear both layers
   with different sounds, and watch them:
   - the circle: one lap = one cycle; A's notes on the outer ring, B's on
     the inner; the hand shows where you are.
   - the counting grid: the cycle cut into the smallest common slices
     (3:2 → 6 slices). Counting those slices out loud and playing on the
     marked ones is the classic way to learn any polyrhythm.

   Practice idea: play B with one limb (left hand or a foot) and A with
   another, then mute the layer you're confident with.
   ===================================================================== */

import { store, esc } from '../../core/storage.js';
import { audio, CLICKS } from '../../core/audio.js';
import { toDisplay, fromDisplay } from '../../core/metronome.js';
import { logPanel, bestText } from '../../core/practice.js';
import { lcm } from '../../core/poly.js';
import { songList } from '../finder/library.js';

const PRESETS = [[3, 2], [2, 3], [4, 3], [3, 4], [5, 4], [5, 3], [7, 4], [5, 2]];
let el, app, poly, log, raf, startedHere = false, savedClick = true, ownsClick = false;

export default {
  id: 'rhythm', title: 'Rhythm Lab',
  mount(root, a, rest = []) {
    el = root; app = a; poly = app.poly;
    const s = store.ui('poly') || {};
    if (+rest[0] && +rest[1]) Object.assign(s, { a: +rest[0], b: +rest[1] });      // #rhythm/4/3, a link from a song
    Object.assign(poly, { a: s.a || 3, b: s.b || 2, muteA: !!s.muteA, muteB: !!s.muteB, soundA: s.soundA || 'clave', soundB: s.soundB || 'woodblock' });
    const opts = sel => Object.entries(CLICKS).map(([k, c]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${c.name}</option>`).join('');
    el.innerHTML = `
      <div class="page">
        <header class="dhead"><div><p class="kicker">Rhythm Lab</p><h1 id="pTitle"></h1></div><p class="best" id="pBest"></p></header>
        <div class="presets" id="pPresets">${PRESETS.map(([x, y]) => `<button data-a="${x}" data-b="${y}">${x}:${y}</button>`).join('')}
          <label>Your own <input id="pA" type="number" min="2" max="9" aria-label="Notes in layer A"> : <input id="pB" type="number" min="2" max="9" aria-label="Beats in layer B"></label></div>
        <div class="polyviz">
          <svg id="pCircle" viewBox="-110 -110 220 220" role="img" aria-label="Polyrhythm circle"></svg>
          <div class="polyside">
            <p class="legend"><span class="la">A</span> <b id="pAn"></b> notes (outer ring) <span class="lb">B</span> <b id="pBn"></b> beats (inner ring, follows the tempo)</p>
            <div class="scroll"><table class="countgrid" id="pGrid"></table></div>
            <p class="hint" id="pSay"></p>
          </div>
        </div>
        <div class="controls">
          <button id="pPlay" class="bigplay">Play</button>
          <div class="tbox"><span class="u">♩ =</span> <b id="pBpm"></b><button id="pSlower">−5</button><button id="pFaster">+5</button></div>
          <label class="chk"><input type="checkbox" id="pMuteA"> Mute A</label>
          <label class="chk"><input type="checkbox" id="pMuteB"> Mute B</label>
          <label class="chk"><input type="checkbox" id="pCountIn"> Count-in</label>
        </div>
        <div class="trow sounds">
          <label>A sound <select id="pSoundA">${opts(poly.soundA)}</select></label>
          <label>B sound <select id="pSoundB">${opts(poly.soundB)}</select></label>
        </div>
        <section><h2>How to practice it</h2><ul class="tips">
          <li>Count the slices in the grid out loud, steadily, and clap or tap only the A row. Then only the B row. Then both, one with each hand.</li>
          <li>On the kit, put B on your hi-hat foot or kick and A on a hand. Mute B in the Toolkit once your foot holds it.</li>
          <li>Slow is fine. The goal is that both layers stay even, not that the cycle is fast.</li>
        </ul></section>
        <section class="logit" id="pLog"></section>
        <section id="pSongs"></section>
      </div>`;
    const q = id => el.querySelector('#' + id);
    q('pPresets').onclick = e => { const b = e.target.closest('button[data-a]'); if (b) setAB(+b.dataset.a, +b.dataset.b); };
    q('pA').onchange = q('pB').onchange = () => setAB(+q('pA').value, +q('pB').value);
    q('pPlay').onclick = () => (poly.on ? stop() : play());
    q('pSlower').onclick = () => nudge(-5); q('pFaster').onclick = () => nudge(5);
    q('pMuteA').checked = poly.muteA; q('pMuteB').checked = poly.muteB; q('pCountIn').checked = store.settings.countIn;
    q('pMuteA').onchange = e => { poly.muteA = e.target.checked; remember(); };
    q('pMuteB').onchange = e => { poly.muteB = e.target.checked; remember(); };
    q('pCountIn').onchange = e => store.set('countIn', e.target.checked);
    q('pSoundA').onchange = e => { poly.soundA = e.target.value; remember(); };
    q('pSoundB').onchange = e => { poly.soundB = e.target.value; remember(); };
    log = logPanel(q('pLog'), app, () => ({ item: `poly:${poly.a}:${poly.b}`, name: `Polyrhythm ${poly.a}:${poly.b}`, meter: [4, 4] }), drawBest);
    app.transport.addEventListener('tempo', onTempo);
    app.transport.addEventListener('state', onState);
    draw(); onTempo(); loop();
  },
  route(rest = []) { if (+rest[0] && +rest[1]) setAB(+rest[0], +rest[1]); },
  unmount() {
    stop(); log?.dispose(); cancelAnimationFrame(raf);
    app.transport.removeEventListener('tempo', onTempo);
    app.transport.removeEventListener('state', onState);
  }
};

const remember = () => store.ui('poly', { a: poly.a, b: poly.b, muteA: poly.muteA, muteB: poly.muteB, soundA: poly.soundA, soundB: poly.soundB });

function setAB(a, b) {
  a = Math.min(9, Math.max(2, a | 0)); b = Math.min(9, Math.max(2, b | 0));
  if (a === b) b = a === 2 ? 3 : a - 1;   // 3:3 isn't a polyrhythm
  const wasOn = poly.on; if (wasOn) stop();
  poly.a = a; poly.b = b; remember(); draw();
  if (wasOn) play();
}

function draw() {
  const { a, b } = poly, q = id => el.querySelector('#' + id);
  q('pTitle').textContent = `${a} against ${b}`;
  q('pA').value = a; q('pB').value = b; q('pAn').textContent = a; q('pBn').textContent = b;
  el.querySelectorAll('#pPresets button').forEach(x => x.setAttribute('aria-pressed', String(+x.dataset.a === a && +x.dataset.b === b)));
  // Circle
  const ring = (n, r, cls) => Array.from({ length: n }, (_, i) => {
    const ang = i / n * 2 * Math.PI - Math.PI / 2;
    return `<circle class="${cls}" data-i="${i}" cx="${(Math.cos(ang) * r).toFixed(2)}" cy="${(Math.sin(ang) * r).toFixed(2)}" r="${i ? 7 : 9}"/>`;
  }).join('');
  const poly2 = (n, r) => Array.from({ length: n }, (_, i) => { const ang = i / n * 2 * Math.PI - Math.PI / 2; return `${(Math.cos(ang) * r).toFixed(2)},${(Math.sin(ang) * r).toFixed(2)}`; }).join(' ');
  q('pCircle').innerHTML = `<circle r="92" class="track"/><circle r="58" class="track"/>
    <polygon points="${poly2(a, 92)}" class="pa"/><polygon points="${poly2(b, 58)}" class="pb"/>
    ${ring(a, 92, 'da')}${ring(b, 58, 'db')}<line id="pHand" x1="0" y1="0" x2="0" y2="-102" class="hand"/>`;
  // Counting grid
  const n = lcm(a, b);
  const row = (label, cls, every) => `<tr><th>${label}</th>${Array.from({ length: n }, (_, i) => `<td class="${i % every === 0 ? cls : ''}" data-s="${i}">${i % every === 0 ? '●' : ''}</td>`).join('')}</tr>`;
  q('pGrid').innerHTML = `<tr><th>Count</th>${Array.from({ length: n }, (_, i) => `<td class="num" data-s="${i}">${i + 1}</td>`).join('')}</tr>` +
    row('A', 'ha', n / a) + row('B', 'hb', n / b);
  q('pSay').textContent = `Count ${n} even slices per cycle. A plays on ${Array.from({ length: a }, (_, i) => i * n / a + 1).join(', ')}; B plays on ${Array.from({ length: b }, (_, i) => i * n / b + 1).join(', ')}.`;
  drawBest(); log?.refresh();
  songList(q('pSongs'), `poly:${a}:${b}`);
}

function drawBest() { el.querySelector('#pBest').innerHTML = bestText(`poly:${poly.a}:${poly.b}`); }
function onTempo() { el.querySelector('#pBpm').textContent = toDisplay(app.transport.bpm, [4, 4]); }
function nudge(d) { app.transport.setBpm(fromDisplay(toDisplay(app.transport.bpm, [4, 4]) + d, [4, 4])); store.set('bpm', app.transport.bpm); }

function play() {
  const { transport, click } = app;
  audio.ensure();
  savedClick = click.enabled; ownsClick = true;
  click.enabled = false;                       // the B layer is the click here
  poly.countIn = store.settings.countIn ? poly.b : 0;
  if (!transport.running) {
    poly.startBeat = poly.countIn; startedHere = true;
    poly.on = true; transport.start();
  } else {
    poly.countIn = 0;
    poly.startBeat = Math.ceil(transport.beat + 0.1);
    poly.on = true;
  }
  onState();
}
function stop() {
  if (!poly?.on) return;
  poly.on = false;
  app.click.enabled = savedClick; ownsClick = false;
  if (startedHere) app.transport.stop();
  startedHere = false;
  onState();
}
function onState() {
  // Stopped from the bottom bar: the transport already switched the layer
  // off; give the metronome its click back.
  if (!app.transport.running && ownsClick) { poly.on = false; startedHere = false; app.click.enabled = savedClick; ownsClick = false; }
  const b = el.querySelector('#pPlay'); if (!b) return;
  b.textContent = poly.on ? 'Stop' : 'Play'; b.classList.toggle('on', poly.on);
}

function loop() {
  raf = requestAnimationFrame(loop);
  const hand = el.querySelector('#pHand'); if (!hand) return;
  const ph = app.transport.running ? poly.phase(app.transport.beat) : null;
  const deg = ph === null ? 0 : ph * 360;
  hand.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
  hand.classList.toggle('live', ph !== null);
  const lit = (sel, n) => el.querySelectorAll(sel).forEach(c => {
    const i = +c.dataset.i, at = i / n;
    c.classList.toggle('on', ph !== null && ph >= at - 1e-6 && ph < at + Math.min(0.12, 0.5 / n));
  });
  lit('#pCircle .da', poly.a); lit('#pCircle .db', poly.b);
  const n = lcm(poly.a, poly.b), s = ph === null ? -1 : Math.floor(ph * n + 1e-6);
  el.querySelectorAll('#pGrid td').forEach(td => td.classList.toggle('now', +td.dataset.s === s));
}
