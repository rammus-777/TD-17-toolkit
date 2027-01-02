/* =====================================================================
   sounds/view.js — the Sounds section
   ---------------------------------------------------------------------
   Three screens, chosen by the address:
     #sounds              your kits: which are in the menus, new, import
     #sounds/<kit id>     one of your kits: swap, tune and level each sound
     (matching screen)    after picking a sound pack or several files:
                          which file is which drum

   All the actual kit work is in core/kits.js; this file is only the
   screens. New kinds of sound settings can become another <section> on
   the first screen, which keeps the metronome bar uncluttered.

   WHY BUILT-IN KITS CAN'T BE EDITED
   "Customize" makes a copy and opens that instead, so Metal is always
   there to go back to or start again from.
   ===================================================================== */

import { store, esc } from '../../core/storage.js';
import { audio, playHit } from '../../core/audio.js';
import { INSTRUMENTS, ALL_SOUNDS, voiceFor, setKit } from '../../core/kit.js';
import { saveBlob, decodeFile } from '../../core/audiofile.js';
import { isAudioName, parseAiff } from '../../core/oneshot.js';
import * as kits from '../../core/kits.js';
import { acoustic } from '../../core/recorded.js';

const AUDIO_TYPES = '.wav,.aif,.aiff,.mp3,.flac,.ogg,.m4a,audio/*';
let el, toastTimer, visit = 0;                 // `visit` changes when the screen does, so slow work can tell it's no longer wanted
const $ = id => el.querySelector('#' + id);
const onKit = () => { if (el && $('kList')) drawList(); };
const onRecorded = e => { if (e.detail === acoustic) onKit(); };      // the Acoustic kit's download started, finished or failed

/* ---------- hearing things ---------- */

function start() { const ctx = audio.ensure(); ctx.resume(); return ctx.currentTime + 0.05; }

// The first time, this waits for the kit's recordings. (start() comes first: browsers only allow sound straight after a tap.)
async function hear(kitId, lane) { const t = start(), my = visit; await kits.loadKit(kitId); if (my === visit) playHit(voiceFor(lane, kitId), Math.max(t, audio.now + 0.02), 0.85); }

/* A short demo: one bar of eighth notes at 110 BPM, then a run down the
   toms into a crash, so most of the kit is heard in about four seconds. */
async function demo(kitId) {
  const t0 = start(), my = visit;
  await kits.loadKit(kitId);
  if (my !== visit) return;
  const t = Math.max(t0, audio.now + 0.03), eighth = 60 / 110 / 2;
  const hit = (lane, step, v = 0.75) => playHit(voiceFor(lane, kitId), t + step * eighth, v);
  for (let i = 0; i < 8; i++) hit(i === 7 ? 'hihatOpen' : 'hihat', i, i % 2 ? 0.5 : 0.75);
  [0, 3, 4].forEach(i => hit('kick', i, 0.9)); [2, 6].forEach(i => hit('snare', i, 0.9));
  ['snare', 'snare', 'tomHigh', 'tomHigh', 'tomMid', 'tomMid', 'tomFloor', 'tomFloor'].forEach((l, i) => hit(l, 8 + i / 2, 0.8));
  hit('crash', 12, 0.9); hit('kick', 12, 0.95);
}

/** A message at the bottom, optionally with an Undo button. */
function toast(text, undo) {
  const box = $('kToast'); if (!box) return;
  box.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>Undo</button>' : ''}`;
  box.hidden = false;
  if (undo) box.querySelector('button').onclick = () => { undo(); box.hidden = true; };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { box.hidden = true; }, 8000);
}
const page = html => { visit++; el.innerHTML = `<div class="page sounds-page">${html}<div class="toast" id="kToast" role="status" hidden></div></div>`; };

/* ---------- screen 1: the list of kits ---------- */

