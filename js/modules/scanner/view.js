/* =====================================================================
   scanner/view.js — the Scanner section
   ---------------------------------------------------------------------
     #scanner        your scanned charts, and "New scan"
     #scanner/<id>   one chart: its photos, then the notes read from them

   THE STEPS
   1. You choose photos of the pages, in order, or a PDF (pdf.js turns its
      pages into pictures).
   2. scan.worker.js reads each one (staves.js finds the lines of music,
      the model and read.js read them).
   3. chart.js turns that into a drum part, using the chart's legend (which
      drum each symbol means), its repeat signs and its written instructions.
      You can change all of those at any time.
   4. The drum-part editor from Songs (songs/drumedit.js) shows it, with the
      matching piece of your photo right above, so mistakes are easy to spot
      and fix.

   Everything stays in this browser. Photos of books are copyrighted, so they're
   never uploaded anywhere.
   ===================================================================== */

import { store, esc, save, fmtDay } from '../../core/storage.js';
import { media, newId } from '../../core/media.js';
import { KIT_SOUNDS, PERC_SOUNDS, INSTRUMENTS } from '../../core/kit.js';
import { DrumPanel } from '../songs/drumedit.js';
import { newSong, attachAudio } from '../songs/create.js';
import { hear, soundOf } from '../songs/hear.js';
import { detectTempo } from '../../core/bpm.js';
import { RATE } from '../../core/audiofile.js';
import { FinderPanel } from '../finder/panel.js';
import { barsOf, shiftMeters, shiftTempos, gridFor } from '../../core/meters.js';
import { ChartPlayer } from './chartplayer.js';
import * as chart from './chart.js';
import { isPdf, pdfPages } from './pdf.js';
import { RoadPanel } from './roadpanel.js';
import { hasSigns, againMatters, routeText } from './road.js';
import { lineUp, GOOD } from './align.js';

const METERS = ['4/4', '3/4', '2/4', '5/4', '6/8', '12/8', '9/8', '7/8', '5/8', '2/2'];
const MAX_SIDE = 3400;            // bigger photos are shrunk to this: enough detail, far less work
// printed: the bars as they are on the page. bars: the same in playing order, so a repeated bar is in it twice.
let el, app, scan = null, panel = null, player = null, road = null, printed = [], order = [], bars = [], lines = [], worker = null, urls = [], visit = 0, fitted = null, ear = null;      // ear: the transcriber while it listens to a song. fitted: where the chart was found in a song (see findFit)
const q = s => el.querySelector(s);
const url = blob => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

function leave() {
  visit++;
  panel?.dispose(); panel = null; player?.dispose(); player = null;
  worker?.terminate(); worker = null; ear?.stop(); ear = null;
  urls.forEach(u => URL.revokeObjectURL(u)); urls = []; lines = []; bars = []; printed = []; order = []; road = null; fitted = null; scan = null; if (app) app.onSpace = null;
}

/* ---------- the list ---------- */

function listScreen() {
  const scans = [...store.data.scans].sort((a, b) => b.created - a.created);
  el.innerHTML = `
    <div class="page scanner">
      <h1>Scanner</h1>
      <p>Turns photos or PDFs of printed drum music into notation you can play, loop and correct. It reads standard and handwritten-style ("jazz") music fonts.</p>
      <section class="card">
        <h2>New scan</h2>
        <div class="trow">
          <label class="grow">Name <input type="text" id="scTitle" placeholder="e.g. the song or exercise" maxlength="80"></label>
          <label>PDF pages <input type="text" id="scWhich" placeholder="all, or 3-6" size="10" maxlength="60"></label>
          <label class="filebtn primary">Choose photos or a PDF <input type="file" id="scFiles" accept="image/*,application/pdf,.pdf" multiple hidden></label>
        </div>
        <ul class="tips">
          <li>One photo per page, chosen in reading order. You can reorder them afterward.</li>
          <li>A PDF is easiest to read, if you have one. From a long one, type the pages you want first.</li>
          <li>For photos, flat, sharp and evenly lit works best. Fill the picture with the page.</li>
          <li>Repeats, endings, D.S. and coda are followed. Written instructions such as "half open hi-hat" are read from PDFs, but not from photos.</li>
          <li>It reads music on a five-line staff. Handwriting and one- or two-line percussion staves don't work yet. Guitar tablature is skipped.</li>
        </ul>
        <p class="warn" id="scMsg" role="status"></p>
      </section>
      <section>
        <h2>Your charts</h2>
        ${scans.length ? `<ul class="songlist">${scans.map(s => `<li><a href="#scanner/${s.id}"><b>${esc(s.title)}</b>
          <span class="meta">${s.pages.length} page${s.pages.length === 1 ? '' : 's'}${s.bars ? ` · ${s.bars} bars` : ' · not read yet'} · ${fmtDay(s.created)}</span></a></li>`).join('')}</ul>`
        : '<p class="hint">Nothing scanned yet.</p>'}
        <p class="hint">Photos and charts stay in this browser. Your backup file lists them but doesn't contain the photos or the notes.</p>
      </section>
    </div>`;
  q('#scFiles').onchange = async e => {
    const files = [...e.target.files]; if (!files.length) return;
    const s = { id: 'sc' + newId(), title: q('#scTitle').value.trim() || files[0].name.replace(/\.[^.]+$/, ''), created: Date.now(), meter: [4, 4], pages: [], legend: {} };
    try { await addPages(s, files, q('#scWhich').value, q('#scMsg')); store.data.scans.push(s); save(); location.hash = `#scanner/${s.id}`; }
    catch (err) { e.target.value = ''; media.delPrefix(`${s.id}:`); q('#scMsg').textContent = `Couldn't add that: ${err.message}.`; }
  };
}
/** Photos and PDFs → pages of this scan. `which`: the PDF pages wanted, as typed. `msg`: where to say what's happening. */
async function addPages(s, files, which, msg) {
  await media.persist();
  const my = visit, add = [];
  for (const f of files) {
    const list = isPdf(f) ? await pdfPages(f, which, (i, n) => { if (my === visit) msg.textContent = `Opening page ${i} of ${n}…`; }) : [{ name: f.name, blob: f, text: null }];
    add.push(...list);
  }
  // Only once everything has opened, so a bad file doesn't leave half a scan.
  for (const { name, blob, text } of add) { const id = newId(); await media.put(`${s.id}:photo:${id}`, blob); if (text?.length) await media.put(`${s.id}:text:${id}`, text); s.pages.push({ id, name, rot: 0 }); }
  if (my === visit) msg.textContent = '';
}

