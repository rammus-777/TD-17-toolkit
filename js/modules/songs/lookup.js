/* =====================================================================
   lookup.js — song details from MusicBrainz
   ---------------------------------------------------------------------
   MusicBrainz (musicbrainz.org) is a free, open music encyclopedia run by
   a non-profit. Its public API answers browser requests directly, no key
   needed. We use it to fill in album, year and length, and keep a link to
   the entry as the source of those details.

   Their rules ask for at most about one request per second. We send one
   when you press "Look up", and if it's turned away (503), wait and try
   again a few times, further apart each time.
   ===================================================================== */

const API = 'https://musicbrainz.org/ws/2/recording';

// MusicBrainz answers "503 Service Unavailable" when it's turning requests
// away: more than about one request per second from your internet address
// (which you can share with many strangers on mobile data), or when the
// whole service is busy at peak times. Waiting a little and asking again
// usually works, so we try up to four times, waiting longer each time.
const WAITS = [0, 2000, 4000, 8000];
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** → [{ id, title, artist, album, year, length (s), url }]
    onRetry(seconds) is called before each wait, so the screen can say so. */
export async function searchRecording(title, artist, { onRetry } = {}) {
  const q = [`recording:"${title.replace(/"/g, '')}"`, artist ? `artist:"${artist.replace(/"/g, '')}"` : '']
    .filter(Boolean).join(' AND ');
  const url = `${API}?query=${encodeURIComponent(q)}&fmt=json&limit=10`;
  let res = null, lastProblem = '';
  for (let i = 0; i < WAITS.length; i++) {
    if (WAITS[i]) { onRetry?.(WAITS[i] / 1000, i); await sleep(WAITS[i]); }
    try {
      res = await fetch(url, { headers: { Accept: 'application/json' } });
    } catch {
      // A network error (no answer at all): offline, or a page that isn't
      // allowed to contact other websites (the preview inside Claude).
      res = null; lastProblem = 'network';
      continue;
    }
    if (res.ok) break;
    lastProblem = res.status;
    if (res.status !== 503 && res.status !== 429 && res.status < 500) break;   // a real error: don't retry
  }
  if (!res?.ok) {
    if (lastProblem === 'network') throw new Error('Couldn\'t reach MusicBrainz. Check your internet connection. (The preview copy inside Claude can\'t contact other websites; use the full Toolkit.)');
    if (lastProblem === 503 || lastProblem === 429) throw new Error('MusicBrainz is turning requests away right now (it answered "503": too busy). It limits how often it answers each internet address, which on mobile data can be shared with many people, and it gets overloaded at peak times. Try again in a few minutes or on Wi-Fi, or type the details in yourself.');
    throw new Error(`MusicBrainz answered with an error (${lastProblem}). Try again later, or type the details in yourself.`);
  }
  const data = await res.json();
  return (data.recordings || []).map(r => {
    // Prefer the earliest release the recording appears on.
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