function listScreen() {
  page(`
    <h1>Sounds</h1>
    <section>
      <h2>Kits</h2>
      <p class="hint">Checked kits show up in the kit menus: Sound settings at the bottom, and next to Play in Techniques/Exercises. Song transcriptions play with the kit in use too.</p>
      <ul class="kitlist" id="kList"></ul>
    </section>
    <section class="card">
      <h2>Make a new kit</h2>
      <h3>Start from a kit</h3>
      <p>Copies it, then you swap or tune single sounds.</p>
      <div class="trow">
        <label>Start from <select id="kFrom">${kits.allKits().map(id => `<option value="${esc(id)}">${esc(kits.kitName(id))}</option>`).join('')}</select></label>
        <button id="kNew" class="primary">Make a copy</button>
      </div>
      <h3>Load from files</h3>
      <p>Choose one .zip (a kit saved from here, or a sample pack), or several sound files at once. The Toolkit suggests which file is which drum and you check it.</p>
      <div class="trow"><label class="filebtn">Choose files<input type="file" id="kFiles" multiple accept=".zip,application/zip,${AUDIO_TYPES}"></label></div>
      <p class="saved" id="kMsg" role="status"></p>
      <details><summary>Which files work?</summary>
        <ul class="tips">
          <li>WAV, AIFF, MP3, FLAC, OGG and M4A, each with one drum hit (often sold as "one-shots"). Loops won't work as a kit.</li>
          <li>Ableton's own packs download as .alp files, which only Ableton Live can open, and many of their sounds stay locked to Live after installing. If you have Live, export the hits as WAV and choose those.</li>
          <li>Packs that download as a .zip of WAV files work directly, such as <a href="https://www.musicradar.com/news/drums/sampleradar-1000-free-drum-samples-229460" target="_blank" rel="noopener">MusicRadar's 1,000 free drum samples</a> or <a href="https://bedroomproducersblog.com/2014/12/10/drum-samples-judd-madden/" target="_blank" rel="noopener">Judd Madden's acoustic kit</a>.</li>
        </ul>
      </details>
    </section>`);
  drawList();
  $('kNew').onclick = () => {
    const from = $('kFrom').value;
    location.hash = '#sounds/' + kits.newKit(`My ${kits.kitName(from)}`, from).id;
  };
  $('kFiles').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) openFiles(f, null, $('kMsg')); };
}

// What to say about the Acoustic kit's recordings, which aren't downloaded until you want them.
const RECORDINGS = { none: 'Its sounds (about 4 MB) download when you first play it.', loading: 'Downloading its sounds…', ready: '',
  failed: "Its sounds couldn't be downloaded, so you hear Rock's instead. Check your connection, then press Hear." };

function drawList() {
  const now = store.settings.kit, only = kits.shownKits().length < 2;
  $('kList').innerHTML = kits.allKits().map(id => {
    const mine = kits.customKit(id), name = esc(kits.kitName(id)), on = kits.isShown(id);
    const n = mine ? Object.keys(mine.pieces).length : 0;
    return `<li data-id="${esc(id)}" class="${on ? '' : 'off'}">
      <label class="chk" title="Show in the kit menus"><input type="checkbox" data-a="show" ${on ? 'checked' : ''} ${on && only ? 'disabled' : ''} aria-label="Show ${name} in the kit menus"></label>
      <div class="kname"><b>${name}</b>${id === now ? '<span class="tag">In use</span>' : ''}
        <span class="hint">${mine ? `Your kit, from ${esc(kits.kitName(mine.base))}, ${n} sound${n === 1 ? '' : 's'} changed` : id === 'acoustic' ? `Built in, recorded from a real jazz kit. ${RECORDINGS[acoustic.state]}` : 'Built in'}</span></div>
      <div class="trow kacts">
        <button data-a="hear" aria-label="Hear ${name}">▶ Hear</button>
        ${id !== now && on ? `<button data-a="use" aria-label="Use ${name}">Use</button>` : ''}
        ${mine ? `<button data-a="edit" aria-label="Edit ${name}">Edit</button><button data-a="del" class="danger" aria-label="Delete ${name}">Delete</button>`
               : `<button data-a="copy" aria-label="Customize ${name}">Customize</button>`}
      </div></li>`;
  }).join('');
  $('kList').onclick = e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const id = b.closest('li').dataset.id;
    if (b.dataset.a === 'hear') demo(id);
    if (b.dataset.a === 'use') setKit(id);              // onKit redraws the list
    if (b.dataset.a === 'edit') location.hash = '#sounds/' + id;
    if (b.dataset.a === 'copy') location.hash = '#sounds/' + kits.newKit(`My ${kits.kitName(id)}`, id).id;
    if (b.dataset.a === 'del') {
      const name = kits.kitName(id), undo = kits.deleteKit(id);
      listScreen(); toast(`Deleted ${name}.`, () => { undo(); listScreen(); });
    }
  };
  $('kList').onchange = e => { if (e.target.dataset.a === 'show') { kits.showKit(e.target.closest('li').dataset.id, e.target.checked); drawList(); } };
}