/* ---------- one chart ---------- */

async function openScan(id) {
  const s = store.data.scans.find(x => x.id === id); if (!s) { location.hash = '#scanner'; return; }
  scan = s; const my = visit;
  el.innerHTML = `
    <div class="page scanner">
      <p class="crumb"><a href="#scanner">← Scanner</a></p>
      <h1>${esc(s.title)}</h1>
      <p class="warn" id="scMsg" role="status"></p>
      <section id="scWork" hidden><progress id="scProg" max="1" value="0"></progress> <p class="hint" id="scProgText"></p><button id="scStop">Cancel</button></section>
      <div id="scResult"></div>
      <section id="scRoad" class="road" hidden></section>
      <section class="drums" id="scDrums" hidden></section>
      <section class="finder" id="scFinder" hidden></section>
      <section id="scAfter" hidden></section>
      <section id="scPages"></section>
    </div>`;
  const [read, score] = await Promise.all([media.get(`${s.id}:read`), media.get(`${s.id}:drums`)]);
  if (my !== visit) return;
  await drawPages(s, !read);
  if (read && score) showChart(s, read, score);
}

async function drawPages(s, open) {
  const my = visit, photos = await Promise.all(s.pages.map(p => media.get(`${s.id}:photo:${p.id}`)));
  if (my !== visit) return;
  const box = q('#scPages');
  box.innerHTML = `<details ${open ? 'open' : ''}><summary><h2>Pages</h2></summary>
    <ol class="scpages">${s.pages.map((p, i) => `<li data-i="${i}">
      <div class="thumb">${photos[i] ? `<img alt="Page ${i + 1}" style="transform:rotate(${p.rot}deg)" src="${url(photos[i])}">` : '<span class="hint">Photo missing</span>'}</div>
      <b>Page ${i + 1}</b>
      <div class="trow"><button data-a="up" ${i ? '' : 'disabled'} aria-label="Move page ${i + 1} earlier">▲</button><button data-a="down" ${i < s.pages.length - 1 ? '' : 'disabled'} aria-label="Move page ${i + 1} later">▼</button>
        <button data-a="turn" aria-label="Turn page ${i + 1}">⟳ Turn</button><button data-a="del" aria-label="Remove page ${i + 1}">✕</button></div></li>`).join('')}</ol>
    <div class="trow">
      <label>Time signature <select id="scMeter">${METERS.map(m => `<option ${m === s.meter.join('/') ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>PDF pages <input type="text" id="scWhich" placeholder="all, or 3-6" size="10" maxlength="60"></label>
      <label class="filebtn">Add pages <input type="file" id="scMore" accept="image/*,application/pdf,.pdf" multiple hidden></label>
      <button id="scRead" class="primary" ${s.pages.length ? '' : 'disabled'}>${s.bars ? 'Read the pages again' : 'Read the music'}</button>
    </div>
    <p class="hint">If the page prints its own time signature, that one is used instead. Reading takes a few seconds per page (longer on a phone).</p>
    <div class="trow"><button id="scRename">Rename</button><button id="scDel" class="danger">Delete this scan</button></div>
  </details>`;
  box.querySelector('ol').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const i = +b.closest('li').dataset.i, a = b.dataset.a, p = s.pages[i];
    if (a === 'up' || a === 'down') { s.pages.splice(i, 1); s.pages.splice(i + (a === 'up' ? -1 : 1), 0, p); }
    else if (a === 'turn') p.rot = (p.rot + 90) % 360;
    else if (b.dataset.armed) { s.pages.splice(i, 1); media.del(`${s.id}:photo:${p.id}`); media.del(`${s.id}:text:${p.id}`); }
    else { b.dataset.armed = '1'; b.textContent = 'Tap again to remove'; return; }
    save(); drawPages(s, true);
  };
  q('#scMeter').onchange = e => { s.meter = e.target.value.split('/').map(Number); save(); };
  q('#scMore').onchange = async e => {
    const my = visit;
    try { await addPages(s, [...e.target.files], q('#scWhich').value, q('#scMsg')); save(); if (my === visit) drawPages(s, true); }
    catch (err) { if (my === visit) { e.target.value = ''; q('#scMsg').textContent = `Couldn't add that: ${err.message}.`; } }
  };
  const twice = (b, text, fn) => { b.onclick = () => { if (b.dataset.armed) fn(); else { b.dataset.armed = '1'; b.textContent = text; } }; };
  if (s.bars) twice(q('#scRead'), 'Tap again: replaces the notes, edits included', () => readAll(s)); else q('#scRead').onclick = () => readAll(s);
  twice(q('#scDel'), 'Tap again to delete the photos and notes', async () => {
    leave(); await media.delPrefix(`${s.id}:`); store.data.scans.splice(store.data.scans.indexOf(s), 1); save(); location.hash = '#scanner';
  });
  q('#scRename').onclick = () => {
    const h = q('h1'); h.innerHTML = `<input type="text" aria-label="Name" maxlength="80" value="${esc(s.title)}">`; const i = h.firstChild; i.focus();
    i.onchange = i.onblur = () => { s.title = i.value.trim() || s.title; save(); h.textContent = s.title; };
  };
}

