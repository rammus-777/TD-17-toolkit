/* =====================================================================
   storage.js — where your data lives (light version: in this browser)
   ---------------------------------------------------------------------
   WHAT IS SAVED
   One object, saved as JSON text under one key in localStorage:
     settings  – tempo, meter, volumes, toggles
     sessions  – your practice log entries
     songs     – your song library (details, BPM, sections, links); the
                 audio itself is in IndexedDB (media.js), not here
     ui        – small conveniences (last rudiment opened, etc.)

   WHY LOCALSTORAGE FOR NOW
   It's the simplest storage every browser has, and the practice log is
   small (thousands of sessions still fit). Audio files will need
   IndexedDB later, and the Hub will add syncing; the rest of the app only
   talks to this file, so swapping the storage underneath stays contained.

   SAFETY RULES (from your sync requirements)
   - Importing a backup first keeps a copy of what was there before
     ("before-import"), so an import can always be undone.
   - If storage is unavailable (private mode, blocked), the app still
     works for the session and says that nothing will be kept.
   ===================================================================== */

const KEY = 'drummers-toolkit/v1';
const BEFORE_IMPORT = KEY + '/before-import';
export const SCHEMA = 1; // bump when the shape of the data changes

function fresh() {
  return {
    schema: SCHEMA,
    settings: {
      bpm: 80, meter: [4, 4], perBeat: 1, accent: true,
      volume: 0.8, clickVolume: 0.7, clickSound: 'beep',
      countIn: true, clickWithPattern: true,
      spokenSticking: false, // Rudiments: a voice says "right", "left flam" ... (spoken.js)
      kit: 'metal',  // drum sounds for grooves (see KITS in kit.js)
      hiddenKits: [] // kits you've taken out of the kit menus (Sounds screen)
    },
    sessions: [],   // { id, at (ms timestamp), item, name, bpm, unit, rating, minutes, note }
    custom: { techniques: [], kits: [] }, // things you create: techniques and exercises (marked kind: 'exercise'), drum kits (kits.js)
    songs: [],      // your song library (details only; audio lives in media.js)
    scans: [],      // scanned charts (details only; photos and notes live in media.js)
    ui: {}
  };
}

let data = fresh();
export let persistent = true; // false when the browser won't let us save

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) data = upgrade(JSON.parse(raw));
  } catch { persistent = false; }
  return data;
}

// Fill in anything missing (e.g. a setting added in a later version),
// so data saved by an older Toolkit still loads.
function upgrade(d) {
  const f = fresh();
  return {
    schema: SCHEMA,
    settings: { ...f.settings, ...(d.settings || {}) },
    sessions: Array.isArray(d.sessions) ? d.sessions : [],
    custom: { techniques: Array.isArray(d.custom?.techniques) ? d.custom.techniques : [],
      kits: Array.isArray(d.custom?.kits) ? d.custom.kits.filter(k => k?.id && k.pieces) : [] },
    // (Song status "practising" was renamed "practicing" in December 2026.)
    songs: Array.isArray(d.songs) ? d.songs.map(s => s.status === 'practising' ? { ...s, status: 'practicing' } : s) : [],
    scans: Array.isArray(d.scans) ? d.scans : [],
    ui: { ...(d.ui || {}) }
  };
}

let saveTimer = null;
function writeNow() {
  clearTimeout(saveTimer); saveTimer = null;
  try { localStorage.setItem(KEY, JSON.stringify(data)); persistent = true; }
  catch { persistent = false; }
}
/** Save soon (batched, so dragging a slider doesn't write 60 times a second). */
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 250);
}
// Closing or reloading the page within that quarter second: save right away.
addEventListener('pagehide', () => { if (saveTimer) writeNow(); });

export const store = {
  get data() { return data; },
  get settings() { return data.settings; },
  save,
  set(key, value) { data.settings[key] = value; save(); },
  ui(key, value) { if (value === undefined) return data.ui[key]; data.ui[key] = value; save(); },

  addSession(s) {
    const entry = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), ...s };
    data.sessions.push(entry); save();
    return entry;
  },
  removeSession(id) {
    const i = data.sessions.findIndex(s => s.id === id);
    if (i < 0) return null;
    const [gone] = data.sessions.splice(i, 1); save();
    return { entry: gone, index: i };
  },
  restoreSession({ entry, index }) { data.sessions.splice(index, 0, entry); save(); },

  /** The whole library as a JSON string, ready to save as a file. */
  exportJSON() {
    return JSON.stringify({ app: "Drummer's Toolkit", exported: Date.now(), ...data }, null, 2);
  },

  /** Replace everything with a backup file's contents, keeping a copy first. */
  importJSON(text) {
    const incoming = JSON.parse(text); // throws on a broken file: caller shows the error
    if (!incoming || !Array.isArray(incoming.sessions)) throw new Error("This file doesn't look like a Toolkit backup.");
    try { localStorage.setItem(BEFORE_IMPORT, JSON.stringify({ saved: Date.now(), data })); } catch {}
    data = upgrade(incoming); save();
    return data.sessions.length;
  },
  beforeImport() {
    try { return JSON.parse(localStorage.getItem(BEFORE_IMPORT) || 'null'); } catch { return null; }
  },
  undoImport() {
    const b = this.beforeImport();
    if (!b) return false;
    data = upgrade(b.data); save();
    try { localStorage.removeItem(BEFORE_IMPORT); } catch {}
    return true;
  }
};

/* Dates: show local dates and times, never UTC. */
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const fmtDay = ms => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtTime = ms => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Make any user-typed text safe to put inside HTML. */
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