/* ---------- screen 2: one of your kits ---------- */

const semis = n => n ? `${n > 0 ? '+' : '−'}${Math.abs(n)}` : '0';
// Percussion only exists in newer versions of kit.js; without it the group is left out.
// The drums you'd most likely change come first.
const FIRST = ['kick', 'snare', 'hihat', 'hihatHalf', 'hihatOpen', 'hhfoot', 'tomHigh', 'tomMid', 'tomFloor', 'crash', 'ride', 'rideBell', 'rideCrash'];
const rank = l => FIRST.includes(l) ? FIRST.indexOf(l) : FIRST.length;
const GROUPS = () => [['Drums and cymbals', ALL_SOUNDS.filter(l => !INSTRUMENTS[l].perc).sort((a, b) => rank(a) - rank(b))], ['Latin percussion', ALL_SOUNDS.filter(l => INSTRUMENTS[l].perc)]].filter(([, l]) => l.length);

function kitScreen(id) {
  const kit = kits.customKit(id);
  if (!kit) { location.replace('#sounds'); return; }
  page(`
    <p class="crumb"><a href="#sounds">← All kits</a></p>
    <h1 id="kTitle">${esc(kit.name)}</h1>
    <p class="hint">Started from ${esc(kits.kitName(kit.base))}. Changes are saved as you make them.</p>
    <div class="trow">
      <button id="kDemo" class="primary">▶ Hear the kit</button>
      <button id="kUse"></button>
      <button id="kSave">Save as one file</button>
      <label class="filebtn">Load several sounds<input type="file" id="kFiles" multiple accept=".zip,application/zip,${AUDIO_TYPES}"></label>
    </div>
    <p class="saved" id="kMsg" role="status"></p>
    <label class="trow">Name <input type="text" id="kName" maxlength="60" value="${esc(kit.name)}"></label>
    ${GROUPS().map(([title, lanes], i) => `<details class="pieces" ${i ? '' : 'open'}><summary>${title}</summary>
      <p class="hint">Pitch is in semitones (12 is one octave). 100% is the sound's normal volume.</p>
      <ul>${lanes.map(l => `<li data-lane="${l}"></li>`).join('')}</ul></details>`).join('')}`);
  const use = () => { const on = store.settings.kit === id; $('kUse').textContent = on ? 'In use' : 'Use this kit'; $('kUse').disabled = on; };
  use();
  el.querySelectorAll('li[data-lane]').forEach(li => drawPiece(li, id));
  // Once the files are loaded we know if any is missing on this device.
  const my = visit;
  kits.loadKit(id).then(() => { if (my === visit) el.querySelectorAll('li[data-lane]').forEach(li => { if (kits.isMissing(kit.pieces[li.dataset.lane])) drawPiece(li, id); }); });

  $('kDemo').onclick = () => demo(id);
  $('kUse').onclick = () => { kits.showKit(id, true); setKit(id); use(); };
  $('kName').onchange = e => { const n = kits.renameKit(id, e.target.value); e.target.value = n; $('kTitle').textContent = n; };
  $('kSave').onclick = async () => {
    try { const f = await kits.exportKit(id); saveBlob(f.blob, f.name); $('kMsg').textContent = `Saved ${f.name} to your downloads. Load it on another device with "Choose files" on the Sounds screen.`; }
    catch (err) { $('kMsg').textContent = "Couldn't save the kit: " + err.message; }
  };
  $('kFiles').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) openFiles(f, id, $('kMsg')); };
}

