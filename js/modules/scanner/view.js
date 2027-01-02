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
   3. chart.js turns that into a drum part, using the chart's legend: which
      drum each symbol means. You can change the legend at any time.
   4. The drum-part editor from Songs (songs/drumedit.js) shows it, with the
      matching piece of your photo right above, so mistakes are easy to spot
      and fix.

   Everything stays in this browser. Photos of books are copyrighted, so they're
   never uploaded anywhere.
   ===================================================================== */

import { store, esc, save, fmtDay } from '../../core/storage.js';
import { media, newId } from '../../core/media.js';
import { KIT_SOUNDS, PERC_SOUNDS, INSTRUMENTS } from '../../core/kit.js';
import { Grid } from '../../core/tempomap.js';
import { DrumPanel } from '../songs/drumedit.js';
import { FinderPanel } from '../finder/panel.js';
import { barsOf, shiftMeters } from '../../core/meters.js';
import { ChartPlayer } from './chartplayer.js';
import * as chart from './chart.js';
import { isPdf, pdfPages } from './pdf.js';

const METERS = ['4/4', '3/4', '2/4', '5/4', '6/8', '12/8', '9/8', '7/8', '5/8', '2/2'];
const MAX_SIDE = 3400;            // bigger photos are shrunk to this: enough detail, far less work
let el, app, scan = null, panel = null, player = null, bars = [], lines = [], worker = null, urls = [], visit = 0;
const q = s => el.querySelector(s);
const url = blob => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

function leave() {
  visit++;
  panel?.dispose(); panel = null; player?.dispose(); player = null;
  worker?.terminate(); worker = null;
  urls.forEach(u => URL.revokeObjectURL(u)); urls = []; lines = []; bars = []; scan = null; if (app) app.onSpace = null;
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
    const list = isPdf(f) ? await pdfPages(f, which, (i, n) => { if (my === visit) msg.textContent = `Opening page ${i} of ${n}…`; }) : [{ name: f.name, blob: f }];
    add.push(...list);
  }
  // Only once everything has opened, so a bad file doesn't leave half a scan.
  for (const { name, blob } of add) { const id = newId(); await media.put(`${s.id}:photo:${id}`, blob); s.pages.push({ id, name, rot: 0 }); }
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
    else if (b.dataset.armed) { s.pages.splice(i, 1); media.del(`${s.id}:photo:${p.id}`); }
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
  return { gray, w: c.width, h: c.height };
}

async function readAll(s) {
  const my = visit, msg = q('#scMsg'), work = q('#scWork'), pages = [];
  msg.textContent = ''; work.hidden = false; q('#scRead').disabled = true;
  panel?.dispose(); panel = null; player?.dispose(); player = null; q('#scDrums').hidden = q('#scAfter').hidden = q('#scFinder').hidden = true; q('#scResult').innerHTML = '';
  const show = (i, done, text) => { q('#scProg').value = (i + done) / s.pages.length; q('#scProgText').textContent = s.pages.length > 1 ? `Page ${i + 1} of ${s.pages.length}: ${text}` : text; };
  let stop = false, tabs = 0, meter = s.meter;     // a time signature also carries over to the next page
  try {
    worker = new Worker(new URL('./scan.worker.js', import.meta.url), { type: 'module' });
    const cancelled = new Promise((_, no) => { q('#scStop').onclick = () => { stop = true; worker?.terminate(); no(new Error('stopped')); }; });
    work.scrollIntoView({ block: 'nearest' });
    for (const [i, p] of s.pages.entries()) {
      show(i, 0, 'opening it…');
      const g = await grayOf(await media.get(`${s.id}:photo:${p.id}`), p.rot);
      const res = await Promise.race([cancelled, new Promise((ok, no) => {
        worker.onmessage = e => { const m = e.data; if (m.type === 'progress') { if (my === visit) show(i, m.done, m.text); } else if (m.type === 'result') { meter = m.meter; tabs += m.tabs; ok(m.lines); } else no(new Error(m.message)); };
        worker.onerror = e => no(new Error(e.message || 'the scanner stopped unexpectedly'));
        worker.postMessage({ ...g, meter }, [g.gray.buffer]);
      })]);
      if (my !== visit) return;
      pages.push(res);
    }
    const all = chart.listBars(pages.map(p => p.map(l => l.bars)));
    if (!all.length && tabs) throw new Error('this looks like guitar tablature with no other music on the page');
    if (!all.length) throw new Error('no drum music was found. Is the page the right way up? You can turn it under Pages');
    s.ghosts = chart.plainIsGhost(all); s.bars = all.length; s.checked = []; s.tabs = tabs;
    const score = chart.toScore(all, { legend: s.legend, ghosts: s.ghosts });
    await media.put(`${s.id}:read`, pages); await media.put(`${s.id}:drums`, score); save();
    await drawPages(s, false); showChart(s, pages, score);
  } catch (err) { if (my === visit && !stop) msg.textContent = `Couldn't read it: ${err.message}.`; }
  finally { worker?.terminate(); worker = null; if (my === visit) { work.hidden = true; const b = q('#scRead'); if (b) b.disabled = false; } }
}

