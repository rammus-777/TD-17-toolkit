/* =====================================================================
   songs/view.js — the Song library and the Stem lab
   ---------------------------------------------------------------------
   #songs           your songs, with status and when you last played them
   #songs/<id>      one song, in two tabs:
     Practice  (the Stem lab) play along with the song or its stems:
               waveform, speed without pitch change, loops and sections,
               the click locked to the song, mixer (drumless …), splitting
               into stems, saving stems as WAV, the practice log.
     About     details (with where they came from), Spotify, links,
               sheet music and other files, and your journal.

   WHERE THINGS ARE KEPT
   - Song details: store.data.songs (in your backup file).
   - Audio, stems, attachments: IndexedDB via media.js (this device only).
   - Moving stems to another device: "Save stems as WAV" here, then
     "Add stem files" there.
   ===================================================================== */

import { store, esc, fmtDay, save } from '../../core/storage.js';
import { media, packPCM, unpackPCM, newId, fmtBytes } from '../../core/media.js';
import { decodeFile, wavBlob, saveBlob, fileName, fmtTime, RATE } from '../../core/audiofile.js';
import { detectTempo } from '../../core/bpm.js';
import { mapFor, setOne, setLine, shiftMap } from '../../core/tempomap.js';
import { beatInfo, setMeter, sameMeters, nameOfMeter, speedTempos } from '../../core/meters.js';
import { logPanel, RATINGS } from '../../core/practice.js';
import { SongPlayer, MIN_RATE, MAX_RATE } from './player.js';
import { Wave, peaksOf } from './wave.js';
import { separate, modelReady, hasWebGPU, STEMS, STEM_NAMES, MODEL_MB, MODEL_URL } from './separate.js';
import { searchRecording, sortResults, KIND_NAMES, SORTS } from './lookup.js';
import * as spotify from './spotify.js';
import { DrumPanel } from './drumedit.js';
import { MeterPanel } from './meterpanel.js';
import { FinderPanel } from '../finder/panel.js';
import { refresh as refreshFinds, itemsInSongs } from '../finder/library.js';

export const STATUS = [
  ['wishlist', 'Want to learn'], ['learning', 'Learning'], ['practicing', 'Practicing'],
  ['polishing', 'Polishing'], ['done', 'Got it']
];
const statusName = k => (STATUS.find(s => s[0] === k) || STATUS[1])[1];
const METERS = ['4/4', '3/4', '6/8', '12/8', '5/4', '7/8', '2/4', '6/4', '7/4', '5/8', '9/8'];

let el, app, player = null, wave = null, log = null, raf = 0;
let song = null, tab = 'practice';
let loaded = null;     // { key, songId, peaks, names }: what the player has loaded
let job = null;        // a running stem separation
let solo = null;       // name of the soloed stem, if any
let urls = [];         // object URLs to release when leaving a page
let bound = null;      // the player event handlers this page added (removed before re-adding)
let drums = null;      // the drum transcription panel (drumedit.js)
let meterPanel = null; // where the meter changes (meterpanel.js)

const songs = () => store.data.songs;
// The model's address. Normally the Hugging Face copy; can be pointed at
// another copy (a self-hosted one, or a test model) via the "modelUrl" setting.
const modelUrl = () => store.ui('modelUrl') || MODEL_URL;
const byId = id => songs().find(s => s.id === id);
const touch = s => { s.updated = Date.now(); save(); };
const q = s => el.querySelector(s);
const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

export default {
  id: 'songs', title: 'Songs',
  mount(root, a, rest = []) {
    el = root; app = a;
    app.onSpace = () => { if (song && player?.node && tab === 'practice') { player.toggle(); return true; } return false; };
    this.route(rest);
  },
  route(rest = []) {
    const id = rest[0];
    if (id && byId(id)) openSong(byId(id), rest[1]);
    else showList();
  },
  unmount() {
    cancelAnimationFrame(raf);
    job?.cancel(); job = null;
    player?.dispose(); player = app.songPlayer = null;
    wave?.dispose(); wave = null;
    log?.dispose(); log = null;
    freeUrls();
    app.onSpace = null;
    song = null; loaded = null;
  }
};

/* =====================================================================
   THE LIST
   ===================================================================== */

function lastPlayed(s) {
  const mine = store.data.sessions.filter(x => x.item === 'song:' + s.id);
  return mine.length ? Math.max(...mine.map(x => x.at)) : 0;
}

async function showList() {
  leaveSong();
  const filter = store.ui('songFilter') || 'all';
  const term = (store.ui('songSearch') || '').toLowerCase();
  // Only songs that contain one technique? (A choice that no longer exists shows everything.)
  const inSongs = itemsInSongs(), uses = inSongs.some(([k]) => k === store.ui('songUses')) ? store.ui('songUses') : '';
  const list = songs()
    .filter(s => filter === 'all' || s.status === filter)
    .filter(s => !uses || s.found?.items[uses] && s.found.items[uses].sure !== 'maybe')
    .filter(s => !term || `${s.title} ${s.artist}`.toLowerCase().includes(term))
    .sort((x, y) => (lastPlayed(y) || y.updated || 0) - (lastPlayed(x) || x.updated || 0));
  el.innerHTML = `
    <div class="page">
      <header class="dhead"><div><p class="kicker">Song library</p><h1>Songs</h1></div>
        <button id="sNew" class="primary">+ Add song</button></header>
      <form id="sAdd" class="form addsong" hidden>
        <div class="trow">
          <label class="grow">Title <input id="sTitle" type="text" required placeholder="One Armed Scissor"></label>
          <label class="grow">Artist <input id="sArtist" type="text" placeholder="At the Drive-In"></label>
        </div>
        <div class="trow"><button class="primary">Add</button><button type="button" id="sCancel">Cancel</button></div>
      </form>
      <div class="trow filters">
        <input id="sSearch" type="search" placeholder="Search your songs" value="${esc(store.ui('songSearch') || '')}" aria-label="Search songs">
        <div class="chips" id="sFilter">${[['all', 'All'], ...STATUS].map(([k, n]) => `<button data-f="${k}" aria-pressed="${k === filter}">${n}</button>`).join('')}</div>
        ${inSongs.length ? `<label>With <select id="sUses"><option value="">any technique</option>${[...new Set(inSongs.map(x => x[1].group))].map(g => `<optgroup label="${esc(g)}">${inSongs.filter(x => x[1].group === g).map(([k, it, n]) => `<option value="${esc(k)}" ${k === uses ? 'selected' : ''}>${esc(it.name)} (${n})</option>`).join('')}</optgroup>`).join('')}</select></label>` : ''}
      </div>
      ${list.length ? `<ul class="songlist">${list.map(s => {
        const lp = lastPlayed(s);
        return `<li><a href="#songs/${s.id}" class="${s.cover ? 'hascover' : ''}">
          ${s.cover ? `<img src="${esc(s.cover)}" alt="" width="56" height="56" loading="lazy">` : ''}
          <span class="st st-${s.status}">${statusName(s.status)}</span>
          <b>${esc(s.title)}</b><span class="by">${esc(s.artist || '')}</span>
          <span class="meta">${s.bpm ? `${s.bpm} BPM · ` : ''}${s.audio?.stems?.length ? 'Stems' : s.audio ? 'Audio' : 'No audio yet'}${s.drums ? ' · Drums written out' : ''}${lp ? ` · played ${fmtDay(lp)}` : ''}</span></a></li>`;
      }).join('')}</ul>` : `<p class="empty">${songs().length ? 'No songs match.' : 'No songs yet. Add the first one you\'re working on.'}</p>`}
      <p class="hint" id="sUsage"></p>
    </div>`;
  q('#sNew').onclick = () => { q('#sAdd').hidden = false; q('#sTitle').focus(); };
  q('#sCancel').onclick = () => { q('#sAdd').hidden = true; };
  q('#sAdd').onsubmit = e => {
    e.preventDefault();
    const s = { id: newId(), title: q('#sTitle').value.trim(), artist: q('#sArtist').value.trim(), status: 'learning',
      meter: [4, 4], rate: 1, links: [], files: [], sections: [], mix: {}, created: Date.now(), updated: Date.now() };
    if (!s.title) return;
    songs().push(s); save();
    location.hash = `#songs/${s.id}/about`;
  };
  q('#sSearch').oninput = e => { store.ui('songSearch', e.target.value); showListSoon(); };
  q('#sFilter').onclick = e => { const b = e.target.closest('button'); if (b) { store.ui('songFilter', b.dataset.f); showList(); } };
  const us = q('#sUses'); if (us) us.onchange = e => { store.ui('songUses', e.target.value); showList(); };
  if (uses) for (const a of el.querySelectorAll('.songlist a')) a.addEventListener('click', () => store.ui('findOpen', uses));   // open it at that technique
  // Songs transcribed before the finder existed: look through them now, then show the choice.
  refreshFinds().then(() => { if (!song && q('#sFilter') && !us && itemsInSongs().length) showList(); });
  const u = await media.usage();
  if (u?.usage && q('#sUsage')) q('#sUsage').textContent = `Audio and files stored in this browser: ${fmtBytes(u.usage)}${u.quota ? ` of about ${fmtBytes(u.quota)} available` : ''}.`;
}
let listTimer;
function showListSoon() {
  clearTimeout(listTimer);
  listTimer = setTimeout(async () => {
    const pos = q('#sSearch')?.selectionStart;
    await showList();
    const s = q('#sSearch'); if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  }, 250);
}