/* One sound's row. Redrawn on its own when its source changes, so the
   others (and a slider you're holding) aren't disturbed. */
function drawPiece(li, id) {
  const lane = li.dataset.lane, kit = kits.customKit(id), p = kit.pieces[lane] || {}, name = INSTRUMENTS[lane].name;
  const cur = p.sample ? 'file' : kits.sameSound(lane, p.from || kit.base);
  const own = kits.sameSound(lane, kit.base);
  li.innerHTML = `
    <button data-a="hear" class="phear" aria-label="Hear ${esc(name)}">▶</button>
    <b>${esc(name)}</b>
    <select data-a="src" aria-label="${esc(name)}: which sound">
      ${kits.builtInChoices(lane).map(c => `<option value="${esc(c.kit)}" ${c.kit === cur ? 'selected' : ''}>${esc(INSTRUMENTS[lane].perc ? 'Built in' : c.name)}${c.kit === own ? ' (original)' : ''}</option>`).join('')}
      ${p.sample ? `<option value="file" selected>${esc(p.file || 'Your file')}</option>` : ''}
      <option value="pick">${p.sample ? 'Another file…' : 'Sound file…'}</option>
    </select>
    <label class="sl"><span>Pitch <output>${semis(p.pitch || 0)}</output></span><input type="range" data-a="pitch" min="${-kits.PITCH_MAX}" max="${kits.PITCH_MAX}" value="${p.pitch || 0}" aria-label="${esc(name)}: pitch in semitones"></label>
    <label class="sl"><span>Volume <output>${p.vol ?? 100}%</output></span><input type="range" data-a="vol" min="0" max="${kits.VOL_MAX}" step="5" value="${p.vol ?? 100}" aria-label="${esc(name)}: volume in percent"></label>
    <button data-a="reset" aria-label="Reset ${esc(name)}" ${Object.keys(p).length ? '' : 'disabled'}>Reset</button>
    <input type="file" hidden accept="${AUDIO_TYPES}">
    <p class="warn" ${kits.isMissing(p) ? '' : 'hidden'}>This sound's file isn't on this device, so you hear the ${esc(kits.kitName(kit.base))} one. Choose the file again, or load the kit's saved .zip.</p>`;
  const q = s => li.querySelector(s), file = q('input[type=file]'), say = q('.warn');
  const again = () => { drawPiece(li, id); hear(id, lane); };
  q('[data-a=hear]').onclick = () => hear(id, lane);
  q('[data-a=src]').onchange = e => {
    const v = e.target.value;
    if (v === 'pick') { e.target.value = cur; file.click(); return; }
    if (v !== 'file') { kits.setPiece(id, lane, { from: v, sample: null, file: null }); again(); }
  };
  file.onchange = async () => {
    const f = file.files[0]; if (!f) return;
    try { kits.setPiece(id, lane, await kits.addSample(f, f.name)); await kits.loadKit(id); again(); }
    catch (err) { say.textContent = err.message; say.hidden = false; file.value = ''; }
  };
  for (const [key, show] of [['pitch', semis], ['vol', v => v + '%']]) {
    const r = q(`[data-a=${key}]`);
    r.oninput = () => { kits.setPiece(id, lane, { [key]: +r.value }); r.closest('label').querySelector('output').textContent = show(+r.value); q('[data-a=reset]').disabled = !kits.customKit(id).pieces[lane]; };
    r.onchange = () => hear(id, lane);          // on letting go, so dragging isn't a machine gun
  }
  q('[data-a=reset]').onclick = () => { kits.setPiece(id, lane, { from: null, sample: null, file: null, pitch: 0, vol: 100 }); again(); };
}

