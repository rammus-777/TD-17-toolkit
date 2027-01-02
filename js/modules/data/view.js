/* =====================================================================
   data/view.js — Backup & data
   ---------------------------------------------------------------------
   Light-version "sync": save a backup file on one device, open it on the
   other. Importing always keeps a copy of what was there first, and
   "Undo last import" puts it back. (The Hub will replace this with
   one-button sync between phone and computer.)
   ===================================================================== */

import { syncKits } from '../../core/kits.js';
import { store, persistent, fmtDay, fmtTime } from '../../core/storage.js';

let el;
export default {
  id: 'data', title: 'Backup',
  mount(root) {
    el = root;
    el.innerHTML = `
      <div class="page narrow">
        <h1>Backup & data</h1>
        <p id="dStatus" class="hint"></p>
        <section class="card">
          <h2>Save a backup</h2>
          <p>Your practice log, settings, techniques, exercises, drum kits and song library (details, BPM, sections, links, notes) in one small file. Save one before clearing your browser, and use it to move your data to another device.</p>
          <p class="hint">Not included: songs' audio, stems and attached files (too big for one file). To move a song's stems, use "Save stems as WAV" on the song, then "Add stem files" on the other device. Kits that use your own sound files are the same: save each as one file from the Sounds screen.</p>
          <div class="trow"><button id="dSave" class="primary">Save backup file</button><button id="dCopy">Copy backup text</button></div>
          <p class="saved" id="dSaveMsg" role="status"></p>
        </section>
        <section class="card">
          <h2>Load a backup</h2>
          <p>Replaces what's in this browser with the file's contents. A copy of the current data is kept first, so you can undo.</p>
          <div class="trow"><label class="filebtn">Choose backup file<input type="file" id="dFile" accept=".json,application/json"></label>
          <button id="dUndo" hidden>Undo last import</button></div>
          <details><summary>Or paste backup text</summary>
            <p class="hint">If you used "Copy backup text" (for example in the preview inside Claude, which can't save files), paste it here.</p>
            <textarea id="dPaste" rows="5" placeholder='{"schema":1, …}'></textarea>
            <button id="dPasteLoad">Load pasted backup</button>
          </details>
          <p class="saved" id="dLoadMsg" role="status"></p>
        </section>
      </div>`;
    const $ = id => el.querySelector('#' + id);
    const status = () => {
      const n = store.data.sessions.length;
      $('dStatus').textContent = persistent
        ? `${n} session${n === 1 ? '' : 's'} stored in this browser.`
        : 'This browser isn\'t letting the Toolkit save, so nothing will be kept after you close it. Save a backup file before you leave.';
      const b = store.beforeImport();
      $('dUndo').hidden = !b;
      if (b) $('dUndo').textContent = `Undo last import (restore data from ${fmtDay(b.saved)}, ${fmtTime(b.saved)})`;
    };

    $('dSave').onclick = () => {
      const d = new Date();
      const name = `drummers-toolkit-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
      try {
        const url = URL.createObjectURL(new Blob([store.exportJSON()], { type: 'application/json' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        $('dSaveMsg').textContent = `Saved ${name} to your downloads. If nothing appeared, use "Copy backup text" instead.`;
      } catch { $('dSaveMsg').textContent = 'This page can\'t save files here. Use "Copy backup text" instead.'; }
    };
    $('dCopy').onclick = async () => {
      try { await navigator.clipboard.writeText(store.exportJSON()); $('dSaveMsg').textContent = 'Backup copied. Paste it into a note or file to keep it.'; }
      catch { $('dSaveMsg').textContent = 'Copying isn\'t allowed here.'; }
    };
    $('dFile').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const n = store.importJSON(await f.text()); syncKits();
        $('dLoadMsg').textContent = `Loaded ${n} session${n === 1 ? '' : 's'} and ${store.data.songs.length} song${store.data.songs.length === 1 ? '' : 's'} from ${f.name}. Your previous data is kept until you undo or import again.`;
      } catch (err) { $('dLoadMsg').textContent = 'Couldn\'t load that file: ' + err.message; }
      e.target.value = ''; status();
    };
    $('dPasteLoad').onclick = () => {
      const text = $('dPaste').value.trim(); if (!text) return;
      try {
        const n = store.importJSON(text); syncKits();
        $('dLoadMsg').textContent = `Loaded ${n} session${n === 1 ? '' : 's'} and ${store.data.songs.length} song${store.data.songs.length === 1 ? '' : 's'} from the pasted text. Your previous data is kept until you undo or import again.`;
        $('dPaste').value = '';
      } catch (err) { $('dLoadMsg').textContent = 'Couldn\'t load that text: ' + err.message; }
      status();
    };
    $('dUndo').onclick = () => { if (store.undoImport()) syncKits(), $('dLoadMsg').textContent = 'Restored the data from before the import.'; status(); };
    status();
  },
  unmount() {}
};
