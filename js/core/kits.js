/* =====================================================================
   kits.js — your own drum kits, and which kits show up in the menus
   ---------------------------------------------------------------------
   HOW A CUSTOM KIT WORKS
   A kit is a RECIPE, not a pile of audio. It starts from a built-in kit
   and lists only what's different:

       { id: 'my…', name: 'Metal, fat snare', base: 'metal',
         pieces: {
           snare: { from: 'rock', pitch: -3 },         Rock's snare, 3 semitones lower
           kick:  { sample: 'kitsnd:…', file: 'Kick.wav', vol: 120 }   your own file
         } }

   Anything not listed sounds exactly like the base kit. So "the Metal
   kit with another snare" is one line, and a kit always has every sound.

   WHY ONLY PITCH AND VOLUME
   Those two fix most "almost right" sounds, and one slider each is
   enough. Shaping a sound further (EQ, compression, layering) is what
   Ableton or Audacity are for: do it there and load the result here.

   HOW IT PLUGS INTO THE REST
   Each custom kit is added to the KITS table (kit.js) with its own voice
   names, "kit:<id>:<drum>", and each of those voices is added to `voices`
   (audio.js). Techniques, transcriptions and the editor look sounds up in
   those two tables already, so they play custom kits without knowing
   custom kits exist. The voice reads the recipe at the moment it plays,
   so a slider moved while a groove runs is heard on the next hit.

   WHERE THINGS ARE SAVED
   Recipes: with your other data (storage.js), so they're in the backup.
   Sound files: in the browser's database (media.js), too big for it.
   exportKit() puts both into one .zip to share or move a kit.
   ===================================================================== */

import { audio, voices, outBus } from './audio.js';
import { acoustic } from './recorded.js';
import { KITS, KIT_ORDER, INSTRUMENTS, ALL_SOUNDS, voiceFor, setKit } from './kit.js';
import { media, unpackPCM, newId } from './media.js';
import { store, esc } from './storage.js';
import { wavBlob, fileName } from './audiofile.js';
import { readZip, makeZip } from './zip.js';
import { readOneShot, isAudioName } from './oneshot.js';

export const BUILT_IN = [...KIT_ORDER];         // copied before any custom kit is added
export const PITCH_MAX = 12;                    // semitones each way: one octave
export const VOL_MAX = 200;                     // percent
const SAMPLE = 'kitsnd:';                       // how kit sounds are named in media.js

const clamp = (x, lo, hi, dflt) => Number.isFinite(+x) ? Math.min(hi, Math.max(lo, Math.round(+x))) : dflt;
const custom = () => store.data.custom.kits;
export const customKit = id => custom().find(k => k.id === id);
export const kitName = id => KITS[id]?.name || '';

/* ---------- which kits the menus list ---------- */

const hidden = () => store.settings.hiddenKits || [];
export const allKits = () => [...BUILT_IN, ...custom().map(k => k.id)];
export const isShown = id => !hidden().includes(id);
export const shownKits = () => allKits().filter(isShown);

/** <option>s for a kit menu. Names you typed are made safe with esc(). */
export const kitOptions = selected => shownKits().map(id =>
  `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(kitName(id))}</option>`).join('');

/** Show or hide a kit in the menus. The last one can't be hidden. */
export function showKit(id, on) {
  if (!on && shownKits().length < 2) return false;
  store.set('hiddenKits', on ? hidden().filter(x => x !== id) : [...hidden(), id]);
  syncKits();
  return true;
}

/* ---------- keeping the shared tables up to date ---------- */

/* The "cymbal" lane means "whichever cymbal you blast on". It isn't a
   separate drum: in Metal it's the china, in Rock the crash. In a custom
   kit it follows that same cymbal, so swapping the china swaps it too. */
function blastCymbal(base) {
  const v = voiceFor('cymbal', base);
  return ['crash', 'china', 'ride'].find(l => voiceFor(l, base) === v) || 'ride';
}

/** Rebuild the table entries from your saved recipes. Call after any change
    to the list of kits (new, renamed, deleted, backup loaded). */