/** A photo → brightness, one byte per pixel, turned the right way up. */
async function grayOf(blob, rot) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k), side = rot % 180 !== 0;
  const c = document.createElement('canvas'); c.width = side ? h : w; c.height = side ? w : h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);          // see-through pictures: paper, not black
  x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 180); x.drawImage(bmp, -w / 2, -h / 2, w, h); bmp.close();
  const d = x.getImageData(0, 0, c.width, c.height).data, gray = new Uint8Array(c.width * c.height);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { gray, w: c.width, h: c.height, scale: k };
}

async function readAll(s) {
  const my = visit, msg = q('#scMsg'), work = q('#scWork'), pages = [];
  msg.textContent = ''; work.hidden = false; q('#scRead').disabled = true;
  panel?.dispose(); panel = null; player?.dispose(); player = null; road = null; q('#scDrums').hidden = q('#scAfter').hidden = q('#scFinder').hidden = q('#scRoad').hidden = true; q('#scResult').innerHTML = '';
  const show = (i, done, text) => { q('#scProg').value = (i + done) / s.pages.length; q('#scProgText').textContent = s.pages.length > 1 ? `Page ${i + 1} of ${s.pages.length}: ${text}` : text; };
  let stop = false, tabs = 0, count = 0, meter = s.meter; const rules = [], said = {};     // a time signature also carries over to the next page
  try {
    worker = new Worker(new URL('./scan.worker.js', import.meta.url), { type: 'module' });
    const cancelled = new Promise((_, no) => { q('#scStop').onclick = () => { stop = true; worker?.terminate(); no(new Error('stopped')); }; });
    work.scrollIntoView({ block: 'nearest' });
    for (const [i, p] of s.pages.entries()) {
      show(i, 0, 'opening it…');
      const g = await grayOf(await media.get(`${s.id}:photo:${p.id}`), p.rot);
      // The words of a PDF page, if its picture is still the way it was made.
      const text = p.rot ? [] : (await media.get(`${s.id}:text:${p.id}`) || []).map(t => ({ ...t, x: t.x * g.scale, y: t.y * g.scale, w: t.w * g.scale, h: t.h * g.scale }));
      const res = await Promise.race([cancelled, new Promise((ok, no) => {
        worker.onmessage = e => { const m = e.data; if (m.type === 'progress') { if (my === visit) show(i, m.done, m.text); } else if (m.type === 'result') { meter = m.meter; tabs += m.tabs;
          // Bars were counted from the top of this page. Count them from the start of the chart instead.
          for (const r of m.rules) rules.push({ ...r, bar: r.bar + count }); for (const i in m.marks) said[+i + count] = m.marks[i];
          count += m.lines.reduce((t, l) => t + l.bars.length, 0); ok(m.lines); } else no(new Error(m.message)); };
        worker.onerror = e => no(new Error(e.message || 'the scanner stopped unexpectedly'));
        worker.postMessage({ ...g, text, meter }, [g.gray.buffer]);
      })]);
      if (my !== visit) return;
      pages.push(res);
    }
    const all = chart.listBars(pages.map(p => p.map(l => l.bars)));
    if (!all.length && tabs) throw new Error('this looks like guitar tablature with no other music on the page');
    if (!all.length) throw new Error('no drum music was found. Is the page the right way up? You can turn it under Pages');
    s.bars = all.length; s.checked = []; s.tabs = tabs;
    const marks = chart.marksOf(all, said);
    const score = chart.toScore(all, { legend: { ...chart.guessLegend(all), ...s.legend }, ghosts: chart.plainIsGhost(all), rules, marks, follow: hasSigns(marks), again: true });
    await media.put(`${s.id}:read`, pages); await media.put(`${s.id}:drums`, score); save();
    await drawPages(s, false); showChart(s, pages, score);
  } catch (err) { if (my === visit && !stop) msg.textContent = `Couldn't read it: ${err.message}.`; }
  finally { worker?.terminate(); worker = null; if (my === visit) { work.hidden = true; const b = q('#scRead'); if (b) b.disabled = false; } }
}

