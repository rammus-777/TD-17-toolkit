/* =====================================================================
   lookup.js — song details from MusicBrainz
   ---------------------------------------------------------------------
   MusicBrainz (musicbrainz.org) is a free, open music encyclopedia run by
   a non-profit. Its public API answers browser requests directly, no key
   needed. We use it to fill in album, year and length, and keep a link to
   the entry as the source of those details.

   Their rules ask for at most about one request per second; we only ever
   send one when you press "Look up".
   ===================================================================== */

const API = 'https://musicbrainz.org/ws/2/recording';

/** → [{ id, title, artist, album, year, length (s), url }] */
export async function searchRecording(title, artist) {
  const q = [`recording:"${title.replace(/"/g, '')}"`, artist ? `artist:"${artist.replace(/"/g, '')}"` : '']
    .filter(Boolean).join(' AND ');
  let res;
  try {
    res = await fetch(`${API}?query=${encodeURIComponent(q)}&fmt=json&limit=10`, { headers: { Accept: 'application/json' } });
  } catch {
    // A network error (not an answer from MusicBrainz): offline, or a page
    // that isn't allowed to contact other websites (the preview inside Claude).
    throw new Error('Couldn\'t reach MusicBrainz. Check your internet connection. (The preview copy inside Claude can\'t contact other websites; use the full Toolkit.)');
  }
  if (!res.ok) throw new Error(`MusicBrainz didn't answer (${res.status}). Try again in a moment.`);
  const data = await res.json();
  return (data.recordings || []).map(r => {
    // Prefer the earliest official album the recording appears on.
    const rel = (r.releases || []).slice().sort((x, y) => (x.date || '9999').localeCompare(y.date || '9999'))[0];
    return {
      id: r.id,
      title: r.title,
      artist: (r['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join(''),
      album: rel?.title || '',
      year: (r['first-release-date'] || rel?.date || '').slice(0, 4),
      length: r.length ? Math.round(r.length / 1000) : null,
      url: `https://musicbrainz.org/recording/${r.id}`
    };
  });
}