/* ---------- the result ---------- */

async function showChart(s, pages, score) {
  const my = visit;
  bars = chart.listBars(pages.map(p => p.map(l => l.bars)));
  lines = await Promise.all(pages.map(p => Promise.all(p.map(async l => ({ ...l, img: await createImageBitmap(l.png) })))));
  if (my !== visit) return;
  player = new ChartPlayer(app, score);
  app.onSpace = () => { panel?.togglePlay(); return true; };
  q('#scDrums').hidden = q('#scAfter').hidden = false;
  drawChecks(s);
  const finder = new FinderPanel(q('#scFinder'), { song: s, scan: true, go: (a, b) => {
    const t = x => player.beat.grid.secAt(x);
    player.setLoop(true, t(Math.max(0, a)), t(Math.min(b, player.end))); player.seek(t(Math.max(0, a)));
    panel.showBeats(a); q('#dLoopBars').checked = true;
    q('#scDrums').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } });
  panel = new DrumPanel(q('#scDrums'), { song: s, app, player, scan: true, onScore: sc => finder.setScore(sc), onChange: save, onDraw: (a, b) => { player.setScore(panel?.score || score); drawPhoto(a, b); } });
  drawAfter(s, score);
}

/** The bars worth checking, as buttons that jump there. Red: it doesn't add up. */
function drawChecks(s) {
  const list = bars.map((b, i) => b.unsure || b.check ? i : -1).filter(i => i >= 0), done = new Set(s.checked || []);
  const repeats = bars.some(b => b.repeat && /repeat/.test(b.repeat));
  q('#scResult').innerHTML = `${s.tabs ? '<p class="warn">There\'s guitar tablature on these pages, so this is probably a guitar part. Tablature is skipped, and the notes above it are read as if they were drums. Use the drum part of the same music if you have it.</p>' : ''}<p>Read <b>${bars.length} bars</b>. ${list.length ? `${list.length === 1 ? 'This one was' : `These ${list.length} were`} harder to read, so check ${list.length === 1 ? 'it' : 'them'} against the photo.${bars.some(b => b.unsure) ? ' Red ones don\'t add up to a full bar, so something is certainly wrong there.' : ''}` : 'It was sure of every bar. A quick look against the photo is still wise.'}</p>
    ${list.length ? `<div class="trow checks">${list.map(i => `<button data-bar="${i}" class="${bars[i].unsure ? 'bad' : ''} ${done.has(i) ? 'done' : ''}">${i + (s.first ?? 1)}</button>`).join('')}</div>` : ''}
    <p><label>The first bar is number <input type="number" id="scFirst" value="${s.first ?? 1}" min="-9" max="999"></label> <span class="hint">to match the numbers in your book</span></p>
    ${repeats ? '<p class="hint">This chart has repeat signs. They aren\'t followed yet: each bar plays once, in the order printed.</p>' : ''}`;
  q('#scFirst').onchange = e => { s.first = parseInt(e.target.value) || 0; save(); drawChecks(s); panel.render(); q('#scBar') && (q('#scBar').value = s.first); };
  for (const b of el.querySelectorAll('[data-bar]')) b.onclick = () => {
    const i = +b.dataset.bar; b.classList.add('done'); s.checked = [...new Set([...(s.checked || []), i])]; save();
    if (player.playing) player.pause();
    player.pausedAt = player.beat.grid.secAt(barsOf(panel.score).start(i)); panel.follow = false; panel.page = i; panel.render();
    q('#scDrums').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  const used = chart.symbolsUsed(bars), songs = store.data.songs;
  const options = sel => [['Drum kit', KIT_SOUNDS], ['Latin percussion', PERC_SOUNDS]].map(([label, list]) => `<optgroup label="${label}">${list.map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${INSTRUMENTS[k].name}</option>`).join('')}</optgroup>`).join('');
  q('#scAfter').innerHTML = `
    <h2>What each symbol means</h2>
    <p class="hint">Books differ. If a drum sounds wrong throughout, change it here and every note of that kind follows. Your other corrections stay.</p>
    <ul class="legend">${used.map((u, i) => { const [p, t] = u.key.split(':'); return `<li><canvas data-u="${i}" width="44" height="120" aria-hidden="true"></canvas>
      <div><b>${esc(chart.nameOf(u.key))}</b><span class="hint">${u.count} time${u.count === 1 ? '' : 's'}</span>
      <select data-key="${u.key}" aria-label="Sound of: ${esc(chart.nameOf(u.key))}">${options(s.legend[u.key] || chart.usual(+p, t))}</select></div></li>`; }).join('')}</ul>
    <label class="chk"><input type="checkbox" id="scGhosts" ${s.ghosts ? 'checked' : ''}> Snare notes without an accent are ghost notes</label>
    <p class="hint">Some books work this way instead of using brackets. Check your book's key.</p>
    <h2>Use it in a song</h2>
    ${songs.length ? `<p>Copies this drum part to a song in your library, lined up with its beats.</p>
      <div class="trow"><label>Song <select id="scSong">${songs.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</select></label>
      <label>The chart's first bar is the song's bar <input type="number" id="scBar" value="${s.first ?? 1}" min="-8" max="999"></label>
      <button id="scUse">Copy to the song</button></div><p class="hint" id="scUseMsg" role="status"></p>`
    : '<p class="hint">Add a song under Songs first, then you can attach this drum part to it.</p>'}`;
  used.forEach((u, i) => {
    const im = lines[u.page]?.[u.line]?.img, c = q(`canvas[data-u="${i}"]`); if (!im) return;
    c.getContext('2d').drawImage(im, u.x * 4 + 2 - 22, 36, 44, 120, 0, 0, 44, 120);
  });
  for (const sel of el.querySelectorAll('[data-key]')) sel.onchange = () => {
    s.legend[sel.dataset.key] = sel.value; save(); panel.audition(sel.value); panel.edit(() => chart.rename(panel.score, sel.dataset.key, sel.value));
  };
  q('#scGhosts').onchange = e => { s.ghosts = e.target.checked; save(); panel.edit(() => chart.setGhosts(panel.score, s.ghosts)); };
  const use = q('#scUse'); if (!use) return;
  q('#scSong').onchange = () => { delete use.dataset.armed; use.textContent = 'Copy to the song'; };
  use.onclick = async () => {
    const song = songs.find(x => x.id === q('#scSong').value), msg = q('#scUseMsg');
    if (!song.bpm) { msg.textContent = `"${song.title}" has no tempo yet. Open it and detect or type its BPM first, so the bars know where to go.`; return; }
    if (song.drums && !use.dataset.armed) { use.dataset.armed = '1'; use.textContent = `Tap again: replaces that song's drum part${song.meters ? ' and its meter changes' : ''}`; return; }
    const src = panel.score, grid = new Grid({ bpm: song.bpm, offset: song.offset || 0, map: song.tempoMap }), { meter, meters, beats: shift } = shiftMeters(src, (parseInt(q('#scBar').value) || 1) - 1);
    const copy = { ...JSON.parse(JSON.stringify(src)), bpm: song.bpm, offset: song.offset || 0, source: 'scanned chart', feel: {}, meter };
    if (meters) copy.meters = meters; else delete copy.meters;
    delete copy.scan; if (song.tempoMap) copy.map = song.tempoMap;
    for (const [k, f] of Object.entries(src.feel)) copy.feel[+k + shift] = f;
    for (const n of copy.notes) { n.b += shift; n.p = n.b; n.t = grid.secAt(n.b); }
    await media.put(`${song.id}:drums`, copy);
    song.meter = meter; if (meters) song.meters = meters; else delete song.meters;
    song.drums = { notes: copy.notes.length, made: Date.now() }; save();
    delete use.dataset.armed; use.textContent = 'Copy to the song';
    msg.innerHTML = `Done. <a href="#songs/${song.id}/practice">Open ${esc(song.title)}</a>. If it starts in the wrong place, copy it again with another bar number.`;
  };
}

export default {
  id: 'scanner', title: 'Scanner',
  mount(root, a, rest) { el = root; app = a; this.route(rest); },
  route(rest) { leave(); if (rest[0]) openScan(rest[0]); else listScreen(); },
  unmount() { leave(); el = null; }
};
