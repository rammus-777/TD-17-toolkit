/* =====================================================================
   zip.js — reading and writing .zip files
   ---------------------------------------------------------------------
   WHY ZIP
   A drum kit is a handful of sound files plus a small "recipe" that says
   which file is which drum. A .zip holds all of that in ONE file, every
   computer can open it, and it's also how most free sample packs come,
   so one importer covers both.

   WHY OUR OWN CODE INSTEAD OF A LIBRARY
   Browsers can already undo zip's compression (DecompressionStream).
   All that's left is finding the files inside, which is short enough to
   write and read here.

   HOW A ZIP IS LAID OUT
     [file 1][file 2] … [table of contents][end marker]
   So a reader starts at the END: find the marker, jump to the table of
   contents, and it lists where every file starts. That means a 250 MB
   pack is never loaded whole; only the files you pick are read.

   All numbers in a zip are "little-endian" (smallest byte first), which
   is what the `true` in getUint32(…, true) means.
   ===================================================================== */

/** Blob → [{ name, size, blob() }], one per file inside. */
export async function readZip(blob) {
  // The end marker is 22 bytes, plus an optional comment of up to 65,535.
  const tailAt = Math.max(0, blob.size - 22 - 65535);
  const tail = new DataView(await blob.slice(tailAt).arrayBuffer());
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("This doesn't look like a .zip file.");
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('This .zip is too big to read here. Unzip it and choose the sound files instead.');

  const dir = new DataView(await blob.slice(at, at + size).arrayBuffer());
  const files = [];
  for (let p = 0, i = 0; i < count && p + 46 <= dir.byteLength; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50) throw new Error('This .zip is damaged.');
    const flags = dir.getUint16(p + 8, true), method = dir.getUint16(p + 10, true);
    const packed = dir.getUint32(p + 20, true), full = dir.getUint32(p + 24, true);
    const nLen = dir.getUint16(p + 28, true), xLen = dir.getUint16(p + 30, true), cLen = dir.getUint16(p + 32, true);
    const start = dir.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nLen));
    p += 46 + nLen + xLen + cLen;
    if (name.endsWith('/')) continue;                       // a folder, not a file
    files.push({ name, size: full, blob: () => unpack(blob, { start, packed, method, locked: flags & 1 }) });
  }
  return files;
}

async function unpack(blob, f) {
  if (f.locked) throw new Error('This .zip is password-protected. Unzip it and choose the sound files instead.');
  // Each file repeats its name before the data, with its own lengths.
  const head = new DataView(await blob.slice(f.start, f.start + 30).arrayBuffer());
  const from = f.start + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const data = blob.slice(from, from + f.packed);
  if (f.method === 0) return data;                          // stored as-is
  if (f.method !== 8) throw new Error('This .zip uses a compression the browser can\'t undo.');
  return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
}

/* CRC-32: a checksum zip needs for every file, so programs can tell if a
   file was damaged. The table is the standard shortcut for computing it. */
const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** [{ name, blob }] → a .zip Blob. Files are stored without compressing:
    simple, and audio barely shrinks in a zip anyway. */
export async function makeZip(files) {
  const parts = [], dir = [];
  let at = 0, dirSize = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), data = new Uint8Array(await f.blob.arrayBuffer());
    const crc = crc32(data);
    // The fields both headers share: version, flags (0x800 = name is UTF-8),
    // method 0 (stored), time, date (Jan 1, 1980), checksum, sizes, name length.
    const common = (v, o) => {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, 0, true);
      v.setUint16(o + 6, 0, true); v.setUint16(o + 8, 0x21, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true);
      v.setUint16(o + 22, name.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); common(local, 4);
    parts.push(local.buffer, name, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); common(entry, 6);
    entry.setUint32(42, at, true);
    dir.push(entry.buffer, name);
    at += 30 + name.length + data.length; dirSize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...dir, end.buffer], { type: 'application/zip' });
}