/* ---------- screen 3: which file is which drum ---------- */

/** Chosen files → a finished kit (one saved from here) or the matching screen. */
async function openFiles(list, kitId, msg) {
  const my = visit;
  msg.textContent = 'Reading…';
  try {
    let files = [], title = 'My kit', skipped = 0;
    for (const f of list) {
      if (/\.zip$/i.test(f.name)) {
        const z = await kits.openZip(f);
        if (z.kit) {
          if (my !== visit) return;
          location.hash = '#sounds/' + z.kit.id;
          const text = [`Added ${z.kit.name}.`, ...z.problems].join(' ');
          addEventListener('hashchange', () => setTimeout(() => toast(text)), { once: true });
          return;
        }
        files.push(...z.files); title = f.name.replace(/\.zip$/i, '');
      } else if (isAudioName(f.name)) files.push({ name: f.name, blob: async () => f });
      else if (/\.(alp|adg|als)$/i.test(f.name)) throw new Error('Only Ableton Live can open that file. Export the drum hits from Live as WAV, then choose those.');
      else skipped++;
    }
    if (my !== visit) return;
    if (!files.length) throw new Error(skipped || list.some(f => /\.zip$/i.test(f.name)) ? 'No sound files in there that the Toolkit can read.' : 'No files chosen.');
    matchScreen(files, kitId, title);
  } catch (err) { if (my === visit) msg.textContent = err.message; }
}

