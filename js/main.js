/* =====================================================================
   main.js — starts the Toolkit
   ---------------------------------------------------------------------
   1. Loads your saved data.
   2. Creates the shared pieces every module uses (the `app` object):
        transport  the one clock (tempo, play/stop)
        click      the metronome layer
        pattern    the layer that plays exercises
        spoken     the voice that says an exercise's sticking
   3. Builds the metronome bar at the bottom.
   4. Shows one module at a time, chosen by the address (#rudiments ...).

   ADDING A NEW SECTION LATER = add one line to MODULES and one nav link.
   ===================================================================== */

import { load, store } from './core/storage.js';
import { Transport } from './core/transport.js';
import { ClickLayer, mountBar } from './core/metronome.js';
import { PatternLayer } from './core/notation.js';
import { SpokenLayer } from './core/spoken.js';
import { PolyLayer } from './core/poly.js';
import { ScoreLayer } from './modules/songs/scorelayer.js';
import { syncKits, cleanSamples } from './core/kits.js';
import home from './modules/home/view.js';
import rudiments from './modules/rudiments/view.js';
import techniques from './modules/techniques/view.js';
import rhythm from './modules/rhythm/view.js';
import songs from './modules/songs/view.js';
import scanner from './modules/scanner/view.js';
import sounds from './modules/sounds/view.js';
import log from './modules/log/view.js';
import data from './modules/data/view.js';

const MODULES = { home, rudiments, techniques, rhythm, songs, scanner, sounds, log, data };

load();
syncKits();                          // your own drum kits join the built-in ones
cleanSamples().catch(() => {});      // tidy up sound files of deleted kits
const transport = new Transport();
const app = {
  transport,
  click: transport.add(new ClickLayer()),
  pattern: transport.add(new PatternLayer()),
  poly: transport.add(new PolyLayer()),
  score: transport.add(new ScoreLayer())     // a song's drum transcription (songs/scorelayer.js)
};

app.spoken = transport.add(new SpokenLayer(app.pattern, app.click));   // follows the pattern, so it comes after it

mountBar(document.getElementById('bar'), app);

/* The preview copy inside Claude runs in a locked-down frame: it can't
   reach other websites (MusicBrainz), show other sites' players
   (Spotify), save files, or download the stem model. Say so once, with
   a link to the full Toolkit. */
export const FULL_URL = 'https://rammus-777.github.io/TD-17-toolkit/';
export const isPreview = !/(^|\.)github\.io$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);
if (isPreview && !store.ui('previewNoteHidden')) {
  const n = document.createElement('p');
  n.className = 'previewnote';
  n.innerHTML = `This is the preview copy inside Claude. Song lookups, the Spotify player, saving files and splitting stems only work in the
    <a href="${FULL_URL}" target="_blank" rel="noopener">full Toolkit</a>. <button aria-label="Hide this note">✕</button>`;
  n.querySelector('button').onclick = () => { store.ui('previewNoteHidden', true); n.remove(); };
  document.getElementById('view').before(n);
}

// Handy for poking around in the browser's developer console
// (e.g. toolkit.transport.bpm). Nothing depends on it.
window.toolkit = app;

/* ---- simple router: #rudiments → the rudiments module ----
   Anything after a slash is passed on: #songs/abc123 opens the Songs
   module at song abc123. */
const view = document.getElementById('view');
let current = null;
function route() {
  const [id, ...rest] = (location.hash.slice(1) || 'home').split('/');
  const mod = MODULES[id] || home;
  if (current === mod) { mod.route?.(rest); return; }
  current?.unmount();
  current = mod;
  view.innerHTML = '';
  mod.mount(view, app, rest);
  document.querySelectorAll('#nav a').forEach(a => a.setAttribute('aria-current', String(a.getAttribute('href') === '#' + mod.id)));
  // On a phone the section names scroll sideways: bring the current one into sight.
  const nav = document.getElementById('nav'), here = nav.querySelector('[aria-current=true]');
  if (here) nav.scrollLeft = here.offsetLeft - nav.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
  document.title = mod.id === 'home' ? "Drummer's Toolkit" : `${mod.title} · Drummer's Toolkit`;
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
route();

/* Space bar starts/stops the metronome from anywhere (unless you're typing),
   or the song, on a song's Practice tab. */
addEventListener('keydown', e => {
  if (e.code !== 'Space' || /INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) return;
  e.preventDefault();
  if (app.onSpace?.()) return;      // a screen can take it over (the song player does)
  transport.toggle();
});

/* Offline support: register the service worker (sw.js). Only works on a
   real web address (https, or localhost while testing), so in previews it
   quietly does nothing. */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* preview or blocked: fine */ });
}