/* =====================================================================
   ONE SONG
   ===================================================================== */

// Tidy up the page's pieces (but keep the loaded song if staying on it).
function clearPage() {
  cancelAnimationFrame(raf);
  drums?.dispose(); drums = null;
  log?.dispose(); log = null;
  wave?.dispose(); wave = null;
  freeUrls();
}
function leaveSong() {
  if (!song) return;
  clearPage();
  player?.dispose(); player = app.songPlayer = null; bound = null;
  loaded = null; song = null;
}

function openSong(s, t) {
  if (song !== s) { leaveSong(); song = s; solo = null; } else clearPage();
  tab = t === 'about' ? 'about' : t === 'practice' ? 'practice' : (s.audio ? 'practice' : 'about');
  store.ui('lastSong', s.id);
  el.innerHTML = `
    <div class="page song">
      <p class="crumb"><a href="#songs">← Songs</a></p>
      <header class="dhead"><div><p class="kicker">${esc(s.artist || 'Song')}</p><h1>${esc(s.title)}</h1></div>
        <label class="stpick">Status <select id="sStatus">${STATUS.map(([k, n]) => `<option value="${k}" ${k === s.status ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </header>
      <div class="tabs" role="tablist">
        <a role="tab" href="#songs/${s.id}/practice" aria-selected="${tab === 'practice'}">Practice</a>
        <a role="tab" href="#songs/${s.id}/about" aria-selected="${tab === 'about'}">About & journal</a>
      </div>
      <div id="sBody"></div>
    </div>`;
  q('#sStatus').onchange = e => { s.status = e.target.value; touch(s); };
  if (tab === 'practice') practiceTab(s); else aboutTab(s);
}

/* ---------------------------------------------------------------------
   PRACTICE (the Stem lab)
   --------------------------------------------------------------------- */

async function practiceTab(s) {
  const body = q('#sBody');
  if (!s.audio) {
    body.innerHTML = `
      <section class="addaudio">
        <h2>Add the song's audio</h2>
        <p>Pick an audio file of the song from this device: mp3, FLAC, WAV, M4A or OGG (for example a track ripped from your CD).
          Spotify songs can't be used here: Spotify doesn't let apps record or process its audio.</p>
        <label class="filebtn primary">Choose audio file <input type="file" id="sFile" accept="audio/*,.flac,.m4a,.mp3,.wav,.ogg" hidden></label>
        <p class="hint">Already split this song somewhere else (the Toolkit on another device, Ableton …)?
          <label class="linkish">Add stem files instead <input type="file" id="sStemFiles" accept="audio/*,.flac,.wav,.mp3" multiple hidden></label></p>
        <p class="saved" id="sMsg" role="status"></p>
      </section>`;
    q('#sFile').onchange = e => e.target.files[0] && addAudio(s, e.target.files[0]);
    q('#sStemFiles').onchange = e => e.target.files.length && addStemFiles(s, [...e.target.files]);
    return;
  }
  const hasStems = !!s.audio.stems?.length;
  body.innerHTML = `
    <section class="player">
      <canvas id="sWave" class="wave" aria-label="Waveform: tap to jump, drag to choose a loop"></canvas>
      <div class="trow ptrow">
        <button id="sPlay" class="bigplay" disabled>Loading…</button>
        <button id="sBack" aria-label="Back to start of loop or song">⏮</button>
        <button id="sRew" aria-label="Back 5 seconds">−5s</button>
        <button id="sFwd" aria-label="Forward 5 seconds">+5s</button>
        <span class="ptime"><b id="sPos">0:00</b> / <span id="sDur">${fmtTime(s.audio.duration)}</span></span>
        <label class="zoom">Zoom <select id="sZoom"><option value="0">Whole song</option><option value="30">30 s</option><option value="10">10 s</option></select></label>
      </div>
      <p class="hint">Tap the waveform to jump there, drag across it to choose a loop.</p>

      <div class="pgrid">
        <div class="pbox">
          <h3>Speed</h3>
          <div class="trow"><button id="sSlower">−5%</button><b id="sRate" class="big"></b><button id="sFaster">+5%</button></div>
          <input type="range" id="sRateR" min="${MIN_RATE * 100}" max="${MAX_RATE * 100}" step="1" aria-label="Speed">
          <p class="hint" id="sRateHint"></p>
        </div>
        <div class="pbox">
          <h3>Loop</h3>
          <div class="trow">
            <label class="chk"><input type="checkbox" id="sLoopOn"> Loop</label>
            <button id="sSetA">Start here</button><button id="sSetB">End here</button>
          </div>
          <p class="hint" id="sLoopText"></p>
          <label class="chk"><input type="checkbox" id="sSnap"> Snap to beats</label>
        </div>
        <div class="pbox">
          <h3>Click</h3>
          <label class="chk"><input type="checkbox" id="sClick"> Click with the song</label>
          <label class="chk"><input type="checkbox" id="sCountIn"> Count-in bar</label>
          <p class="hint" id="sClickHint"></p>
        </div>
      </div>
    </section>

    <section class="mixer">
      <h2>Mixer</h2>
      ${hasStems ? `<div class="seg" id="sPresets"><button data-p="all">Everything</button><button data-p="drumless">Drumless</button><button data-p="drums">Drums only</button></div>` : ''}
      <div id="sTracks"></div>
      <label class="vol">Song volume <input type="range" id="sVol" min="0" max="100"></label>
    </section>

    <section class="stems" id="sStems"></section>

    <section class="drums" id="sDrums"></section>

    <section class="finder" id="sFinder" hidden></section>

    <section class="tempo">
      <h2>Tempo and beats</h2>
      <div class="trow">
        <label>BPM <input type="number" id="sBpm" min="20" max="400" step="0.1" inputmode="decimal" value="${s.bpm || ''}" placeholder="?"></label>
        <button id="sBpmSave" class="primary" disabled>Save</button>
        <button id="sHalf" title="Half the tempo">÷2</button><button id="sDouble" title="Double the tempo">×2</button>
        <button id="sTap">Tap</button>
        <button id="sDetect">Detect from audio</button>
        <label>Meter <select id="sMeter"></select></label>
      </div>
      <p class="hint" id="sBpmSrc"></p>
      <div class="trow">
        <button id="sDownbeat">Beat 1 is here (at the playhead)</button>
        <button id="sEarlier" aria-label="Beats 10 ms earlier">◀ 10 ms</button><button id="sLater" aria-label="Beats 10 ms later">10 ms ▶</button>
      </div>
      <label class="chk" id="sFollowBox" hidden><input type="checkbox" id="sFollow"> Follow the band as it speeds up and slows down</label>
      <p class="hint" id="sFollowHint" hidden></p>
      <details class="meterbox" id="sMeters"><summary></summary><div></div></details>
      <p class="hint">Turn the click on and listen: if it drifts or sits between beats, nudge it, tap again, or use ÷2 / ×2.</p>
    </section>

    <section class="sections">
      <h2>Sections</h2>
      <ul class="seclist" id="sSecs"></ul>
      <form class="trow" id="sSecAdd">
        <input type="text" id="sSecName" placeholder="Name, e.g. Verse 1, Fill into chorus" aria-label="Section name">
        <button class="primary">Save the loop as a section</button>
      </form>
    </section>

    <section class="logit" id="sLog"></section>`;

  // Controls that don't need the audio.
  setupTempo(s);
  setupSections(s);
  log = logPanel(q('#sLog'), app, () => songLogItem(s), () => {});

  // The player.
  if (!player) player = app.songPlayer = new SongPlayer(app);
  player.beat = beatInfo(s);
  player.rate = s.rate || 1;
  player.loop = s.loop?.b > s.loop?.a ? { on: !!s.loop.on, a: s.loop.a, b: s.loop.b } : { on: false, a: 0, b: 0 };
  // The click plays with the song only when "Click with the song" is ticked
  // (off by default): otherwise the song and the metronome are independent.
  player.click = !!s.bpm && store.ui('songClick') === true;
  player.countIn = store.ui('songCountIn') === true;      // the song's own count-in setting (off unless chosen)
  player.setVolume(store.settings.songVolume ?? 0.9);
  wave = new Wave(q('#sWave'), {
    onSeek: sec => player.seek(sec),
    onLoop: (a, b) => setLoop(s, snap(s, a), snap(s, b), true)
  });
  wave.beat = player.beat; wave.sections = s.sections || []; wave.loop = player.loop;
  bindPlayer(s);
  renderStems(s);
  // Already loaded (just switched tabs)? Then don't decode it all again.
  const key = [s.id, (s.audio.stems || []).join(','), s.audio.added, s.audio.split?.at].join('|');
  try {
    if (loaded?.key === key && player.node) {
      wave.set(loaded.peaks, player.duration);
      renderTracks(s);
      q('#sPlay').disabled = false; syncPlay(); tick();
    } else await loadAudio(s, key);
    if (song === s && q('#sDrums')) {
      // What's in the drum part: blast beats, double bass, what you practice … (modules/finder).
      const finder = new FinderPanel(q('#sFinder'), { song: s, go: (a, b) => {
        const g = beatInfo(s).grid, t = Math.max(0, g.secAt(a));
        setLoop(s, t, g.secAt(b), true); player.seek(t); drums.showBeats(a);
        q('#sDrums').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } });
      drums = new DrumPanel(q('#sDrums'), { song: s, app, player, onScore: sc => finder.setScore(sc), onChange: what => {
        touch(s);
        if (what === 'tempo') {         // the transcriber found the tempo, or the meter was changed there: show it everywhere
          q('#sBpm').value = s.bpm || ''; showTempo(s); showMeter(s);
          wave.beat = beatInfo(s); wave.draw(); showRate(s); showClickHint(s); showLoop(s);
        }
      } });
    }
  } catch (err) {
    q('#sPlay').textContent = 'Can\'t play';
    q('#sStems').innerHTML = `<p class="warn">Couldn't load this song's audio: ${esc(err.message)}</p>`;
  }
}

function songLogItem(s) {
  const r = player?.rate ?? s.rate ?? 1, pct = Math.round(r * 100);
  const bpm = s.bpm ? Math.round(s.bpm * r) : 0;
  return {
    item: 'song:' + s.id, name: s.title, meter: s.meter || [4, 4],
    hint: `At ${pct}% speed${bpm ? ` (${bpm} BPM)` : ''}. How did it go?`,
    extra: { speed: r, bpm: bpm || 0, shown: bpm ? String(bpm) : `${pct}%`, unit: bpm ? '♩' : 'speed' }
  };
}

/** Load the song (or its stems) from storage into the player and waveform. */
async function loadAudio(s, key) {
  const tracks = [];
  let original = null;
  if (s.audio.stems?.length) {
    for (const name of s.audio.stems) {
      const p = await media.get(`${s.id}:stem:${name}`);
      if (p) tracks.push({ name, channels: unpackPCM(p) });
    }
  }
  if (!tracks.length) {
    original = await media.get(`${s.id}:original`);
    if (!original) throw new Error('the audio is missing from this browser (was it added on another device?)');
    const d = await decodeFile(original);
    tracks.push({ name: 'song', channels: d.channels });
    if (!s.audio.duration) { s.audio.duration = d.duration; touch(s); }
  }
  if (song !== s) return;                        // left the page meanwhile
  const peaks = peaksOf(tracks.flatMap(t => t.channels));
  // Keep only what's small. Saving stems or detecting the tempo reads
  // them from storage again, so a long song doesn't sit in memory twice.
  loaded = { key, songId: s.id, packed: null, peaks, names: tracks.map(t => t.name) };
  wave.set(peaks, tracks[0].channels[0].length / RATE);
  await player.load(tracks);
  if (song !== s) return;
  renderTracks(s);
  const b = q('#sPlay'); b.disabled = false; syncPlay();
  tick();
}

function bindPlayer(s) {
  const on = (id, ev, fn) => { const x = q(id); if (x) x[ev] = fn; };
  on('#sPlay', 'onclick', () => player.toggle());
  on('#sBack', 'onclick', () => player.seek(player.loop.on ? player.loop.a : 0));
  on('#sRew', 'onclick', () => player.seek(player.position() - 5));
  on('#sFwd', 'onclick', () => player.seek(player.position() + 5));
  on('#sZoom', 'onchange', e => { wave.zoom = +e.target.value; wave.draw(); });
  // Speed
  const setRate = r => { player.setRate(r); s.rate = player.rate; touch(s); showRate(s); };
  on('#sSlower', 'onclick', () => setRate(Math.round(player.rate * 20 - 1) / 20));
  on('#sFaster', 'onclick', () => setRate(Math.round(player.rate * 20 + 1) / 20));
  on('#sRateR', 'oninput', e => setRate(e.target.value / 100));
  if (bound) { player.removeEventListener('rate', bound.rate); player.removeEventListener('state', bound.state); }
  bound = { rate: () => { s.rate = player.rate; touch(s); showRate(s); log?.refresh(); }, state: syncPlay };
  player.addEventListener('rate', bound.rate);
  player.addEventListener('state', bound.state);
  showRate(s);
  // Loop
  on('#sLoopOn', 'onchange', e => setLoop(s, player.loop.a, player.loop.b, e.target.checked));
  on('#sSetA', 'onclick', () => setLoop(s, snap(s, player.position()), Math.max(player.loop.b, snap(s, player.position()) + 1), true));
  on('#sSetB', 'onclick', () => setLoop(s, Math.min(player.loop.a, snap(s, player.position()) - 1), snap(s, player.position()), true));
  q('#sSnap').checked = store.ui('songSnap') !== false;
  on('#sSnap', 'onchange', e => store.ui('songSnap', e.target.checked));
  showLoop(s);
  // Click
  q('#sClick').checked = player.click; q('#sCountIn').checked = player.countIn;
  on('#sClick', 'onchange', e => { player.click = e.target.checked; store.ui('songClick', e.target.checked); showClickHint(s); if (player.playing) { player.pause(); player.play(); } });
  on('#sCountIn', 'onchange', e => { player.countIn = e.target.checked; store.ui('songCountIn', e.target.checked); });
  showClickHint(s);
  // Volume
  q('#sVol').value = Math.round((store.settings.songVolume ?? 0.9) * 100);
  on('#sVol', 'oninput', e => { const v = e.target.value / 100; player.setVolume(v); store.set('songVolume', v); });
}

function syncPlay() {
  const b = q('#sPlay'); if (!b || b.disabled) return;
  b.textContent = player.playing ? 'Pause' : 'Play'; b.classList.toggle('on', player.playing);
}

function showRate(s) {
  const r = player.rate, pct = Math.round(r * 100);
  q('#sRate').textContent = `${pct}%`;
  q('#sRateR').value = pct;
  q('#sRateHint').textContent = s.bpm ? `${s.tempos ? 'Starts at ' : ''}${Math.round(s.bpm * r * 10) / 10} BPM (original ${s.bpm})` : 'Set the BPM below to see the tempo.';
}

function showClickHint(s) {
  const x = q('#sClickHint'); if (!x) return;
  q('#sClick').disabled = q('#sCountIn').disabled = !s.bpm;
  x.textContent = !s.bpm ? 'Needs the song\'s BPM (below).'
    : player?.click ? 'The click follows the song at any speed, and the tempo +/− in the bottom bar changes the song\'s speed.'
    : 'Off: the song and the metronome in the bottom bar play separately. Tick it to lock the click to the song.';
}

/* ---- loops ---- */
function snap(s, sec) {
  if (!s.bpm || store.ui('songSnap') === false) return Math.max(0, sec);
  const g = beatInfo(s).grid;
  return Math.max(0, g.secAt(beatInfo(s).bars.nearest(g.beatAt(sec))));
}
function setLoop(s, a, b, on) {
  a = Math.max(0, a); b = Math.min(player.duration || s.audio?.duration || b, b);
  if (b <= a) { b = a + (s.bpm ? 240 / s.bpm : 4); }
  player.setLoop(on, a, b);
  s.loop = { on: player.loop.on, a, b }; touch(s);
  wave.loop = player.loop; wave.draw();
  showLoop(s);
}
function showLoop(s) {
  const { on, a, b } = player.loop;
  q('#sLoopOn').checked = on;
  const beat = beatInfo(s), bars = beat && b > a ? beat.bars.pos(beat.grid.beatAt(b)) - beat.bars.pos(beat.grid.beatAt(a)) : 0;
  q('#sLoopText').textContent = b > a ? `${fmtTime(a)} – ${fmtTime(b)}${bars ? ` · ${Math.round(bars * 100) / 100} bars` : ''}` : 'Drag across the waveform, or use the buttons while it plays.';
}

/* ---- the mixer ---- */
function stemGain(s, name) {
  const m = s.mix?.[name] || {};
  if (solo) return name === solo ? (m.vol ?? 1) : 0;
  return m.mute ? 0 : (m.vol ?? 1);
}
function applyMix(s) { for (const name of player.names) player.setGain(name, stemGain(s, name)); }
function renderTracks(s) {
  const box = q('#sTracks'); if (!box) return;
  s.mix = s.mix || {};
  box.innerHTML = player.names.map(name => {
    const m = s.mix[name] || {};
    return `<div class="track${player.names.length > 1 ? '' : ' single'}" data-n="${name}">
      <span class="tname">${esc(STEM_NAMES[name] || name)}</span>
      ${player.names.length > 1 ? `<button class="mute" aria-pressed="${!!m.mute}">Mute</button><button class="solo" aria-pressed="${solo === name}">Solo</button>` : ''}
      <input type="range" min="0" max="150" value="${Math.round((m.vol ?? 1) * 100)}" aria-label="${esc(STEM_NAMES[name] || name)} volume">
    </div>`;
  }).join('');
  box.onclick = e => {
    const row = e.target.closest('.track'); if (!row) return;
    const n = row.dataset.n; s.mix[n] = s.mix[n] || {};
    if (e.target.classList.contains('mute')) s.mix[n].mute = !s.mix[n].mute;
    else if (e.target.classList.contains('solo')) solo = solo === n ? null : n;
    else return;
    touch(s); applyMix(s); renderTracks(s);
  };
  box.oninput = e => {
    const row = e.target.closest('.track'); if (!row) return;
    const n = row.dataset.n; s.mix[n] = { ...(s.mix[n] || {}), vol: e.target.value / 100 };
    touch(s); applyMix(s);
  };
  const pre = q('#sPresets');
  if (pre) pre.onclick = e => {
    const p = e.target.closest('button')?.dataset.p; if (!p) return;
    solo = null;
    for (const n of player.names) s.mix[n] = { ...(s.mix[n] || {}), mute: p === 'drumless' ? n === 'drums' : p === 'drums' ? n !== 'drums' : false };
    touch(s); applyMix(s); renderTracks(s);
  };
  applyMix(s);
}

/* ---- stems: split, save, add, remove ---- */
async function renderStems(s) {
  const box = q('#sStems'); if (!box) return;
  const hasStems = !!s.audio.stems?.length;
  if (job?.songId === s.id) { progressBox(); return; }   // a split is running: show its progress
  const [cached, gpu] = await Promise.all([modelReady(modelUrl()), hasWebGPU()]);
  if (song !== s || !q('#sStems')) return;
  box.innerHTML = hasStems ? `
      <h2>Stems</h2>
      <p>Split into ${s.audio.stems.map(n => STEM_NAMES[n] || n).join(', ')}.</p>
      <div class="trow">
        <button id="sSaveStems">Save stems as WAV</button>
        <button id="sSaveMix">Save the current mix as WAV</button>
        <label class="filebtn">Replace with stem files <input type="file" id="sStemFiles" accept="audio/*,.flac,.wav,.mp3" multiple hidden></label>
        <button id="sDropStems" class="danger">Remove stems</button>
      </div>
      <p class="hint">WAV files open in Ableton and any other audio app. "Current mix" uses the mixer settings above (for example drumless), at normal speed.</p>`
    : `
      <h2>Split into stems</h2>
      <p>Separates drums, bass, vocals and guitars/other, so you can play along drumless, hear the drums on their own, or slow down just the part you're learning.</p>
      <ul class="hint">
        <li>${cached ? 'The separation model is already downloaded.' : `The first time, this downloads the separation model (about ${MODEL_MB} MB, once). Wi-Fi recommended.`}</li>
        <li>${gpu ? 'This browser can use the graphics chip, so it should take a few minutes.' : 'This browser can\'t use the graphics chip here, so it runs on the processor: it works, but can take a long time (often 15–40 minutes for a song on a phone). A computer with Chrome, Edge or Firefox is much faster.'}</li>
        <li>Keep this page open while it works. Your original audio is kept either way.</li>
      </ul>
      <div class="trow">
        <button id="sSplit" class="primary">Split into stems</button>
        <label class="filebtn">Add stem files instead <input type="file" id="sStemFiles" accept="audio/*,.flac,.wav,.mp3" multiple hidden></label>
      </div>`;
  const on = (id, fn) => { const x = q(id); if (x) x.onclick = fn; };
  on('#sSplit', () => runSplit(s));
  on('#sSaveStems', () => saveStems(s));
  on('#sSaveMix', () => saveMix(s));
  on('#sDropStems', async e => {
    const b = e.target;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to remove the stems (the original stays)'; return; }
    await media.delPrefix(`${s.id}:stem:`);
    s.audio.stems = []; touch(s);
    if (!await media.get(`${s.id}:original`)) s.audio = null;
    openSong(s, 'practice');
  });
  const f = q('#sStemFiles'); if (f) f.onchange = e => e.target.files.length && addStemFiles(s, [...e.target.files]);
}

function progressBox() {
  const box = q('#sStems'); if (!box) return;
  box.innerHTML = `<h2>Splitting into stems…</h2>
    <progress id="sProg" max="1" value="${job?.last?.value || 0}"></progress>
    <p id="sProgText" class="hint">${esc(job?.last?.text || 'Getting ready…')}</p>
    <button id="sCancelSplit">Cancel</button>`;
  q('#sCancelSplit').onclick = () => job?.cancel();
}

async function runSplit(s) {
  if (job) { q('#sStems').innerHTML = '<p class="warn">Another song is being split right now. Wait for it to finish (or cancel it on that song).</p>'; return; }
  job = { songId: s.id, last: null, cancel() {} };
  progressBox();
  try {
    await media.persist();
    const original = await media.get(`${s.id}:original`);
    if (!original) throw new Error('the original audio isn\'t on this device');
    const { channels } = await decodeFile(original);
    let tSep = 0;
    const show = (value, text) => {
      job.last = { value, text };
      const prog = q('#sProg'), txt = q('#sProgText');
      if (prog && song === s) { prog.value = value; txt.textContent = text; }
    };
    const run = separate(channels, {
      modelUrl: modelUrl(),
      onProgress: p => {
        if (p.phase === 'download') show(p.done / p.total * 0.3, `Downloading the model: ${fmtBytes(p.done)} of ${fmtBytes(p.total)}`);
        else if (p.phase === 'model-cached' || p.phase === 'loading') show(0.3, `Starting the model (${p.backend === 'webgpu' ? 'graphics chip' : p.backend === 'wasm' ? 'processor' : '…'})…`);
        else if (p.phase === 'separate' && p.total > 1) {
          if (!tSep) tSep = performance.now();
          const el = (performance.now() - tSep) / 1000, left = p.done ? el / p.done * (p.total - p.done) : 0;
          show(0.3 + 0.7 * p.done / p.total, `Separating: part ${p.done} of ${p.total}${p.done > 1 ? ` · about ${Math.max(1, Math.ceil(left / 60))} min left` : ''}`);
        }
      }
    });
    job.cancel = run.cancel;
    const r = await run.promise;
    job = null;
    const t = q('#sProgText'); if (t && song === s) t.textContent = 'Saving the stems…';
    for (const name of STEMS) await media.put(`${s.id}:stem:${name}`, packPCM(r.stems[name], RATE));
    s.audio.stems = [...STEMS];
    s.audio.split = { at: Date.now(), backend: r.backend, seconds: Math.round(r.seconds), by: 'Demucs v4 (HTDemucs) in the browser' };
    s.mix = { ...(s.mix || {}) };
    touch(s);
    if (song === s) openSong(s, 'practice');
  } catch (err) {
    job = null;
    if (song !== s) return;
    const cancelled = err.message === 'cancelled';
    const box2 = q('#sStems');
    if (box2) box2.innerHTML = `<p class="${cancelled ? 'hint' : 'warn'}">${cancelled ? 'Cancelled. Nothing was changed.' : `The split didn't work: ${esc(err.message)}`}</p>`;
    setTimeout(() => song === s && renderStems(s), cancelled ? 1500 : 8000);
  }
}

async function saveStems(s) {
  for (const name of s.audio.stems) {
    const p = loaded?.packed?.[name] || await media.get(`${s.id}:stem:${name}`);
    if (p) saveBlob(wavBlob(unpackPCM(p), p.sampleRate), fileName(`${s.title} - ${STEM_NAMES[name] || name}.wav`));
  }
}

async function saveMix(s) {
  let out = null, sr = RATE, desc = [];
  for (const name of s.audio.stems) {
    const g = stemGain(s, name); if (!g) continue;
    const p = loaded?.packed?.[name] || await media.get(`${s.id}:stem:${name}`); if (!p) continue;
    const ch = unpackPCM(p); sr = p.sampleRate;
    if (!out) out = ch.map(c => new Float32Array(c.length));
    ch.forEach((c, i) => { for (let j = 0; j < c.length; j++) out[i][j] += c[j] * g; });
    desc.push(STEM_NAMES[name] || name);
  }
  if (!out) return;
  const tag = desc.length === s.audio.stems.length ? 'mix' : s.audio.stems.length - desc.length === 1 && !desc.includes('Drums') ? 'drumless' : desc.join(' + ');
  saveBlob(wavBlob(out, sr), fileName(`${s.title} - ${tag}.wav`));
}

async function addAudio(s, file) {
  const msg = q('#sMsg');
  msg.textContent = 'Reading the file…';
  try {
    const d = await decodeFile(file);
    await media.persist();
    await media.put(`${s.id}:original`, file);
    s.audio = { name: file.name, type: file.type, size: file.size, duration: d.duration, added: Date.now(), stems: [] };
    if (!s.length) s.length = Math.round(d.duration);
    touch(s);
    openSong(s, 'practice');
  } catch (err) {
    msg.textContent = `That file couldn't be read as audio (${err.message}). Try mp3, FLAC or WAV.`;
  }
}

