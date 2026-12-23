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

/** → [{ id, title, artist, album, year, length (s), url, kind, note, rank }], best first
    (see rank() below). sort: 'album' (album versions first) or 'date' (oldest first).
    onRetry(seconds) is called before each wait, so the screen can say so. */
export async function searchRecording(title, artist, { onRetry, sort = 'album' } = {}) {
  const q = [`recording:"${title.replace(/"/g, '')}"`, artist ? `artist:"${artist.replace(/"/g, '')}"` : '']
    .filter(Boolean).join(' AND ');
  const url = `${API}?query=${encodeURIComponent(q)}&fmt=json&limit=50`;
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
  const out = (data.recordings || []).map(describe);
  return sortResults(out, sort);
}

/* WHY LIVE VERSIONS SHOW UP
   In MusicBrainz every performance is its own "recording": the studio
   take, each concert, each radio session. Concert recordings are often
   more numerous than the album one. But each recording lists the releases
   it's on, and each release says what kind it is ("release group" type:
   Album / Single / EP, plus extras like Live or Compilation), and whether
   it's an official release or a bootleg. That's what we rank by. */

const KIND_ORDER = { album: 0, single: 1, ep: 1, compilation: 2, soundtrack: 2, other: 3, live: 4, bootleg: 5 };

function releaseKind(rel) {
  const rg = rel['release-group'] || {};
  const extra = (rg['secondary-types'] || []).map(x => x.toLowerCase());
  if (rel.status && rel.status !== 'Official') return 'bootleg';
  if (extra.includes('live')) return 'live';
  if (extra.includes('compilation')) return 'compilation';
  if (extra.includes('soundtrack')) return 'soundtrack';
  const type = (rg['primary-type'] || '').toLowerCase();
  return type === 'album' ? 'album' : type === 'single' ? 'single' : type === 'ep' ? 'ep' : 'other';
}

function describe(r) {
  // The recording's best release: an official studio album if it's on one,
  // otherwise single/EP, compilation, and so on; the earliest of the best kind.
  const rels = (r.releases || []).map(rel => ({ rel, kind: releaseKind(rel) }));
  rels.sort((x, y) => KIND_ORDER[x.kind] - KIND_ORDER[y.kind] || (x.rel.date || '9999').localeCompare(y.rel.date || '9999'));
  const best = rels[0];
  // A recording's own note ("live, 2000-12-07: …") also marks live versions.
  const note = r.disambiguation || '';
  let kind = best?.kind || 'other';
  if (/\blive\b|session|demo|rehearsal|remix/i.test(note) && KIND_ORDER[kind] < KIND_ORDER.live) kind = 'live';
  // The date of the release shown (the album's), else the recording's first release.
  const date = best?.rel.date || r['first-release-date'] || '';
  return {
    id: r.id,
    title: r.title,
    artist: (r['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join(''),
    album: best?.rel.title || '',
    year: date.slice(0, 4),
    date,
    length: r.length ? Math.round(r.length / 1000) : null,
    kind, note,
    url: `https://musicbrainz.org/recording/${r.id}`
  };
}

/** The ways results can be sorted (the "Sort by" menu). */
export const SORTS = { album: 'Album versions first', longest: 'Longest first', newest: 'Newest first', oldest: 'Oldest first' };

/** album:   studio album versions first, then singles/EPs, compilations,
             live and bootlegs; oldest first within each.
    longest / newest / oldest: by length or date (unknown ones last). */
export function sortResults(list, sort = 'album') {
  const oldest = (x, y) => (x.date || '9999').localeCompare(y.date || '9999');
  const newest = (x, y) => (y.date || '').localeCompare(x.date || '');
  const longest = (x, y) => (y.length || 0) - (x.length || 0);
  const album = (x, y) => KIND_ORDER[x.kind] - KIND_ORDER[y.kind] || oldest(x, y);
  const cmp = { album, longest, newest, oldest, date: oldest }[sort] || album;   // ("date" was the old name for oldest)
  return list.slice().sort(cmp);
}

export const KIND_NAMES = { album: 'Studio album', single: 'Single', ep: 'EP', compilation: 'Compilation', soundtrack: 'Soundtrack', other: 'Other release', live: 'Live', bootleg: 'Unofficial' };