export function syncKits() {
  for (const id of Object.keys(KITS)) if (KITS[id].custom && !customKit(id)) delete KITS[id];
  for (const k of custom()) {
    const entry = { name: k.name, custom: true };
    for (const lane of ALL_SOUNDS) {
      const name = `kit:${k.id}:${lane}`;
      entry[lane] = name;
      voices[name] ||= (t, v) => playPiece(k.id, lane, t, v);
    }
    entry.cymbal = entry[blastCymbal(k.base)];
    KITS[k.id] = entry;
  }
  KIT_ORDER.splice(0, KIT_ORDER.length, ...allKits());
  // If the kit in use was deleted or hidden, move on to the first in the menu.
  const now = store.settings.kit;
  if (!shownKits().includes(now)) {
    if (!shownKits().length) store.set('hiddenKits', []);
    store.set('kit', shownKits()[0]);
    setKit(shownKits()[0]);                    // tells open screens (event 'kitchange')
  }
  window.dispatchEvent(new CustomEvent('kitlist'));   // menus rebuild their options
  loadKit(store.settings.kit);
}

/* ---------- sounds from files ---------- */

const buffers = new Map();                     // sample key → { buf, peak } | 'missing' | a Promise while loading

/* How loud a file's loudest moment should be, per drum. Every pack is
   recorded at a different level; bringing each file to a set level first
   means a new kit starts out balanced, and the volume slider fine-tunes.
   Cymbals sit lower than drums because they're brighter and ring longer. */
const LEVEL = { kick: 1, snare: 0.8, rimshot: 0.85, tomHigh: 0.8, tomMid: 0.8, tomFloor: 0.85, sideStick: 0.5, tomCrossStick: 0.5,
  hihat: 0.35, hihatHalf: 0.35, hihatOpen: 0.35, hhfoot: 0.3, ride: 0.4, rideBell: 0.45, rideCrash: 0.5, crash: 0.5, china: 0.5, splash: 0.45 };
const levelOf = lane => LEVEL[lane] ?? INSTRUMENTS[lane]?.peak ?? 0.55;

function loadSample(key) {
  const have = buffers.get(key);
  if (have) return have;
  const job = media.get(key).then(rec => {
    if (!rec) { buffers.set(key, 'missing'); return; }
    const chans = unpackPCM(rec);
    const buf = new AudioBuffer({ length: rec.length, numberOfChannels: chans.length, sampleRate: rec.sampleRate });
    chans.forEach((c, i) => buf.copyToChannel(c, i));
    buffers.set(key, { buf, peak: rec.peak || 1 });
  }).catch(() => buffers.set(key, 'missing'));
  buffers.set(key, job);
  return job;
}

/** Does this kit play any of the recorded Acoustic kit's sounds? */
export const usesAcoustic = id => {
  const k = customKit(id);
  return k ? k.base === 'acoustic' || Object.values(k.pieces).some(p => p.from === 'acoustic') : id === 'acoustic';
};
/** Get a kit's sounds ready to play: your files, and the Acoustic kit's recordings if it uses them. Resolves when they are. */
export const loadKit = id => Promise.all([usesAcoustic(id) ? acoustic.load() : null,
  ...Object.values(customKit(id)?.pieces || {}).filter(p => p.sample).map(p => loadSample(p.sample))]);

/** True if a sound's file isn't on this device (e.g. a backup from another one). */
export const isMissing = piece => !!piece?.sample && buffers.get(piece.sample) === 'missing';

window.addEventListener('kitchange', e => loadKit(e.detail));

/* ---------- playing ---------- */

const ringing = new Map();                     // kit id → the open or half-open hi-hat still sounding