/* ---------- the result ---------- */

async function showChart(s, pages, score) {
  const my = visit;
  printed = chart.listBars(pages.map(p => p.map(l => l.bars)));
  // A chart from before repeats and instructions existed: leave it as it was, with the signs switched off.
  score.chart ||= { legend: { ...s.legend }, ghosts: !!s.ghosts, rules: [], marks: chart.marksOf(printed), follow: false, again: true, old: true };
  reorder(score);
  lines = await Promise.all(pages.map(p => Promise.all(p.map(async l => ({ ...l, img: await createImageBitmap(l.png) })))));
  if (my !== visit) return;
  player = new ChartPlayer(app, score);
  app.onSpace = () => { panel?.togglePlay(); return true; };
  q('#scDrums').hidden = q('#scAfter').hidden = q('#scRoad').hidden = false;
  drawChecks(s);
  const finder = new FinderPanel(q('#scFinder'), { song: s, scan: true, go: (a, b) => {
    const t = x => player.beat.grid.secAt(x);
    player.setLoop(true, t(Math.max(0, a)), t(Math.min(b, player.end))); player.seek(t(Math.max(0, a)));
    panel.showBeats(a); q('#dLoopBars').checked = true;
    q('#scDrums').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } });
  panel = new DrumPanel(q('#scDrums'), { song: s, app, player, scan: true, onScore: sc => finder.setScore(sc), onChange: save,
    barLabel, barNumber: i => order[i] ? order[i].i + (s.first ?? 1) : i + (s.first ?? 1),
    // A bar that comes back is edited once, for all the times it's played. (Not if the chart itself was changed: that isn't an edit of one bar.)
    afterEdit: json => { const before = JSON.parse(json), sc = panel.score; if (s.echo !== false && sc.chart.follow && JSON.stringify(before.chart) === JSON.stringify(sc.chart)) chart.echo(before, sc, order); },
    onDraw: (a, b) => {
      const sc = panel?.score || score; sc.chart ||= score.chart;
      // Undo can bring back another set of repeats or sounds, so look at the score each time.
      if (reorder(sc)) { road?.refresh(); drawChecks(s); drawAfter(s, sc); }
      player.setScore(sc); drawPhoto(a, b);
    } });
  road = new RoadPanel(q('#scRoad'), { count: printed.length, get: () => (panel.score || score).chart, one: () => s.first ?? 1,
    sounds: () => [...new Set(chart.symbolsUsed(printed).map(u => { const c = (panel.score || score).chart, [p, t] = u.key.split(':'); return c.legend[u.key] || chart.usual(+p, t); }))],
    hear: k => panel.audition(k), go: i => goTo(s, i), set: change });
  drawAfter(s, score);
}
/** Change something about how the chart is played (see chart.js). One step for Undo. */
function change(x) { if (player.playing) player.pause(); panel.edit(() => chart.remake(panel.score, printed, x)); }
/** Work out the playing order again. Says whether the chart was changed since the last time. */
let lastChart = '';
function reorder(score) {
  const now = JSON.stringify(score.chart), is = now !== lastChart || !order.length; lastChart = now;
  if (is) { order = chart.playOrder(printed, score.chart); bars = order.map(o => printed[o.i]); }
  return is;
}
/** "Bars 18–21, 2nd time" */
function barLabel(from, to) {
  const one = scan.first ?? 1, here = order.slice(from, to); if (!here.length) return `Bar ${from + one}`;
  const runs = []; for (const o of here) { const r = runs[runs.length - 1]; if (r && o.i === r[1] + 1) r[1] = o.i; else runs.push([o.i, o.i]); }
  const name = runs.map(([a, b]) => a === b ? a + one : `${a + one}–${b + one}`).join(', '), pass = here[0].pass;
  return `Bar${here.length === 1 ? '' : 's'} ${name}${pass > 1 ? ` (${['', '', '2nd', '3rd'][pass] || `${pass}th`} time)` : ''}${order.length > printed.length ? ` · ${from + 1} of ${order.length}` : ''}`;
}
/** Show a printed bar, the first time it's played. */
function goTo(s, i) {
  const k = Math.max(0, order.findIndex(o => o.i === i));
  if (player.playing) player.pause();
  player.pausedAt = player.beat.grid.secAt(barsOf(panel.score).start(k)); panel.follow = false; panel.page = k; panel.render();
  q('#scDrums').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** The bars worth checking, as buttons that jump there. Red: it doesn't add up. */
function drawChecks(s) {
  const list = printed.map((b, i) => b.unsure || b.check ? i : -1).filter(i => i >= 0), done = new Set(s.checked || []);
  q('#scResult').innerHTML = `${s.tabs ? '<p class="warn">There\'s guitar tablature on these pages, so this is probably a guitar part. Tablature is skipped, and the notes above it are read as if they were drums. Use the drum part of the same music if you have it.</p>' : ''}<p>Read <b>${printed.length} bars</b>. ${list.length ? `${list.length === 1 ? 'This one was' : `These ${list.length} were`} harder to read, so check ${list.length === 1 ? 'it' : 'them'} against the photo.${printed.some(b => b.unsure) ? ' Red ones don\'t add up to a full bar, so something is certainly wrong there.' : ''}` : 'It was sure of every bar. A quick look against the photo is still wise.'}</p>
    ${list.length ? `<div class="trow checks">${list.map(i => `<button data-bar="${i}" class="${printed[i].unsure ? 'bad' : ''} ${done.has(i) ? 'done' : ''}">${i + (s.first ?? 1)}</button>`).join('')}</div>` : ''}
    <p><label>The first bar is number <input type="number" id="scFirst" value="${s.first ?? 1}" min="-9" max="999"></label> <span class="hint">to match the numbers in your book</span></p>`;
  q('#scFirst').onchange = e => { s.first = parseInt(e.target.value) || 0; save(); drawChecks(s); road?.refresh(); panel.render(); q('#scBar') && (q('#scBar').value = s.first); };
  for (const b of el.querySelectorAll('[data-bar]')) b.onclick = () => {
    const i = +b.dataset.bar; b.classList.add('done'); s.checked = [...new Set([...(s.checked || []), i])]; save();
    goTo(s, i);
  };
}

/** The piece of the photo that matches the bars on screen. */
function drawPhoto(from, to) {
  const box = q('#dPhoto'); if (!box) return;
  const shown = [];
  for (let i = Math.max(0, from); i < Math.min(bars.length, to); i++) {
    const b = bars[i], last = shown[shown.length - 1];
    if (last && last.page === b.page && last.line === b.line) last.to = b.to; else shown.push({ ...b, check: [] });
    if (b.unsure || b.check) shown[shown.length - 1].check.push([b.from, b.to, b.unsure]);
  }
  const key = shown.map(b => [b.page, b.line, b.from, b.to]).join(); if (box.dataset.key === key) return; box.dataset.key = key;
  box.innerHTML = '';
  for (const b of shown) {
    const im = lines[b.page]?.[b.line]?.img; if (!im) continue;
    const x0 = Math.max(0, b.from * 4 - 10), x1 = Math.min(im.width, b.to * 4 + 14), c = document.createElement('canvas');
    c.width = x1 - x0; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, -x0, 0);
    // A frame around the bars worth checking: red if it doesn't add up, orange if it was hard to read.
    g.lineWidth = 2; for (const [a, z, bad] of b.check) { g.strokeStyle = bad ? '#d4202a' : '#d98200'; g.strokeRect(Math.max(1, a * 4 - x0), 2, z * 4 - a * 4, c.height - 4); }
    c.style.flexGrow = c.width; c.style.maxWidth = `${c.width * 1.6}px`; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'The same bars in your photo');
    box.append(c);
  }
}