// Stem files from elsewhere: named by what's in the file name.
function stemNameFor(file) {
  const n = file.name.toLowerCase();
  if (/drum/.test(n)) return 'drums';
  if (/bass/.test(n)) return 'bass';
  if (/vocal|voice|vox/.test(n)) return 'vocals';
  if (/other|guitar|gtr|keys|piano|synth|instrument/.test(n)) return 'other';
  return n.replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').slice(0, 24) || 'stem';
}
async function addStemFiles(s, files) {
  const status = q('#sMsg') || q('#sStems');
  const say = t => { if (status) status.textContent = t; };
  try {
    say('Reading the stem files…');
    const decoded = [];
    for (const f of files) decoded.push({ name: stemNameFor(f), ...(await decodeFile(f)) });
    // All stems must be the same length: pad short ones with silence.
    const len = Math.max(...decoded.map(d => d.channels[0].length));
    await media.persist();
    await media.delPrefix(`${s.id}:stem:`);
    const names = [];
    for (const d of decoded) {
      let name = d.name, k = 2;
      while (names.includes(name)) name = `${d.name}-${k++}`;
      const ch = d.channels.map(c => { const o = new Float32Array(len); o.set(c); return o; });
      await media.put(`${s.id}:stem:${name}`, packPCM(ch, RATE));
      names.push(name);
    }
    s.audio = { ...(s.audio || { name: 'stems', added: Date.now() }), stems: names, duration: len / RATE,
      split: { at: Date.now(), by: 'stem files you added' } };
    touch(s);
    openSong(s, 'practice');
  } catch (err) { say(`Couldn't add those files: ${err.message}`); }
}

