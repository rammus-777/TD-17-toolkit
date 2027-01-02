/* =====================================================================
   media.js — storing audio and files in the browser (IndexedDB)
   ---------------------------------------------------------------------
   WHY NOT THE NORMAL STORAGE?
   Settings and the practice log live in "localStorage" (storage.js),
   which is simple but holds only a few megabytes of text. A song is tens
   of megabytes, and its stems more, so audio and attachments go into
   IndexedDB: the browser's built-in database for big binary data.

   WHAT'S IN IT (one table, "media", keyed by text):
     "<songId>:original"      the audio file you added (kept as-is, e.g. mp3)
     "<songId>:stem:drums"    a separated stem (see packPCM below)
     "<songId>:heard"         what the transcriber heard, kept when a scanned chart
                              takes the place of the transcription, or when the
                              Scanner listened to the song itself
     "<songId>:file:<id>"     an attachment (sheet music image, PDF …)

   Song details (title, BPM, sections …) stay in storage.js with the rest
   of your data, so they're in your backup file. Audio isn't: it's too big
   for a backup file and stays on the device it was added on (use the WAV
   export/import to move stems between devices for now).

   STEM FORMAT
   Stems are stored as 16-bit numbers (like a CD) instead of the 32-bit
   decimals the browser works with: half the space, no audible difference.
   ===================================================================== */

const DB = 'drummers-toolkit-media', TABLE = 'media';
let dbp = null;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((ok, fail) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TABLE);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => { dbp = null; fail(req.error); };
  });
  return dbp;
}

// One IndexedDB request wrapped as a Promise.
async function run(mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => {
    const tx = d.transaction(TABLE, mode);
    const req = fn(tx.objectStore(TABLE));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => fail(tx.error || new Error('Storage failed'));
  });
}

export const media = {
  put: (key, value) => run('readwrite', s => s.put(value, key)),
  get: key => run('readonly', s => s.get(key)),
  del: key => run('readwrite', s => s.delete(key)),
  /** All keys starting with prefix (e.g. "abc123:"). */
  async keys(prefix = '') {
    const all = await run('readonly', s => s.getAllKeys());
    return all.filter(k => String(k).startsWith(prefix));
  },
  async delPrefix(prefix) { for (const k of await this.keys(prefix)) await this.del(k); },

  /** Ask the browser not to clear our data when the device runs low on
      space (it may ask you, or decide by itself how much you use the app). */
  async persist() {
    try { return navigator.storage?.persist ? await navigator.storage.persist() : false; } catch { return false; }
  },
  /** { used, quota } in bytes, if the browser tells us. */
  async usage() {
    try { return navigator.storage?.estimate ? await navigator.storage.estimate() : null; } catch { return null; }
  }
};

/* ---------- 16-bit packing for stems ---------- */

/** [Float32Array left, right] → { sampleRate, length, channels: [Int16Array …] } */
export function packPCM(channels, sampleRate) {
  return {
    sampleRate, length: channels[0].length,
    channels: channels.map(ch => {
      const out = new Int16Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        const v = Math.max(-1, Math.min(1, ch[i]));
        out[i] = v < 0 ? v * 32768 : v * 32767;
      }
      return out;
    })
  };
}

/** The reverse of packPCM: back to [Float32Array …]. */
export function unpackPCM(p) {
  return p.channels.map(ch => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = ch[i] / (ch[i] < 0 ? 32768 : 32767);
    return out;
  });
}

/** A short random id for songs and files. */
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** "12.4 MB" */
export const fmtBytes = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' kB';
