/* =====================================================================
   finder/library.js — which of your songs and charts contain what
   ---------------------------------------------------------------------
   Looking through one drum part takes a few hundredths of a second, but
   reading every song's part from storage each time you open a practice
   screen would be slow. So each song (or scanned chart) keeps a short summary:

     song.found = { stamp, items: { 'technique:blast-beats:bomb':
                      { n: passages, secs, top: fastest tempo, sure } } }

   `stamp` describes what the summary was made from: the drum part's last
   edit, the rules' version, and your own techniques. If any of those
   changed, the summary is out of date and is made again.
   ===================================================================== */

import { store, save, esc } from '../../core/storage.js';
import { media } from '../../core/media.js';
import { analyze, VERSION } from './detect.js';
import { practice, fingerprint, itemOf } from './catalog.js';

const RANK = { clear: 3, likely: 2, fits: 1, maybe: 0 };
const stampOf = s => [VERSION, fingerprint(), s.drums?.edited || s.drums?.made || 0, s.drums?.notes || 0, s.bars || 0, s.tempo || 0].join('|');

export const find = (score, s) => analyze(score, practice(), { tempo: score.scan ? s.tempo || 0 : 0 });

/** Keep the summary with the song. `quiet` = don't count it as a change you made. */
export function remember(s, finds) {
  const items = {};
  const add = (key, f, sure) => {
    const x = items[key] ||= { n: 0, secs: 0, top: 0, sure };
    x.n++; x.secs += f.t1 - f.t0; x.top = Math.max(x.top, Math.round(f.ladder || 0));
    if (RANK[sure] > RANK[x.sure]) x.sure = sure;
  };
  for (const f of finds) { for (const k of f.keys) add(k, f, f.sure); for (const k of f.maybe || []) add(k, f, 'maybe'); }
  for (const x of Object.values(items)) x.secs = Math.round(x.secs);
  s.found = { stamp: stampOf(s), items }; save();
}

/** Bring every song and chart up to date. Calls back when something changed. */
let busy = null;
export function refresh() {
  return busy ||= (async () => {
    for (const s of [...store.data.songs, ...store.data.scans]) {
      const scan = store.data.scans.includes(s);
      if (!(scan ? s.bars : s.drums)) { if (s.found) { delete s.found; save(); } continue; }
      if (s.found?.stamp === stampOf(s)) continue;
      try { const score = await media.get(`${s.id}:drums`); if (score) remember(s, find(score, s)); } catch { /* not on this device: leave it */ }
      await new Promise(r => setTimeout(r));               // let the page breathe between songs
    }
  })().finally(() => { busy = null; });
}

/** Songs and charts containing an item, the surest and longest first. */
export function withItem(key) {
  return [...store.data.songs.map(s => [s, 'songs']), ...store.data.scans.map(s => [s, 'scanner'])]
    .filter(([s]) => s.found?.items[key]).map(([s, where]) => ({ s, where, ...s.found.items[key] }))
    .sort((a, b) => RANK[b.sure] - RANK[a.sure] || b.secs - a.secs);
}

/** Every item found in any song, for the filter on the Songs screen: [[key, name, songs], …]. */
export function itemsInSongs() {
  const count = {};
  for (const s of store.data.songs) for (const [k, x] of Object.entries(s.found?.items || {})) if (x.sure !== 'maybe') count[k] = (count[k] || 0) + 1;
  return Object.entries(count).map(([k, n]) => [k, itemOf(k), n]).filter(x => x[1]).sort((a, b) => a[1].group.localeCompare(b[1].group) || a[1].name.localeCompare(b[1].name));
}

const SURE_TEXT = { likely: 'likely', fits: 'could be', maybe: 'suits it' };

/** "In your songs" for a practice screen: fill `box` with the songs that contain this item. */
export async function songList(box, key) {
  box.dataset.key = key;
  const draw = () => {
    if (!box.isConnected || box.dataset.key !== key) return;       // you've moved on to another technique
    const list = withItem(key), any = store.data.songs.some(s => s.drums) || store.data.scans.some(s => s.bars);
    box.innerHTML = `<h2>In your songs</h2>${list.length ? `<ul class="insongs">${list.slice(0, 12).map(x => `<li><a href="#${x.where}/${x.s.id}${x.where === 'songs' ? '/practice' : ''}" data-find="${esc(key)}"><b>${esc(x.s.title)}</b>
        <span class="meta">${x.n} passage${x.n === 1 ? '' : 's'}${x.top ? ` · up to ♩ = ${x.top}` : ''}${SURE_TEXT[x.sure] ? ` · ${SURE_TEXT[x.sure]}` : ''}</span></a></li>`).join('')}</ul>${list.length > 12 ? `<p class="hint">And ${list.length - 12} more.</p>` : ''}`
      : `<p class="hint">${any ? 'Not found in any song or chart you\'ve transcribed or scanned so far.' : 'Transcribe a song\'s drums (Songs) or scan a chart (Scanner), and the Toolkit will show here where this turns up.'}</p>`}
      ${list.some(x => x.sure === 'maybe') ? '<p class="hint">These songs have fast kick passages this foot technique suits. A recording can\'t show how the drummer\'s feet moved.</p>' : ''}`;
    for (const a of box.querySelectorAll('a[data-find]')) a.onclick = () => store.ui('findOpen', a.dataset.find);
  };
  draw(); await refresh(); draw();
}