function playPiece(id, lane, t, v) {
  const kit = customKit(id); if (!kit) return;
  const p = kit.pieces[lane] || {};
  const vol = (p.vol ?? 100) / 100, tune = 2 ** ((p.pitch || 0) / 12);   // 12 semitones = double the pitch
  const g = audio.ctx.createGain(); g.gain.value = vol; g.connect(outBus());

  // Closing the hi-hat stops the open one, as on a real pair of cymbals.
  // (Recorded open hats can ring for seconds and would blur into the groove.)
  if (['hihat', 'hhfoot', 'hihatHalf', 'hihatOpen'].includes(lane)) {
    const open = ringing.get(id);
    if (open) { open.gain.setValueAtTime(open.vol, t); open.gain.linearRampToValueAtTime(0, t + 0.03); ringing.delete(id); }
    if (lane === 'hihatOpen' || lane === 'hihatHalf') ringing.set(id, { gain: g.gain, vol });
  }

  const s = p.sample && buffers.get(p.sample);
  if (s?.buf) {
    const src = audio.ctx.createBufferSource(); src.buffer = s.buf;
    src.playbackRate.value = tune;             // faster = higher, like speeding up a tape
    // A softer hit is duller as well as quieter: close a low-pass filter a little.
    const lp = audio.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3500 + 16500 * Math.min(1, v);
    const lev = audio.ctx.createGain(); lev.gain.value = v * levelOf(lane) / s.peak;
    src.connect(lp).connect(lev).connect(g);
    src.start(t);
    return;
  }
  if (p.sample && !s) loadSample(p.sample);
  // A built-in sound: play that kit's voice, tuned and through our volume.
  // Also the stand-in while a file loads or if it's missing.
  const was = [audio.voiceDest, audio.tune, audio.roomSend];
  audio.voiceDest = g; audio.tune = tune; audio.roomSend = vol;
  try { (voices[voiceFor(lane, p.from || kit.base)] || voices.sn)(t, v); }
  finally { [audio.voiceDest, audio.tune, audio.roomSend] = was; }
}

/* ---------- making and changing kits ---------- */

const freeName = want => {
  const taken = new Set(allKits().map(id => kitName(id).toLowerCase()));
  const name = (String(want || '').trim() || 'My kit').slice(0, 60);
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
};

/** New kit from any kit. Copying a custom kit copies its recipe; the sound
    files themselves are shared, not stored twice. */
export function newKit(name, from = 'metal', pieces) {
  const src = customKit(from);
  const kit = { id: 'my' + newId(), name: freeName(name), base: src ? src.base : from,
    pieces: pieces || structuredClone(src?.pieces || {}) };
  custom().push(kit); store.save(); syncKits();
  return kit;
}

export function renameKit(id, name) {
  const k = customKit(id); if (!k || !name.trim() || name.trim() === k.name) return k?.name;
  k.name = freeName(name); store.save(); syncKits();
  return k.name;
}

/** Delete one of your kits. Returns a function that brings it back.
    Its sound files stay until cleanSamples() finds them unused. */
export function deleteKit(id) {
  const i = custom().findIndex(k => k.id === id); if (i < 0) return null;
  const inUse = store.settings.kit === id, wasHidden = !isShown(id);
  const [gone] = custom().splice(i, 1);
  store.set('hiddenKits', hidden().filter(x => x !== id));
  syncKits();
  return () => {
    custom().splice(i, 0, gone);
    if (wasHidden) store.set('hiddenKits', [...hidden(), id]);
    store.save(); syncKits();
    if (inUse) setKit(id);
  };
}

/** Change one sound of a kit, e.g. setPiece(id, 'snare', { pitch: -2 }).
    Values equal to "no change" are dropped, so the recipe stays minimal. */
export function setPiece(id, lane, change) {
  const k = customKit(id); if (!k) return;
  const p = { ...k.pieces[lane], ...change };
  if (p.from === k.base) delete p.from;
  if (!p.pitch) delete p.pitch;
  if (p.vol === 100) delete p.vol;
  for (const key of Object.keys(p)) if (p[key] == null) delete p[key];
  if (Object.keys(p).length) k.pieces[lane] = p; else delete k.pieces[lane];
  store.save();
  if (p.sample) loadSample(p.sample);
  if (p.from === 'acoustic') acoustic.load();
}

/** Store a sound file; returns the part of a recipe that points to it. */
export async function addSample(blob, name) {
  const rec = await readOneShot(blob, name);
  const key = SAMPLE + newId();
  await media.put(key, rec);
  media.persist();                             // ask the browser not to clear it
  return { sample: key, file: rec.file, from: undefined };
}

/** The built-in choices for one drum: [{ kit, name }], skipping kits that
    share the same sound (several kits use one side stick, for example). */
export function builtInChoices(lane) {
  const seen = new Set();
  return BUILT_IN.filter(k => { const v = voiceFor(lane, k); return !seen.has(v) && seen.add(v); }).map(k => ({ kit: k, name: kitName(k) }));
}
/** Which of those choices is this kit's sound for the drum? */
export const sameSound = (lane, kit) => builtInChoices(lane).find(c => voiceFor(lane, c.kit) === voiceFor(lane, kit))?.kit;