function matchScreen(files, kitId, title) {
  const kit = kitId && kits.customKit(kitId), folders = kits.packFolders(files);
  page(`
    <p class="crumb"><a href="${kit ? '#sounds/' + esc(kitId) : '#sounds'}" id="mBack">← Cancel</a></p>
    <h1>Match files to drums</h1>
    <p class="hint">${files.length} sound file${files.length === 1 ? '' : 's'}. These matches are guesses from the file names, so listen and correct them. Drums without a file keep the ${kit ? 'sound they have now' : 'starting kit\'s sound'}.</p>
    <div class="trow">
      ${kit ? '' : `<label>Kit name <input type="text" id="mName" maxlength="60" value="${esc(title.slice(0, 60))}"></label>
      <label>Start from <select id="mFrom">${kits.BUILT_IN.map(k => `<option value="${k}">${esc(kits.kitName(k))}</option>`).join('')}</select></label>`}
      ${folders.length > 1 ? `<label>Files from <select id="mFolder">${folders.map(f => `<option value="${esc(f.name)}">${esc(f.name.split('/').slice(-2).join(' / ') || 'the top folder')}</option>`).join('')}<option value="*">all folders</option></select></label>` : ''}
    </div>
    <ul class="matches" id="mList"></ul>
    <div class="trow"><button id="mGo" class="primary">${kit ? `Put these in ${esc(kit.name)}` : 'Make the kit'}</button><span class="saved" id="mMsg" role="status"></span></div>`);
  $('mBack').onclick = e => { e.preventDefault(); kit ? kitScreen(kitId) : listScreen(); };
  let choice = {}, scope = [];
  const draw = () => {
    scope = kits.inFolder(files, $('mFolder')?.value ?? '*');
    choice = kits.suggest(scope);
    const lanes = GROUPS().flatMap(([, l]) => l);
    const opts = scope.map((f, i) => `<option value="${i}">${esc(f.name.split('/').pop())}</option>`).join('');
    $('mList').innerHTML = lanes.map(l => `<li data-lane="${l}"><b>${esc(INSTRUMENTS[l].name)}</b>
      <select aria-label="File for ${esc(INSTRUMENTS[l].name)}"><option value="">(no file)</option>${opts}</select>
      <button aria-label="Hear the file for ${esc(INSTRUMENTS[l].name)}">▶</button></li>`).join('');
    $('mList').querySelectorAll('li').forEach(li => {
      const s = li.querySelector('select'), b = li.querySelector('button');
      s.value = choice[li.dataset.lane] ?? ''; b.disabled = s.value === '';
      s.onchange = () => { if (s.value === '') delete choice[li.dataset.lane]; else choice[li.dataset.lane] = +s.value; b.disabled = s.value === ''; if (s.value) hearFile(scope[s.value]); };
      b.onclick = () => hearFile(scope[s.value]);
    });
  };
  draw();
  if ($('mFolder')) $('mFolder').onchange = draw;
  $('mGo').onclick = async () => {
    const jobs = Object.entries(choice), my = visit, pieces = {}, failed = [];
    if (!jobs.length) { $('mMsg').textContent = 'Choose a file for at least one drum.'; return; }
    $('mGo').disabled = true;
    for (const [i, [lane, n]] of jobs.entries()) {
      $('mMsg').textContent = `Loading ${i + 1} of ${jobs.length}…`;
      try { const { sample, file } = await kits.addSample(await scope[n].blob(), scope[n].name); pieces[lane] = { sample, file }; }
      catch (err) { failed.push(err.message); }
      if (my !== visit) return;                // you left this screen: stop
    }
    if (!Object.keys(pieces).length) { $('mMsg').textContent = failed[0]; $('mGo').disabled = false; return; }
    if (kit) { for (const [lane, p] of Object.entries(pieces)) kits.setPiece(kitId, lane, { ...p, from: null }); kitScreen(kitId); }
    else {
      const made = kits.newKit($('mName').value, $('mFrom').value, pieces);
      history.pushState(null, '', '#sounds/' + made.id); kitScreen(made.id);   // straight to it, no reload of the screen
    }
    // Written on the page, not in a toast: a reason a file failed needs time to read.
    $('kMsg').textContent = `Loaded ${Object.keys(pieces).length} sound${Object.keys(pieces).length === 1 ? '' : 's'}.${failed.length ? ` ${failed.length} didn't load: ${failed[0]}` : ''}`;
  };
}

/** Play a file as it is, before it's part of a kit. */
async function hearFile(f) {
  start();
  try {
    const blob = await f.blob();
    const pcm = /\.(aif|aiff|aifc)$/i.test(f.name) ? parseAiff(await blob.arrayBuffer(), f.name.split('/').pop()) : await decodeFile(blob);
    const buf = new AudioBuffer({ length: pcm.channels[0].length, numberOfChannels: pcm.channels.length, sampleRate: pcm.sampleRate });
    pcm.channels.forEach((c, i) => buf.copyToChannel(c, i));
    const src = audio.ctx.createBufferSource(); src.buffer = buf; src.connect(audio.kitBus);
    src.start(); src.stop(audio.now + 6);      // enough to judge a hit, short enough if it's a loop
  } catch (err) { if ($('mMsg')) $('mMsg').textContent = err instanceof DOMException ? `The browser couldn't read ${f.name}.` : err.message; }
}

export default {
  id: 'sounds', title: 'Sounds',
  mount(root, app, rest) { el = root; window.addEventListener('kitchange', onKit); window.addEventListener('recorded', onRecorded); this.route(rest || []); },
  route([id]) { if (id) kitScreen(decodeURIComponent(id)); else listScreen(); },
  unmount() { visit++; clearTimeout(toastTimer); window.removeEventListener('kitchange', onKit); window.removeEventListener('recorded', onRecorded); el = null; }
};