/** Under the music: the legend, and using it in a song. */
function drawAfter(s, score) {
  const c = score.chart, used = chart.symbolsUsed(printed), songs = store.data.songs;
  const options = sel => [['Drum kit', KIT_SOUNDS], ['Latin percussion', PERC_SOUNDS]].map(([label, list]) => `<optgroup label="${label}">${list.map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${INSTRUMENTS[k].name}</option>`).join('')}</optgroup>`).join('');
  q('#scAfter').innerHTML = `
    <h2>What each symbol means</h2>
    <p class="hint">Books differ. If a drum sounds wrong throughout, change it here and every note of that kind follows, except where an instruction says otherwise. Your other corrections stay.</p>
    <ul class="legend">${used.map((u, i) => { const [p, t] = u.key.split(':'); return `<li><canvas data-u="${i}" width="44" height="120" aria-hidden="true"></canvas>
      <div><b>${esc(chart.nameOf(u.key))}</b><span class="hint">${u.count} time${u.count === 1 ? '' : 's'}</span>
      <select data-key="${u.key}" aria-label="Sound of: ${esc(chart.nameOf(u.key))}">${options(c.legend[u.key] || chart.usual(+p, t))}</select></div></li>`; }).join('')}</ul>
    <label class="chk"><input type="checkbox" id="scGhosts" ${c.ghosts ? 'checked' : ''}> Snare notes without an accent are ghost notes</label>
    <p class="hint">Some books work this way instead of using brackets. Check your book's key.</p>
    ${c.follow ? `<label class="chk"><input type="checkbox" id="scEcho" ${s.echo !== false ? 'checked' : ''}> When I edit a bar that's repeated, change it every time it's played</label>` : ''}
    <h2>Use it in a song</h2>
    <p>Copies this drum part to a song in your library, lined up with its beats.</p>
    <div class="trow"><label>Song <select id="scSong">${songs.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}<option value="">+ New song…</option></select></label>
      <button id="scFit">Find where it fits</button></div>
    <form id="scNew" class="form addsong" hidden>
      <div class="trow"><label class="grow">Title <input id="scNewTitle" type="text" required value="${esc(s.title)}"></label>
        <label class="grow">Artist <input id="scNewArtist" type="text"></label></div>
      <div class="trow"><label>Recording <input id="scNewFile" type="file" accept="audio/*,.flac,.m4a,.mp3,.wav,.ogg"></label></div>
      <div class="trow"><label>Tempo: ♩ = <input id="scNewBpm" type="number" min="20" max="400" step="any" inputmode="decimal" value="${score.tempos ? score.bpm : s.tempo || ''}" placeholder="?"></label>
        <button class="primary" id="scAdd">Add the song with this drum part</button></div>
      <p class="hint">With a recording, the Toolkit listens to it to find the tempo and where the chart starts. That can take a minute or more. Without one, type the tempo. You can add the recording later on the song's page.</p>
    </form>
    <p class="hint" id="scFitMsg" role="status"></p>
    <div class="trow" id="scCopy"><label>The chart's first bar is the song's bar <input type="number" id="scBar" value="${s.first ?? 1}" min="-8" max="999"></label>
      <button id="scUse">Copy to the song</button></div><p class="hint" id="scUseMsg" role="status"></p>`;
  used.forEach((u, i) => {
    const im = lines[u.page]?.[u.line]?.img, c = q(`canvas[data-u="${i}"]`); if (!im) return;
    c.getContext('2d').drawImage(im, u.x * 4 + 2 - 22, 36, 44, 120, 0, 0, 44, 120);
  });
  for (const sel of el.querySelectorAll('[data-key]')) sel.onchange = () => {
    s.legend[sel.dataset.key] = sel.value; panel.audition(sel.value); change({ legend: { ...panel.score.chart.legend, [sel.dataset.key]: sel.value } });      // (also kept in `s`, for reading the pages again)
  };
  q('#scGhosts').onchange = e => change({ ghosts: e.target.checked });
  q('#scEcho') && (q('#scEcho').onchange = e => { s.echo = e.target.checked; save(); });
  const use = q('#scUse'), pick = q('#scSong');
  const song = () => songs.find(x => x.id === pick.value), disarm = () => { delete use.dataset.armed; use.textContent = 'Copy to the song'; };
  // Still the song and the playing order it was found for? (Undo or a new repeat sign can change that.)
  if (fitted && (fitted.order !== routeText(order) || !songs.some(x => x.id === fitted.song))) fitted = null;
  // Which song? The one this chart went to before, or one with the same name. Otherwise it's probably new.
  const same = t => t.trim().toLowerCase(), known = songs.find(x => x.id === (fitted?.song || s.song)) || songs.find(x => same(x.title) === same(s.title));
  pick.value = known?.id || '';
  const say = t => { q('#scFitMsg').textContent = t; };
  const show = () => {
    const x = song(); q('#scNew').hidden = !!x; q('#scFit').hidden = q('#scCopy').hidden = !x;
    say(!x ? '' : fitted ? fitted.text : 'Compares the chart with the song, to find the bar it starts on and check the tempo.');
  };
  if (fitted) q('#scBar').value = fitted.fit.bar + 1;
  show();
  const forget = () => { disarm(); fitted = null; q('#scUseMsg').textContent = ''; show(); };
  pick.onchange = forget;
  q('#scBar').oninput = forget;                                    // your own number wins
  q('#scFit').onclick = () => findFit(s, song());
  use.onclick = () => {
    const x = song();
    if (!x.bpm) { q('#scUseMsg').textContent = `"${x.title}" has no tempo yet. Press "Find where it fits", or open the song and type its BPM, so the bars know where to go.`; return; }
    if (x.drums && !use.dataset.armed) { use.dataset.armed = '1'; use.textContent = `Tap again: replaces that song's drum part${x.meters ? ' and its meter changes' : ''}`; return; }
    disarm(); copyTo(s, x);
  };
  q('#scNew').onsubmit = async e => {
    e.preventDefault();
    const title = q('#scNewTitle').value.trim(), artist = q('#scNewArtist').value.trim(), bpm = parseFloat(q('#scNewBpm').value), file = q('#scNewFile').files[0], my = visit, add = q('#scAdd');
    if (!title) return;
    if (songs.some(x => same(x.title) === same(title) && same(x.artist || '') === same(artist))) return say(`"${title}" is already in your library. Choose it in the list above.`);
    if (!file && !bpm) return say('Type the tempo, or choose the recording and the Toolkit finds it.');
    const x = newSong({ title, artist }); if (bpm) { x.bpm = Math.round(bpm * 100) / 100; x.bpmSource = 'entered'; }
    add.disabled = true;
    try { if (file) { say('Reading the recording…'); await attachAudio(x, file); } }
    catch (err) { await media.delPrefix(`${x.id}:`); if (my === visit) { add.disabled = false; say(`That recording couldn't be added (${err.message}). Try mp3, FLAC or WAV.`); } return; }
    store.data.songs.push(x); s.song = x.id; save();
    if (my !== visit) return;                                      // you've left this page: the song is there, the chart can follow later
    drawAfter(s, panel.score);
    // Nothing to replace in a new song, so the drum part can go straight in.
    if (!file || await findFit(s, x)) { if (my === visit) await copyTo(s, x); }
  };
}

