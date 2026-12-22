/* =====================================================================
   audiofile.js — reading and writing audio files
   ---------------------------------------------------------------------
   decodeFile(): turn an mp3/flac/wav/ogg/m4a file into raw samples at
     44,100 samples per second (what the stem separator was trained on,
     and CD quality). The browser does the decoding and resampling.
   wavBlob(): the reverse, raw samples → a .wav file you can save and open
     in Ableton or any audio app. WAV is uncompressed and universal.
   saveBlob(): hand a file to the browser's "save/download".
   ===================================================================== */

export const RATE = 44100;

/** File/Blob → { channels: [Float32Array L, Float32Array R], sampleRate, duration } */
export async function decodeFile(file) {
  const bytes = await file.arrayBuffer();
  // An OfflineAudioContext at 44.1 kHz decodes AND resamples to that rate.
  const ctx = new OfflineAudioContext(2, 1, RATE);
  const buf = await ctx.decodeAudioData(bytes);
  const L = buf.getChannelData(0);
  const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;   // mono files: same on both sides
  return { channels: [new Float32Array(L), new Float32Array(R)], sampleRate: buf.sampleRate, duration: buf.duration };
}

/** [Float32Array …] → 16-bit PCM .wav Blob */
export function wavBlob(channels, sampleRate = RATE) {
  const n = channels[0].length, ch = channels.length, bytes = n * ch * 2;
  const buf = new ArrayBuffer(44 + bytes), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  // The 44-byte WAV header: format, channels, rate, sizes.
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, bytes, true);
  // Samples, interleaved: L R L R …
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const s = Math.max(-1, Math.min(1, channels[c][i]));
    v.setInt16(o, s < 0 ? s * 32768 : s * 32767, true); o += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/** "One Armed Scissor - drums.wav" with characters file systems dislike removed. */
export const fileName = s => s.replace(/[\\/:*?"<>|#&']+/g, '').replace(/\s+/g, ' ').trim() || 'audio';

/** "3:07" */
export const fmtTime = sec => {
  if (!isFinite(sec)) return '–';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

/** A CSS colour variable (e.g. "--panel", which may be light-dark(…)) as a
    plain colour a <canvas> understands, for the current theme. */
const colorCache = new Map();
export function cssColor(el, name, fallback) {
  // Cached for a second: canvases redraw every frame while playing.
  const hit = colorCache.get(name);
  if (hit && performance.now() - hit.at < 1000) return hit.c;
  const probe = document.createElement('span');
  probe.style.color = `var(${name}, ${fallback})`;
  probe.style.display = 'none';
  el.append(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  colorCache.set(name, { c: c || fallback, at: performance.now() });
  return c || fallback;
}