/* ---- tempo ---- */
/** What we know about the song's tempo, in words. */
function showTempo(s) {
  const src = q('#sBpmSrc'); if (!src) return;
  const m = s.tempoMap;
  src.textContent = !s.bpm ? 'Unknown. Type it, tap along, or detect it from the audio.'
    : m ? (m.low < m.high ? `The band moves between ${m.low} and ${m.high} BPM (${s.bpm} on average), and the beats follow it.` : `The beats follow the band, which stays close to ${s.bpm} BPM.`)
    : `${s.tempos ? `Starts at ${s.bpm} BPM and changes ${s.tempos.length === 1 ? 'once' : `${s.tempos.length} times`} (see below)` : `${s.bpm} BPM, ${s.bpmSource || 'entered'}`}${s.offset ? ` · beat 1 at ${s.offset.toFixed(3)} s` : ''}.`;
  // Following needs to know where the drum hits are, so it's offered once the drums are written out.
  const can = !!s.bpm && !!(m || s.drums);
  q('#sFollowBox').hidden = q('#sFollowHint').hidden = !can;
  q('#sFollow').checked = !!m; q('#sFollow').disabled = !!s.tempos;
  q('#sBpm').parentNode.firstChild.textContent = s.tempos ? 'Starts at BPM ' : 'BPM ';
  q('#sFollowHint').textContent = s.tempos ? 'Not needed: the beats follow the tempo changes you set. Remove those if you want to use this instead.'
    : m ? 'Typing, tapping or detecting a tempo goes back to one fixed tempo.' : 'For songs played without a click, where a fixed tempo drifts away from the music. It uses the drum transcription to find every beat.';
}
/** The meter menu (the one the song starts in), and how many changes of meter and tempo there are. */
function showMeter(s) {
  const menu = q('#sMeter'); if (!menu) return;
  const now = nameOfMeter(s.meter || [4, 4]), n = s.meters?.length || 0, t = s.tempos?.length || 0;
  menu.innerHTML = [...new Set([...METERS, now])].map(m => `<option ${m === now ? 'selected' : ''}>${m}</option>`).join('');
  menu.parentNode.firstChild.textContent = n ? 'Starts in ' : 'Meter ';
  q('#sMeters summary').textContent = n || t ? `${t ? n ? 'Meter and tempo' : 'Tempo' : 'Meter'} changes (${n + t})` : 'The meter or tempo changes during the song';
  meterPanel?.draw();
}
function setupTempo(s) {
  const showSrc = () => showTempo(s);
  const changed = () => {
    touch(s); showSrc();
    if (player) { player.beat = beatInfo(s); if (!s.bpm) player.click = false; }
    if (wave) { wave.beat = beatInfo(s); wave.draw(); }
    if (player?.playing) { player.pause(); player.play(); }
    drums?.load();                       // re-snaps the transcription to the new beat grid
    if (q('#sClick')) { q('#sClick').checked = player?.click; showClickHint(s); showRate(s); showLoop(s); }
  };
  const setBpm = (v, src) => {
    s.bpm = v ? Math.round(v * 10) / 10 : null; s.bpmSource = src;
    delete s.tempoMap;                   // a tempo you choose is a fixed one
    q('#sBpm').value = s.bpm || '';
    q('#sBpmSave').disabled = true;
    changed();
  };
  // Typing doesn't change anything until Save (or Enter): the song keeps
  // playing as it was while you try numbers.
  const bpmIn = q('#sBpm'), bpmSave = q('#sBpmSave');
  const dirty = () => {
    const v = bpmIn.value.trim() === '' ? null : Math.round(parseFloat(bpmIn.value) * 10) / 10;
    const same = v === (s.bpm || null);
    bpmSave.disabled = same;
    if (!same) q('#sBpmSrc').textContent = 'Not saved yet: press Save.';
    else showSrc();
  };
  bpmIn.oninput = dirty;
  const saveBpm = () => {
    const v = parseFloat(bpmIn.value);
    if (bpmIn.value.trim() !== '' && !(v >= 20 && v <= 400)) { q('#sBpmSrc').textContent = 'Enter a tempo between 20 and 400 BPM.'; return; }
    setBpm(bpmIn.value.trim() === '' ? null : v, 'entered');
    bpmSave.disabled = true;
    q('#sBpmSrc').textContent = s.bpm ? `Saved: ${s.bpm} BPM. Tick "Click with the song" above to hear the click locked to it.` : 'Tempo cleared.';
  };
  bpmSave.onclick = saveBpm;
  bpmIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveBpm(); } };
  const speed = (f, how) => {
    if (!s.bpm) return;
    // Tempo changes get faster too, and move to other bar numbers so that they stay where they are in the recording.
    const r = speedTempos(s, f); if (r.tempos) s.tempos = r.tempos; else delete s.tempos;
    setBpm(s.bpm * f, (s.bpmSource || 'entered') + how);
    if (!r.exact) q('#sBpmSrc').textContent += ' A tempo change wasn\'t on a bar line anymore, so it moved to the nearest one. Check the list below.';
  };
  q('#sHalf').onclick = () => speed(1 / 2, ', halved');
  q('#sDouble').onclick = () => speed(2, ', doubled');
  // A new { meter, meters } or { bpm, tempos }, from the form. The song can keep playing.
  // With a drum part open it goes through there, so that the notes move to the new beats and its Undo covers it.
  const useTiming = m => {
    if (m.meter && sameMeters(s, m)) return;
    if (drums?.score) { drums.setTiming(m); return; }
    if (m.bpm && m.bpm !== s.bpm) s.bpmSource = 'entered';
    for (const k in m) if (m[k]) s[k] = m[k]; else delete s[k];
    if (s.tempos) delete s.tempoMap;           // you say what the tempo is now, so stop following the band
    q('#sBpm').value = s.bpm || '';
    touch(s); showTempo(s); showMeter(s); showLoop(s); showRate(s);
    player.beat = beatInfo(s); wave.beat = beatInfo(s); wave.draw();
  };
  q('#sMeter').onchange = e => useTiming(setMeter(s, 0, e.target.value.split('/').map(Number)));
  meterPanel = new MeterPanel(q('#sMeters div'), {
    get: () => s, set: useTiming, one: () => 1, where: 'Bar at the playhead', at: () => player?.position() || 0,
    fit: bar => drums?.score ? drums.fitTempo(bar) : undefined,
    bar: () => { const b = beatInfo(s); return b && player ? b.bars.barAt(b.grid.beatAt(player.position())) : 0; }
  });
  q('#sMeters').ontoggle = () => { if (q('#sMeters').open) meterPanel.draw(); };
  showMeter(s);
  // Tap: the average gap between your last few taps.
  let taps = [];
  q('#sTap').onclick = () => {
    const t = performance.now();
    taps = taps.filter(x => t - x < 3000).concat(t).slice(-8);
    if (taps.length >= 3) {
      const gaps = taps.slice(1).map((x, i) => x - taps[i]);
      setBpm(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length), 'tapped');
    } else q('#sBpmSrc').textContent = 'Keep tapping on the beat…';
  };
  q('#sDetect').onclick = async () => {
    const b = q('#sDetect'); b.disabled = true; b.textContent = 'Listening…';
    try {
      // The drums stem gives the clearest beat, if we have it.
      let channels;
      if (s.audio?.stems?.includes('drums')) channels = unpackPCM(loaded?.packed?.drums || await media.get(`${s.id}:stem:drums`));
      else channels = (await decodeFile(await media.get(`${s.id}:original`))).channels;
      await new Promise(r => setTimeout(r, 30));      // let the button update first
      const r = detectTempo(channels, RATE, beatInfo({ bpm: 1, meter: s.meter })?.beatsPerBar || 4);
      if (!r) throw new Error('not enough audio');
      s.offset = r.offset;
      setBpm(r.bpm, `detected from the ${s.audio?.stems?.includes('drums') ? 'drums stem' : 'audio'}${r.confidence < 0.4 ? ' (not sure: check it with the click)' : ''}`);
    } catch (err) { q('#sBpmSrc').textContent = `Couldn't detect it: ${err.message}`; }
    b.disabled = false; b.textContent = 'Detect from audio';
  };
  q('#sDownbeat').onclick = () => {
    if (!s.bpm) { q('#sBpmSrc').textContent = 'Set the BPM first.'; return; }
    s.oneSet = true;                     // you've said where beat 1 is: transcribing keeps it
    // In a song that changes meter or tempo, the bars keep their numbers (the changes hang on them): the nearest bar line moves here.
    if (s.meters || s.tempos) {
      const at = player?.position() || 0, { grid, bars } = beatInfo(s);
      if (s.tempoMap) { s.tempoMap = setLine(s.tempoMap, at, bars); s.offset = Math.round(beatInfo(s).grid.secAt(0) * 1000) / 1000; }
      else s.offset = Math.round(((s.offset || 0) + at - grid.secAt(bars.nearestLine(grid.beatAt(at)))) * 1000) / 1000;
      changed(); return;
    }
    if (s.tempoMap) {
      s.tempoMap = setOne(s.tempoMap, player?.position() || 0, beatInfo(s).beatsPerBar);
      s.offset = Math.round(beatInfo(s).grid.secAt(0) * 1000) / 1000;
      changed(); return;
    }
    const bar = 60 / s.bpm * beatInfo(s).beatsPerBar;
    s.offset = Math.round((((player?.position() || 0) % bar) + bar) % bar * 1000) / 1000;
    changed();
  };
  const nudge = d => { if (!s.bpm) return; s.offset = Math.round(((s.offset || 0) + d) * 1000) / 1000; if (s.tempoMap) s.tempoMap = shiftMap(s.tempoMap, d); changed(); };
  q('#sEarlier').onclick = () => nudge(-0.01);
  q('#sLater').onclick = () => nudge(0.01);
  q('#sFollow').onchange = async e => {
    const on = e.target.checked; s.fixedTempo = !on;       // remembered, so transcribing again respects it
    if (!on) delete s.tempoMap;
    else {
      const score = await media.get(`${s.id}:drums`);
      // Only hits that were really heard: filled-in ghost notes are placed on the beats, so they'd prove nothing.
      // Percussion counts too: a song may have no drum kit, and congas keep the beat as well as a hi-hat does.
      const hits = (score?.notes || []).filter(n => !n.pooled).sort((a, b) => a.t - b.t);
      const map = mapFor(hits, s, player?.duration || s.audio?.duration || 0, s.offset || 0, true);
      if (!map) { e.target.checked = false; q('#sFollowHint').textContent = 'There are too few drum hits in this song to follow.'; return; }
      if (map.bpm) { s.bpm = map.bpm; s.bpmSource = 'corrected to fit the hits'; q('#sBpm').value = s.bpm; }   // it had been counted at the wrong speed
      s.tempoMap = map; s.offset = Math.round(beatInfo(s).grid.secAt(0) * 1000) / 1000;
    }
    changed();
  };
  showSrc();
}