/** Put the chart in a song: where it was found, or else from the bar you typed. */
async function copyTo(s, x) {
  const msg = q('#scUseMsg'), fit = fitted?.song === x.id ? fitted.fit : null;
  // Found by listening? Then count the song's beats the way the chart does.
  if (fit) {
    if (fit.bpm !== x.bpm) { x.bpm = fit.bpm; x.bpmSource = 'counted the way the chart is written'; }
    x.offset = fit.offset; x.oneSet = true;                       // (oneSet: transcribing again keeps beat 1 here)
    if (fit.map) { x.tempoMap = fit.map; delete x.fixedTempo; }
  }
  const src = panel.score, by = fit ? fit.bar : (parseInt(q('#scBar').value) || 1) - 1, { meter, meters, beats: shift } = shiftMeters(src, by);
  x.meter = meter; if (meters) x.meters = meters; else delete x.meters;
  // Tempo changes: the song keeps its own if it has any (or follows the band). Otherwise it gets the chart's.
  const fresh = !x.tempos && !x.tempoMap && src.tempos ? shiftTempos(src, by) : null;
  if (fresh?.tempos) {
    x.tempos = fresh.tempos;
    // The recording's own starting tempo is more exact than the chart's. But if the app detected it and it's very
    // different, it's probably the tempo of another passage.
    if (/^(detected|corrected)/.test(x.bpmSource || '') && Math.abs(fresh.bpm / x.bpm - 1) > 0.1) { x.bpm = fresh.bpm; x.bpmSource = 'from the chart'; }
  }
  const grid = gridFor(x);
  const copy = { ...JSON.parse(JSON.stringify(src)), bpm: x.bpm, offset: x.offset || 0, source: CHART, feel: {}, meter };
  if (meters) copy.meters = meters; else delete copy.meters;
  delete copy.scan; delete copy.chart; delete copy.tempos; if (x.tempos) copy.tempos = x.tempos; if (x.tempoMap) copy.map = x.tempoMap;
  for (const [k, f] of Object.entries(src.feel)) copy.feel[+k + shift] = f;
  for (const n of copy.notes) { n.b += shift; n.p = n.b; n.t = grid.secAt(n.b); }
  // The transcription is about to be replaced. Keep what was heard, so the chart can be lined up again after a correction.
  const heard = await hitsOf(x); if (heard) await media.put(`${x.id}:heard`, { hits: heard, duration: x.audio?.duration || 0 });
  await media.put(`${x.id}:drums`, copy);
  x.drums = { notes: copy.notes.length, made: Date.now() }; s.song = x.id; save();
  msg.innerHTML = `Done. <a href="#songs/${x.id}/practice">Open ${esc(x.title)}</a>.${fresh?.tempos ? ' The song has the chart\'s tempo changes now. Open its meter and tempo form to fine-tune where they start.' : src.tempos ? ' The song kept its own tempo, not the chart\'s tempo changes.' : ''}${fit ? '' : ' If it starts in the wrong place, copy it again with another bar number.'}`;
  if (!x.audio) msg.innerHTML = `Done. <a href="#songs/${x.id}/practice">Open ${esc(x.title)}</a> and add its recording to see the drum part there. Then come back and press "Find where it fits" to line the two up.`;
}

