/* =====================================================================
   oneshot.js — turning a sound file into one clean drum hit
   ---------------------------------------------------------------------
   A "one-shot" is a recording of a single hit. This file:
   1. Decodes it. The browser handles wav, mp3, flac, ogg and m4a. It
      does NOT handle .aif/.aiff in Firefox or Chrome, and many drum
      packs use that, so there's a small AIFF reader below.
   2. Trims silence off the front. Even 20 ms of silence before the hit
      would make that drum sound late against the click.
   3. Trims the silent tail and stops at 10 seconds, to save space.
   4. Measures how loud its loudest moment is, so a quiet file and a loud
      one can be played at a similar level (see LEVEL in kits.js).
   ===================================================================== */

import { decodeFile } from './audiofile.js';
import { packPCM } from './media.js';

const MAX_SECONDS = 10;                 // long enough for a crash to ring out
const MAX_BYTES = 40e6;                 // bigger than this is a song, not a drum hit

/** Is this a file name we can try to open as a sound? */
export const isAudioName = n => /\.(wav|wave|aif|aiff|aifc|mp3|flac|ogg|oga|opus|m4a|aac)$/i.test(n);

/** Blob + name → { file, sampleRate, length, channels: [Int16Array…], peak } ready for media.put(). */
export async function readOneShot(blob, name) {
  if (blob.size > MAX_BYTES) throw new Error(`${name} is too big to be a single drum hit.`);
  let pcm;
  if (/\.(aif|aiff|aifc)$/i.test(name)) pcm = parseAiff(await blob.arrayBuffer(), name);
  else {
    try { pcm = await decodeFile(blob); }
    catch { throw new Error(`The browser couldn't read ${name}.`); }
  }
  let { channels } = pcm;
  const { sampleRate } = pcm;
  // decodeFile() gives mono files two identical sides: keep just one.
  if (channels.length > 1 && channels[0].every((x, i) => x === channels[1][i])) channels = [channels[0]];

  let peak = 0;
  for (const ch of channels) for (const x of ch) { const a = Math.abs(x); if (a > peak) peak = a; }
  if (peak < 0.0005) throw new Error(`${name} is silent.`);

  // The hit starts where the sound first reaches 2% of its peak. Keep 1 ms
  // before that (faded in) so the attack isn't cut into a click.
  const n = channels[0].length, over = (i, lim) => channels.some(ch => Math.abs(ch[i]) >= lim);
  let start = 0; while (!over(start, peak * 0.02)) start++;
  const lead = Math.min(start, Math.round(sampleRate * 0.001));
  start -= lead;
  let end = n; while (end > start && !over(end - 1, peak * 0.001)) end--;
  end = Math.min(end, start + MAX_SECONDS * sampleRate);
  const fade = Math.min(Math.round(sampleRate * 0.02), end - start);
  const cut = channels.map(ch => {
    const out = ch.slice(start, end);
    for (let i = 0; i < lead; i++) out[i] *= i / lead;
    // Only fade the end if something was still sounding when we stopped.
    if (end < n) for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
    return out;
  });
  return { ...packPCM(cut, sampleRate), file: name.split('/').pop(), peak };
}

/* ---------- AIFF ----------
   Apple's cousin of WAV: a list of "chunks", each a 4-letter name, a
   size, then data. We need two: COMM (how the audio is stored) and SSND
   (the audio). Unlike WAV, numbers are "big-endian" (largest byte first). */
export function parseAiff(buf, name = 'This file') {
  const v = new DataView(buf);
  const id = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 12 || id(0) !== 'FORM' || !/^AIF[FC]$/.test(id(8))) throw new Error(`${name} isn't a valid AIFF file.`);
  let comm = null, ssnd = null;
  for (let p = 12; p + 8 <= buf.byteLength;) {
    const size = v.getUint32(p + 4), at = p + 8;
    if (id(p) === 'COMM') {
      // The sample rate is an 80-bit "extended" number: a power of two and a fraction.
      const exp = (v.getUint16(at + 8) & 0x7fff) - 16383;
      const rate = v.getUint32(at + 10) * 2 ** (exp - 31) + v.getUint32(at + 14) * 2 ** (exp - 63);
      comm = { ch: v.getUint16(at), frames: v.getUint32(at + 2), bits: v.getUint16(at + 6), rate: Math.round(rate), codec: size >= 22 ? id(at + 18) : 'NONE' };
    } else if (id(p) === 'SSND') ssnd = at + 8 + v.getUint32(at);
    p = at + size + (size & 1);          // chunks are padded to an even length
  }
  // Ableton's own packs mark their files "able": locked so only Live opens them.
  if (comm?.codec === 'able') throw new Error(`${name} is in Ableton's protected format, which only Live can open. Export it from Live as WAV first.`);
  if (!comm || ssnd == null) throw new Error(`${name} isn't a valid AIFF file.`);
  const { ch, bits, codec } = comm, bytes = Math.ceil(bits / 8);
  const float = /^fl32$/i.test(codec), little = codec === 'sowt';
  if (!float && !little && codec !== 'NONE' && codec !== 'twos') throw new Error(`${name} uses a kind of AIFF the Toolkit can't read (${codec}).`);
  if (ch < 1 || bytes < 1 || bytes > 4 || !(comm.rate >= 8000 && comm.rate <= 96000)) throw new Error(`${name} has an unusual format the Toolkit can't read.`);
  const frames = Math.min(comm.frames, Math.floor((buf.byteLength - ssnd) / (bytes * ch)));
  if (!frames) throw new Error(`${name} is empty.`);
  const read = float ? o => v.getFloat32(o)
    : bytes === 1 ? o => v.getInt8(o) / 128
    : bytes === 2 ? o => v.getInt16(o, little) / 32768
    : bytes === 3 ? o => ((little ? v.getInt8(o + 2) << 16 | v.getUint8(o + 1) << 8 | v.getUint8(o) : v.getInt8(o) << 16 | v.getUint8(o + 1) << 8 | v.getUint8(o + 2))) / 8388608
    : o => v.getInt32(o, little) / 2147483648;
  const channels = Array.from({ length: Math.min(ch, 2) }, (_, c) => {
    const out = new Float32Array(frames);
    for (let i = 0; i < frames; i++) out[i] = read(ssnd + (i * ch + c) * bytes);
    return out;
  });
  return { channels, sampleRate: comm.rate };
}