/* ---- sections ---- */
function setupSections(s) {
  s.sections = s.sections || [];
  const draw = () => {
    const ul = q('#sSecs'); if (!ul) return;
    const list = s.sections.slice().sort((a, b) => a.start - b.start);
    ul.innerHTML = list.length ? list.map(x => `<li data-id="${x.id}">
        <b>${esc(x.name)}</b><span class="hint">${fmtTime(x.start)} – ${fmtTime(x.end)}</span>
        <button data-a="loop">Loop it</button><button data-a="go">Play from here</button><button data-a="del" aria-label="Delete ${esc(x.name)}">✕</button></li>`).join('')
      : '<li class="hint">No sections yet. Choose a loop, name it, and save it here.</li>';
    if (wave) { wave.sections = s.sections; wave.draw(); }
  };
  q('#sSecs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const x = s.sections.find(y => y.id === b.closest('li').dataset.id); if (!x) return;
    if (b.dataset.a === 'loop') { setLoop(s, x.start, x.end, true); player.seek(x.start); if (!player.playing) player.play(x.start); }
    if (b.dataset.a === 'go') { setLoop(s, player.loop.a, player.loop.b, false); player.seek(x.start); if (!player.playing) player.play(x.start); }
    if (b.dataset.a === 'del') { s.sections = s.sections.filter(y => y !== x); touch(s); draw(); }
  };
  q('#sSecAdd').onsubmit = e => {
    e.preventDefault();
    const { a, b } = player?.loop || {};
    if (!(b > a)) { q('#sSecName').placeholder = 'Choose a loop first (drag on the waveform)'; return; }
    s.sections.push({ id: newId(), name: q('#sSecName').value.trim() || `Section ${s.sections.length + 1}`, start: a, end: b });
    q('#sSecName').value = ''; touch(s); draw();
  };
  draw();
}