const CHART = 'scanned chart';      // what a song's drum part says it was made from
/** What the transcriber heard in a song: [{ t, s }], or null if it wasn't transcribed. */
async function hitsOf(song) {
  const score = await media.get(`${song.id}:drums`);
  // (`pooled` notes were filled in from other bars, so they weren't really heard. A copied chart wasn't heard either.)
  if (score && score.source !== CHART) return score.notes.filter(n => !n.pooled).map(({ t, s, strength }) => ({ t, s, strength }));
  const old = await media.get(`${song.id}:heard`);
  return old && Math.abs(old.duration - (song.audio?.duration || 0)) < 0.5 ? old.hits : null;       // (not if the song got another recording since)
}

/** Find where the chart sits in a song, and at what speed and with which repeats it was played. True if it was found. */
async function findFit(s, song) {
  const say = t => { const m = q('#scFitMsg'); if (m) m.textContent = t; }, my = visit;
  fitted = null;
  if (ear) return;                                                 // already listening
  let hits = await hitsOf(song);
  if (my !== visit) return;
  if (!hits || !song.bpm) {
    if (!song.audio) return say(`"${song.title}" has no recording to compare with. Add one on the song's page, or type the bar number yourself.`);
    const busy = on => { for (const id of ['#scFit', '#scUse', '#scSong', '#scBar']) { const b = q(id); if (b) b.disabled = on; } };
    try { busy(true); hits = await listen(song, say, hits); }
    catch (err) { if (my === visit) { ear = null; busy(false); say(`Couldn't listen to "${song.title}": ${err.message}.`); } return; }
    if (my !== visit) return;
    busy(false);
  }
  say('Comparing…'); await new Promise(r => setTimeout(r, 30));     // let the message appear: this takes a few seconds on a phone
  if (my !== visit) return;
  const now = panel.score, c = now.chart, ways = [now];
  // Pages seldom say whether to take the repeats again after a jump back. The recording can tell.
  if (c.follow && againMatters(printed.length, c.marks)) { const other = structuredClone(now); chart.remake(other, printed, { again: !c.again }); ways.push(other); }
  const end = song.audio?.duration || Math.max(...hits.map(h => h.t)) + 2, fit = lineUp(ways, hits, song, end, barsOf(now).len(0));
  if (!fit || fit.score < GOOD) return say(`Couldn't find this chart in "${song.title}"${fit ? ` (at best ${Math.round(fit.heard * 100)}% of its kicks and snares were there)` : ''}. Is it the same version of the song? You can still type the bar number yourself.`);
  const mmss = t => `${t < 0 ? '−' : ''}${Math.floor(Math.abs(t) / 60)}:${(Math.abs(t) % 60).toFixed(1).padStart(4, '0')}`;
  const text = [`Found it: ${Math.round(fit.heard * 100)}% of the chart's kicks and snares are in the recording. Bar 1 starts at ${mmss(fit.at)}${fit.at < -0.3 ? ', so the recording starts a little way into the chart' : ''}.`];
  if (Math.abs(fit.off || 0) > 0.2) text.push(`But its bars start ${Math.round(Math.abs(fit.off) * 10) / 10} beats ${fit.off > 0 ? 'after' : 'before'} the song's bar lines. Open the song and correct beat 1 or the tempo changes first.`);
  if (fit.speed !== 1) text.push(`The chart counts the song at ♩ = ${Math.round(fit.bpm)}, not ${Math.round(song.bpm)}. Copying changes that for the song too.`);
  if (ways.length > 1 && Math.abs(fit.scores[0] - fit.scores[1]) > 0.02) {
    const again = fit.which ? !c.again : c.again;
    text.push(`After the jump back, the band ${again ? 'does take the repeats again' : "doesn't take the repeats again"}${fit.which ? ', so I changed that above' : ', as set above'}.`);
  } else fit.which = 0;
  if (fit.which) change({ again: !c.again });
  fitted = { song: song.id, fit, order: routeText(order), text: text.join(' ') };
  drawAfter(s, panel.score);
  return true;
}

