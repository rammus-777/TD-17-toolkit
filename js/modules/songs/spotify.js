/* =====================================================================
   spotify.js — what we can get from a Spotify song link, with no setup
   ---------------------------------------------------------------------
   Spotify's "oEmbed" link preview (the same thing chat apps use to show a
   song card) gives the song's TITLE and COVER ART for any track link,
   without signing in. We use it as soon as you paste a link.

   Full details (artist, album, year, length) would need Spotify's Web API
   and a developer app with sign-in. That was tried and removed (December
   2026): MusicBrainz gives the same details with no setup. See
   DECISIONS.md if it's ever wanted again.
   ===================================================================== */

/** The 22-character track id in a Spotify link (or null). */
export const spotifyId = url => (String(url || '').match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/) || [])[1] || null;
export const trackUrl = id => `https://open.spotify.com/track/${id}`;

/** → { title, cover } or throws. No sign-in needed. */
export async function preview(id) {
  const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(trackUrl(id))}`);
  if (!res.ok) throw new Error(`Spotify's link preview didn't answer (${res.status}).`);
  const d = await res.json();
  return { title: d.title || '', cover: d.thumbnail_url || '' };
}