/* ---- animation: playhead and time ---- */
function tick() {
  cancelAnimationFrame(raf);
  const step = () => {
    raf = requestAnimationFrame(step);
    if (!player || !wave) return;
    const p = player.position();
    wave.pos = p; wave.draw();
    const t = q('#sPos'); if (t) t.textContent = fmtTime(p);
  };
  step();
}

/* ---------------------------------------------------------------------
   ABOUT & JOURNAL
   --------------------------------------------------------------------- */

const spotifyId = spotify.spotifyId;

function aboutTab(s) {
  const body = q('#sBody');
  const sid = spotifyId(s.spotify);
  const qstr = encodeURIComponent(`${s.title} ${s.artist || ''}`.trim());
  const sessions = store.data.sessions.filter(x => x.item === 'song:' + s.id).sort((a, b) => b.at - a.at);
  body.innerHTML = `
    <section>
      <h2>Details</h2>
      ${s.cover ? `<img class="cover" src="${esc(s.cover)}" alt="Cover art" width="120" height="120">` : ''}
      <div class="form details">
        <div class="trow">
          <label class="grow">Title <input data-k="title" value="${esc(s.title)}"></label>
          <label class="grow">Artist <input data-k="artist" value="${esc(s.artist || '')}"></label>
        </div>
        <div class="trow">
          <label class="grow">Album <input data-k="album" value="${esc(s.album || '')}"></label>
          <label>Year <input data-k="year" inputmode="numeric" size="5" value="${esc(s.year || '')}"></label>
          <label>Length <input data-k="lengthText" size="6" aria-label="Length, minutes:seconds" value="${s.length ? fmtTime(s.length) : ''}"></label>
          <label>BPM <input data-k="bpm" inputmode="decimal" size="6" placeholder="?" value="${s.bpm || ''}"></label>
        </div>
        <p class="hint">${s.detailsSource ? `Details from <a href="${esc(s.detailsSource.url)}" target="_blank" rel="noopener">${esc(s.detailsSource.label)}</a>${s.detailsSource.edited ? ', edited by you' : ''}.` : 'Typed in by you.'}
          ${s.bpm ? ` Tempo: ${s.bpm} BPM (${esc(s.bpmSource || 'entered')}).` : ' Tempo: tap it or detect it on the Practice tab, or type it here.'}</p>
        <div class="trow">
          <button id="sLookup">Look up details (MusicBrainz)</button>
        </div>
        <div id="sResults"></div>

      </div>
    </section>

    <section>
      <h2>Spotify</h2>
      ${sid ? `<iframe class="spotify" src="https://open.spotify.com/embed/track/${sid}?utm_source=generator" width="100%" height="152" frameborder="0" allowfullscreen="" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy" title="Spotify player"></iframe>
        <p class="hint">On a computer, logged in to Spotify Premium in this browser, this plays the whole song; on a phone Spotify only allows a preview here, so use the button.
          If the box stays blank: the preview copy inside Claude can't show other websites' players (the full Toolkit can), or a privacy setting or blocker is stopping Spotify's player.</p>` : ''}
      <div class="trow">
        ${sid ? `<a class="btnlink" href="https://open.spotify.com/track/${sid}" target="_blank" rel="noopener">Open in Spotify</a>` : ''}
        <a class="btnlink" href="https://open.spotify.com/search/${qstr}" target="_blank" rel="noopener">Find on Spotify</a>
      </div>
      <label class="grow">Spotify link <input id="sSpotify" placeholder="Share → Copy song link, then paste it here" value="${esc(s.spotify || '')}"></label>
      <p class="hint" id="sSpotMsg"></p>
    </section>

    <section>
      <h2>Links</h2>
      <ul class="links" id="sLinks">${(s.links || []).map((l, i) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a> <button data-i="${i}" aria-label="Remove link">✕</button></li>`).join('') || '<li class="hint">Lessons, tabs, videos you find useful.</li>'}</ul>
      <form class="trow" id="sLinkAdd">
        <input id="sLinkLabel" placeholder="What it is (e.g. Drum cover by …)" aria-label="Link name">
        <input id="sLinkUrl" type="url" placeholder="https://…" aria-label="Link address">
        <button>Add link</button>
      </form>
      <p class="hint">Find more:
        <a href="https://www.youtube.com/results?search_query=${qstr}+drum+cover" target="_blank" rel="noopener">drum covers</a> ·
        <a href="https://www.youtube.com/results?search_query=${qstr}+drum+lesson" target="_blank" rel="noopener">drum lessons</a> ·
        <a href="https://www.songsterr.com/?pattern=${qstr}" target="_blank" rel="noopener">tabs on Songsterr</a> ·
        <a href="https://duckduckgo.com/?q=${qstr}+drum+sheet+music" target="_blank" rel="noopener">drum sheet music</a></p>
    </section>

    <section>
      <h2>Sheet music and files</h2>
      <div class="files" id="sFiles"></div>
      <label class="filebtn">Add files (photos, PDFs …) <input type="file" id="sFileAdd" multiple hidden accept="image/*,application/pdf,.txt,.gp,.gp5,.gpx,.mid,.midi,.musicxml,.xml"></label>
      <p class="hint">Kept on this device. The Scanner, later, will read drum notation from photos like these.</p>
    </section>

    <section>
      <h2>Journal</h2>
      <p class="hint">Each time you log practice on the Practice tab, it shows up here.</p>
      <ul class="journal">${sessions.length ? sessions.map(x => `<li><span class="jday">${fmtDay(x.at)}</span>
          <span class="jrate r${x.rating}">${RATINGS[x.rating - 1]}</span>
          <span>${x.speed ? `${Math.round(x.speed * 100)}% speed` : ''}${x.bpm ? ` · ${x.shown} BPM` : ''}${x.minutes ? ` · ${x.minutes} min` : ''}</span>
          ${x.note ? `<p>${esc(x.note)}</p>` : ''}</li>`).join('') : '<li class="hint">No practice logged yet.</li>'}</ul>
      <label class="grow">Notes <textarea id="sNotes" rows="4" placeholder="Anything about this song: the hard parts, the feel, the sticking you settled on…">${esc(s.notes || '')}</textarea></label>
    </section>

    <section class="danger-zone">
      <button id="sDelete" class="danger">Delete this song</button>
    </section>`;

  // Details: save as you type.
  body.querySelectorAll('.details input[data-k]').forEach(inp => inp.onchange = () => {
    const k = inp.dataset.k, v = inp.value.trim();
    if (k === 'lengthText') { const m = v.match(/^(\d+):(\d{1,2})$/); s.length = m ? +m[1] * 60 + +m[2] : (+v || null); }
    else if (k === 'bpm') {
      const n = parseFloat(v.replace(',', '.'));
      s.bpm = n >= 20 && n <= 400 ? Math.round(n * 10) / 10 : null;
      s.bpmSource = s.bpm ? 'entered' : null; delete s.tempoMap;
      inp.value = s.bpm || '';
    }
    else s[k] = v;
    if (['title', 'artist', 'album', 'year', 'lengthText'].includes(k) && s.detailsSource) s.detailsSource = { ...s.detailsSource, edited: true };
    touch(s);
    if (k === 'title') q('h1').textContent = s.title;
  });
  q('#sLookup').onclick = () => lookup(s);
  q('#sSpotify').onchange = async e => {
    s.spotify = e.target.value.trim();
    const id = spotifyId(s.spotify);
    if (s.spotify && !id) { q('#sSpotMsg').textContent = 'That isn\'t a Spotify song link. In Spotify: Share → Copy song link.'; touch(s); return; }
    // The link preview needs no sign-in: it gives the cover art (and title).
    if (id) try { const p = await spotify.preview(id); if (p.cover) s.cover = p.cover; if (!s.title && p.title) s.title = p.title; } catch { /* no preview: fine */ }
    if (!id) s.cover = s.cover && s.coverFrom === 'spotify' ? null : s.cover;
    if (id) s.coverFrom = 'spotify';
    touch(s); aboutTab(s);
  };

  q('#sLinks').onclick = e => { const i = e.target.dataset.i; if (i !== undefined) { s.links.splice(+i, 1); touch(s); aboutTab(s); } };
  q('#sLinkAdd').onsubmit = e => {
    e.preventDefault();
    const url = q('#sLinkUrl').value.trim(); if (!/^https?:\/\//.test(url)) { q('#sLinkUrl').focus(); return; }
    s.links = s.links || []; s.links.push({ label: q('#sLinkLabel').value.trim() || url, url }); touch(s); aboutTab(s);
  };
  q('#sNotes').oninput = e => { s.notes = e.target.value; touch(s); };
  q('#sFileAdd').onchange = async e => {
    s.files = s.files || [];
    for (const f of e.target.files) {
      const id = newId();
      await media.put(`${s.id}:file:${id}`, f);
      s.files.push({ id, name: f.name, type: f.type, size: f.size, added: Date.now() });
    }
    touch(s); drawFiles(s);
  };
  q('#sDelete').onclick = async e => {
    const b = e.target;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to delete the song, its audio and files (your practice log stays)'; return; }
    await media.delPrefix(`${s.id}:`);
    store.data.songs = songs().filter(x => x !== s); save();
    location.hash = '#songs';
  };
  drawFiles(s);
}

async function drawFiles(s) {
  const box = q('#sFiles'); if (!box) return;
  freeUrls();
  const items = [];
  for (const f of s.files || []) {
    const blob = await media.get(`${s.id}:file:${f.id}`);
    if (!blob) continue;
    const url = URL.createObjectURL(blob); urls.push(url);
    items.push(`<figure data-id="${f.id}">
      <a href="${url}" target="_blank" rel="noopener" download="${f.type.startsWith('image/') || f.type === 'application/pdf' ? '' : esc(f.name)}">
        ${f.type.startsWith('image/') ? `<img src="${url}" alt="${esc(f.name)}">` : `<span class="fileicon">${esc((f.name.split('.').pop() || 'file').toUpperCase())}</span>`}</a>
      <figcaption>${esc(f.name)} <button data-del="${f.id}" aria-label="Remove ${esc(f.name)}">✕</button></figcaption></figure>`);
  }
  if (!q('#sFiles')) return;
  box.innerHTML = items.join('') || '<p class="hint">Nothing yet.</p>';
  box.onclick = async e => {
    const id = e.target.dataset.del; if (!id) return;
    await media.del(`${s.id}:file:${id}`);
    s.files = s.files.filter(f => f.id !== id); touch(s); drawFiles(s);
  };
}

async function lookup(s) {
  const out = q('#sResults');
  out.innerHTML = '<p class="hint">Asking MusicBrainz…</p>';
  const btn = q('#sLookup'); btn.disabled = true;      // one request at a time
  try {
    const rs = await searchRecording(s.title, s.artist, {
      onRetry: (sec, n) => { if (q('#sResults')) out.innerHTML = `<p class="hint">MusicBrainz is busy. Trying again in ${sec} s (attempt ${n + 1} of 4)…</p>`; }
    });
    if (!q('#sResults')) return;
    let sort = store.ui('mbSort') || 'album';
    if (sort === 'date') sort = 'oldest';
    let shown = 5;                          // more with "Show more"
    const draw = () => {
      const list = sortResults(rs, sort);
      const more = list.length - shown;
      out.innerHTML = list.length ? `
        <div class="trow resultsbar"><span class="hint">Pick the right one (${Math.min(shown, list.length)} of ${list.length}):</span>
          <label>Sort by <select id="sMbSort">${Object.entries(SORTS).map(([k, n]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
        <ul class="results">${list.slice(0, shown).map((r, i) => `<li><button data-i="${i}">
          <b>${esc(r.title)}</b> · ${esc(r.artist)} <span class="kind k-${r.kind}">${KIND_NAMES[r.kind]}</span><br>
          <span class="hint">${esc(r.album || 'no release listed')}${r.date ? ` · ${esc(r.date)}` : ''}${r.length ? ` · ${fmtTime(r.length)}` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</span></button></li>`).join('')}</ul>
        ${more > 0 ? `<button id="sMbMore">Show more (${more} more)</button>` : ''}`
        : '<p class="hint">Nothing found. Check the spelling of the title and artist.</p>';
      const sw = q('#sMbSort');
      if (sw) sw.onchange = e => { sort = e.target.value; store.ui('mbSort', sort); draw(); };
      const mb = q('#sMbMore');
      if (mb) mb.onclick = () => { shown += 10; draw(); };
      out.querySelectorAll('.results button[data-i]').forEach(b => b.onclick = () => {
        const r = list[+b.dataset.i];
        Object.assign(s, { title: r.title, artist: r.artist, album: r.album, year: r.year, length: r.length || s.length,
          detailsSource: { label: 'MusicBrainz', url: r.url } });
        touch(s); openSong(s, 'about');
      });
    };
    draw();
  } catch (err) {
    // Fallback: the MusicBrainz website itself, to look it up by hand.
    const web = `https://musicbrainz.org/search?type=recording&query=${encodeURIComponent(`${s.title} ${s.artist || ''}`.trim())}`;
    out.innerHTML = `<p class="warn">${esc(err.message)}</p>
      <p class="hint">Or <a href="${web}" target="_blank" rel="noopener">search the MusicBrainz website</a> and copy the details in.</p>`;
  }
  if (q('#sLookup')) q('#sLookup').disabled = false;
}