/** Listen to a song that has no transcription, or no tempo, yet. Returns its hits and keeps them, so it's only needed once. */
async function listen(song, say, hits) {
  const my = visit; ear = { stop() {} };
  say('Reading the recording…');
  const sound = await soundOf(song); if (my !== visit) return;
  if (!song.bpm) {
    say('Finding the tempo…'); await new Promise(r => setTimeout(r, 30));
    const r = detectTempo(sound, RATE, 4); if (!r) throw new Error('no steady tempo was found. Type the BPM on the song\'s page');
    Object.assign(song, { bpm: r.bpm, offset: r.offset, bpmSource: 'detected from the audio' }); save();
  }
  if (!hits) {
    ear = hear(sound, song, (v, t) => { if (my === visit) say(`${t} ${Math.round(v * 100)}%`); });
    const r = await ear.done; if (my !== visit) return;
    hits = r.hits.map(({ t, s, strength }) => ({ t, s, strength }));
    await media.put(`${song.id}:heard`, { hits, duration: song.audio.duration });
  }
  ear = null;
  return hits;
}

export default {
  id: 'scanner', title: 'Scanner',
  mount(root, a, rest) { el = root; app = a; this.route(rest); },
  route(rest) { leave(); if (rest[0]) openScan(rest[0]); else listScreen(); },
  unmount() { leave(); el = null; }
};