/** Remove sound files no kit uses anymore. Runs when the app opens, not at
    the moment of deleting, so "Undo" always works. Files from the last day
    are left alone in case another tab is still building a kit with them,
    and so are files that "Undo last import" on the Backup page would need. */
export async function cleanSamples() {
  const used = new Set([...custom(), ...(store.beforeImport()?.data?.custom?.kits || [])].flatMap(k => Object.values(k.pieces || {}).map(p => p.sample)));
  for (const key of await media.keys(SAMPLE)) {
    // newId() starts with the time it was made: 8 characters in base 36.
    const made = parseInt(key.slice(SAMPLE.length, SAMPLE.length + 8), 36);
    if (!used.has(key) && Date.now() - made > 864e5) await media.del(key);
  }
}

/* ---------- a kit as one file ---------- */

const FORMAT = 'drummers-toolkit-kit';

/** → { blob, name }: a .zip with kit.json (the recipe) and the sounds as WAV,
    which any other program can open too. */
export async function exportKit(id) {
  const k = customKit(id), files = [], pieces = {};
  for (const [lane, p] of Object.entries(k.pieces)) {
    const { sample, ...rest } = p;
    pieces[lane] = rest;
    if (!sample) continue;
    const rec = await media.get(sample);
    if (!rec) { delete rest.file; continue; }    // not on this device: leave the base kit's sound
    rest.sound = `sounds/${lane}.wav`;
    files.push({ name: rest.sound, blob: wavBlob(unpackPCM(rec), rec.sampleRate) });
  }
  const recipe = { format: FORMAT, version: 1, name: k.name, base: k.base, pieces };
  files.unshift({ name: 'kit.json', blob: new Blob([JSON.stringify(recipe, null, 2)]) });
  return { blob: await makeZip(files), name: fileName(k.name) + ' kit.zip' };
}

/** Look inside a .zip. Either { kit } (one saved from the Toolkit, now
    added) or { files } (a sample pack, for you to match to drums). */
export async function openZip(blob) {
  const inside = await readZip(blob);
  const find = n => inside.find(f => f.name === n);
  if (find('kit.json')) {
    const r = JSON.parse(await (await find('kit.json').blob()).text());
    if (r?.format === FORMAT) return importRecipe(r, find);
  }
  // Macs add hidden copies ("__MACOSX/._Kick.wav") that aren't sounds.
  return { files: inside.filter(f => isAudioName(f.name) && !/(^|\/)(__MACOSX\/|\._)/.test(f.name)) };
}

// The file may come from someone else, so check every value before using it.
async function importRecipe(r, find) {
  const pieces = {}, problems = [];
  for (const [lane, p] of Object.entries(r.pieces || {})) {
    if (!ALL_SOUNDS.includes(lane) || !p) { problems.push(`"${lane}" isn't a sound this version of the Toolkit has.`); continue; }
    const out = {};
    if (BUILT_IN.includes(p.from)) out.from = p.from;
    const pitch = clamp(p.pitch, -PITCH_MAX, PITCH_MAX, 0), vol = clamp(p.vol, 0, VOL_MAX, 100);
    if (pitch) out.pitch = pitch;
    if (vol !== 100) out.vol = vol;
    if (p.sound) {
      try {
        const { sample } = await addSample(await find(p.sound).blob(), p.sound);
        out.sample = sample; out.file = String(p.file || p.sound).slice(0, 120);
      } catch { problems.push(`The file for ${INSTRUMENTS[lane].name} couldn't be read.`); }
    }
    if (Object.keys(out).length) pieces[lane] = out;
  }
  return { kit: newKit(r.name, BUILT_IN.includes(r.base) ? r.base : 'metal', pieces), problems };
}

/* ---------- guessing which file is which drum ----------
   Pack makers name files all sorts of ways: "Kick-01.wav",
   "CYCdh_K1close_ClHat-04.wav", "SD Rim 3.aif". This looks for the usual
   words and abbreviations. It's a guess to save typing: the screen shows
   every match so you can listen and correct it before the kit is made. */
