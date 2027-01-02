/* =====================================================================
   songs/hear.js — run the drum transcriber on a song
   ---------------------------------------------------------------------
   The listening itself happens in transcribe.worker.js, in the background, so the
   page stays usable. This file starts it and passes on what it says. Used by
   the drum part editor ("Transcribe") and by the Scanner, which listens to a
   song to find where a chart starts in it.
   ===================================================================== */

import { media, unpackPCM } from '../../core/media.js';
import { decodeFile } from '../../core/audiofile.js';

// Set to false to hide the Latin percussion listener (its model file is then unused).
export const LATIN_READY = true;

/** The sound to listen to: the drums stem if the song was split, else the whole song. */
export async function soundOf(s) {
  if (s.audio?.stems?.includes('drums')) return unpackPCM(await media.get(`${s.id}:stem:drums`));
  return (await decodeFile(await media.get(`${s.id}:original`))).channels;
}

/**
 * Listen for drum hits.
 *   channels  [left, right] samples
 *   song      for its percussion settings (`latin`, `noKit`)
 *   show      (0..1, text) is called as it goes
 * Returns { done, stop }: `done` is a promise of { hits, snare, seconds }, `stop()` gives up.
 */
export function hear(channels, song, show) {
  const worker = new Worker(new URL('./transcribe.worker.js', import.meta.url), { type: 'module' });
  const done = new Promise((ok, fail) => {
    worker.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') show(m.done, m.done < 0.15 ? 'Listening…' : m.done < 0.95 ? 'Recognizing the drums…' : 'Putting it together…');
      else if (m.type === 'result') ok(m); else if (m.type === 'error') fail(new Error(m.message));
    };
    worker.onerror = e => fail(new Error(e.message || 'the transcriber stopped unexpectedly'));
    const [L, R] = channels.map(c => new Float32Array(c));            // copies: what's sent to a worker is gone here
    const latin = LATIN_READY ? song.latin || [] : [];
    worker.postMessage({ left: L, right: R, latin, kit: !(song.noKit && latin.length) }, [L.buffer, R.buffer]);
  }).finally(() => worker.terminate());
  return { done, stop: () => worker.terminate() };
}
