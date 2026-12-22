/* =====================================================================
   spotify.js — song details from a Spotify link
   ---------------------------------------------------------------------
   TWO LEVELS
   1. No setup: Spotify's "oEmbed" link preview (the same thing chat apps
      use to show a song card) gives the song's TITLE and COVER ART for any
      track link. We use it as soon as you paste a link.
   2. Full details (artist, album, year, length) need Spotify's Web API,
      which only answers apps that sign in. You create a free "app" on
      Spotify's developer site once (Development Mode, which requires
      Premium), paste its Client ID here, and sign in with your account.

   SIGNING IN: "Authorization Code with PKCE"
   The standard, safe way for a web page with no server: no password or
   secret ever touches the Toolkit.
     a) We make a random secret "verifier" and send Spotify only a
        scrambled fingerprint of it (the "challenge").
     b) Spotify asks you to agree, then sends you back here with a
        one-time code.
     c) We trade code + the original verifier for an access token (valid
        an hour) and a refresh token (to get new ones without asking you
        again). Only someone holding the verifier can do that trade.
   We ask for NO permissions ("scopes"): the token can read public song
   info and nothing about your account, playlists or listening.

   Tokens are kept in this browser only (not in backup files). "Disconnect"
   forgets them; you can also remove access at spotify.com/account/apps.
   ===================================================================== */

const KEY = 'drummers-toolkit/spotify';
const AUTH = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';

/** The exact address Spotify sends you back to. Must match the app's
    Redirect URI on Spotify's site, character for character. */
export const redirectUri = () => location.origin + location.pathname;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const keep = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked */ } };

/** The 22-character track id in a Spotify link (or null). */
export const spotifyId = url => (String(url || '').match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/) || [])[1] || null;
export const trackUrl = id => `https://open.spotify.com/track/${id}`;

export const clientId = () => load().clientId || '';
export const connected = () => !!load().refresh;

/* ---------- level 1: the link preview ---------- */

/** → { title, cover } or throws. No sign-in needed. */
export async function preview(id) {
  const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(trackUrl(id))}`);
  if (!res.ok) throw new Error(`Spotify's link preview didn't answer (${res.status}).`);
  const d = await res.json();
  return { title: d.title || '', cover: d.thumbnail_url || '' };
}

/* ---------- level 2: signing in ---------- */

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Send the browser to Spotify's sign-in. returnTo: the Toolkit address to come back to (e.g. "#songs/abc/about"). */
export async function connect(id, returnTo) {
  id = id.trim();
  if (!/^[0-9a-f]{32}$/i.test(id)) throw new Error('That doesn\'t look like a Client ID (it\'s 32 letters and numbers, from your app\'s Settings on Spotify\'s developer site).');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  keep({ ...load(), clientId: id, pending: { verifier, state, returnTo } });
  location.assign(`${AUTH}?${new URLSearchParams({
    response_type: 'code', client_id: id, redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, state
  })}`);
}

/**
 * Called once when the Toolkit starts. If Spotify just sent us back here
 * (…/?code=…&state=…), finish signing in, tidy the address and return
 * { returnTo, message }. Otherwise returns null.
 */
export async function finishConnect() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return null;
  const v = load(), pending = v.pending || {};
  history.replaceState(null, '', redirectUri() + (pending.returnTo || '#songs'));
  const done = message => { keep({ ...load(), pending: undefined }); return { returnTo: pending.returnTo || '#songs', message }; };
  if (p.get('error')) return done(p.get('error') === 'access_denied' ? 'Spotify sign-in was cancelled.' : `Spotify said: ${p.get('error')}`);
  if (!pending.state || p.get('state') !== pending.state) return done('That Spotify sign-in didn\'t come from this Toolkit, so it was ignored. Try connecting again.');
  try {
    const t = await tokenRequest({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), client_id: v.clientId, code_verifier: pending.verifier });
    keep({ clientId: v.clientId, access: t.access_token, refresh: t.refresh_token, expires: Date.now() + (t.expires_in - 60) * 1000 });
    return { returnTo: pending.returnTo || '#songs', message: 'Spotify connected.', ok: true };
  } catch (err) { return done(err.message); }
}

async function tokenRequest(body) {
  const res = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Spotify sign-in failed: ${d.error_description || d.error || res.status}.`);
  return d;
}

/** A valid access token, refreshed when it has run out. */
async function token() {
  const v = load();
  if (!v.refresh) throw new Error('Connect Spotify first.');
  if (v.access && Date.now() < v.expires) return v.access;
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: v.refresh, client_id: v.clientId });
    keep({ ...v, access: t.access_token, refresh: t.refresh_token || v.refresh, expires: Date.now() + (t.expires_in - 60) * 1000 });
    return t.access_token;
  } catch (err) {
    keep({ clientId: v.clientId });     // the sign-in expired or was removed: start over
    throw new Error('Your Spotify connection has expired. Connect again.');
  }
}

export function disconnect() { keep({ clientId: clientId() }); }

/** One track's details → { title, artist, album, year, length (s), cover, url } */
export async function track(id) {
  const res = await fetch(`${API}/tracks/${id}`, { headers: { Authorization: `Bearer ${await token()}` } });
  if (res.status === 401) { keep({ ...load(), access: null, expires: 0 }); return track(id); }
  if (res.status === 403) throw new Error('Spotify refused (403). In Development Mode, your Spotify account must be the app\'s owner or listed under User Management on the developer site, and the owner needs Premium.');
  if (res.status === 429) throw new Error('Spotify says too many requests. Wait a minute and try again.');
  if (!res.ok) throw new Error(`Spotify answered with an error (${res.status}).`);
  const t = await res.json();
  return {
    title: t.name,
    artist: (t.artists || []).map(a => a.name).join(', '),
    album: t.album?.name || '',
    year: (t.album?.release_date || '').slice(0, 4),
    length: t.duration_ms ? Math.round(t.duration_ms / 1000) : null,
    cover: t.album?.images?.[0]?.url || '',
    url: trackUrl(id)
  };
}
