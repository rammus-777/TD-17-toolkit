/* =====================================================================
   songs/create.js — making a song entry, and giving it its recording
   ---------------------------------------------------------------------
   Two places do this: the song library, and the Scanner ("Use it in a song",
   where you can add the song a chart belongs to without leaving the page).
   Sharing the code means a song is the same whichever way it was added.
   ===================================================================== */

import { media, newId } from '../../core/media.js';
import { decodeFile } from '../../core/audiofile.js';

/** A new, empty song. It isn't in the library until you push it onto store.data.songs. */
export const newSong = ({ title, artist = '' }) => ({ id: newId(), title, artist, status: 'learning',
  meter: [4, 4], rate: 1, links: [], files: [], sections: [], mix: {}, created: Date.now(), updated: Date.now() });

/** Keep an audio file with a song. Returns the decoded sound. Throws if it can't be read, and then nothing has changed. */
export async function attachAudio(s, file) {
  const d = await decodeFile(file);
  await media.persist();
  await media.put(`${s.id}:original`, file);
  s.audio = { name: file.name, type: file.type, size: file.size, duration: d.duration, added: Date.now(), stems: [] };
  if (!s.length) s.length = Math.round(d.duration);
  return d;
}