const WORDS = [                                // most specific first
  ['tomCrossStick', /tom.*(cross|x) ?stick|(cross|x) ?stick.*tom/],
  ['rimshot', /rim ?shot/], ['sideStick', /side ?stick|cross ?stick|x ?stick|\brim\b/],
  ['china', /china/], ['splash', /splash/],
  ['rideCrash', /ride ?edge|crash(ed)? on ride|ride.*\bas\b.*crash/], ['rideBell', /ride.*bell|\bbell\b/], ['ride', /ride|\brd\b/], ['crash', /crash|\bcr\b/],
  ['hhfoot', /(hat|\bhh\b).*(foot|pedal|chick)|(foot|pedal).*(hat|\bhh\b)/],
  ['hihatHalf', /(hat|\bhh\b).*\b(half|semi)\b|\b(half|semi)\b.*(hat|\bhh\b)/],
  ['hihatOpen', /(hat|hh).*\b(open|op|opn)\b|open ?(hi ?)?(hat|hh)|\b(op|o) ?(hat|hh)\b|\bohh?\b/],
  ['hihat', /hat|\bhh|hh\b|\bch\b/],
  ['tomFloor', /floor|\bft\b|(low?|lo) ?tom|tom ?(low?|lo|l|3|4)\b/], ['tomMid', /mid(dle)? ?tom|tom ?(mid|m|2)\b|rack ?tom ?2/],
  ['tomHigh', /(high|hi) ?tom|tom ?(high|hi|h|1)\b|rack|small ?tom/], ['tomMid', /\btoms?\b/],
  ['snare', /snare|snr|\bsd\b|\bsn\b/], ['kick', /kick|bass ?drum|\bbd\b|\bkd\b|\bkik\b/]
];
// "CYCdh_K1close_ClHat-04.wav" → "cycdh k 1 close cl hat 4"
const plain = s => s.replace(/\.[^.]+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-z])(\d)/gi, '$1 $2').replace(/(\d)([a-z])/gi, '$1 $2')
  .replace(/[^a-z0-9]+/gi, ' ').replace(/\b0+(\d)/g, '$1').toLowerCase().trim();

export function guessLane(path) {
  const parts = path.split('/');
  // The file's own name first, then the folder it's in ("Snares/01.wav").
  for (const text of [parts.pop(), parts.pop() || ''].map(plain)) {
    if (!text) continue;
    // Percussion: every word of the instrument's name appears ("high conga"). Longest names first, so "muted high conga" isn't taken for a high conga.
    const perc = [...ALL_SOUNDS].sort((a, b) => INSTRUMENTS[b].name.length - INSTRUMENTS[a].name.length).find(l => INSTRUMENTS[l].perc && plain(INSTRUMENTS[l].name.replace(/\(.*\)/, '')).split(' ').every(w => text.split(' ').includes(w)));
    if (perc) return perc;
    if (/cow ?bell|clap|loop|\bbpm\b/.test(text)) return null;
    const hit = WORDS.find(([, re]) => re.test(text));
    if (hit) return ALL_SOUNDS.includes(hit[0]) ? hit[0] : null;
  }
  return null;
}

const folderOf = name => name.split('/').slice(0, -1).join('/');
/** Folders in a pack: [{ name, drums }], the one covering most drums first. */
export function packFolders(files) {
  const map = new Map();
  for (const f of files) {
    const d = folderOf(f.name); if (!map.has(d)) map.set(d, new Set());
    const lane = guessLane(f.name); if (lane) map.get(d).add(lane);
  }
  return [...map].map(([name, set]) => ({ name, drums: set.size })).sort((a, b) => b.drums - a.drums || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
export const inFolder = (files, folder) => folder === '*' ? files : files.filter(f => folderOf(f.name) === folder);

/** files → { snare: index, … }: one suggestion per drum. */
export function suggest(files) {
  const out = {};
  files.map((f, i) => ({ i, lane: guessLane(f.name), odd: /soft|ghost|roll|flam|brush|quiet/i.test(f.name), name: f.name }))
    .filter(x => x.lane)
    .sort((a, b) => a.odd - b.odd || a.name.localeCompare(b.name, undefined, { numeric: true }))   // plain hits before ghosts and rolls
    .forEach(x => { out[x.lane] ??= x.i; });
  return out;
}
