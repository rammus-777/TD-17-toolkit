/* =====================================================================
   main.js — starts the Toolkit
   ---------------------------------------------------------------------
   1. Loads your saved data.
   2. Creates the shared pieces every module uses (the `app` object):
        transport  the one clock (tempo, play/stop)
        click      the metronome layer
        pattern    the layer that plays exercises
   3. Builds the metronome bar at the bottom.
   4. Shows one module at a time, chosen by the address (#rudiments ...).

   ADDING A NEW SECTION LATER = add one line to MODULES and one nav link.
   ===================================================================== */

import { load } from './core/storage.js';
import { Transport } from './core/transport.js';
import { ClickLayer, mountBar } from './core/metronome.js';
import { PatternLayer } from './core/notation.js';
import { PolyLayer } from './core/poly.js';
import home from './modules/home/view.js';
import rudiments from './modules/rudiments/view.js';
import techniques from './modules/techniques/view.js';
import rhythm from './modules/rhythm/view.js';
import log from './modules/log/view.js';
import data from './modules/data/view.js';

const MODULES = { home, rudiments, techniques, rhythm, log, data };

load();
const transport = new Transport();
const app = {
  transport,
  click: transport.add(new ClickLayer()),
  pattern: transport.add(new PatternLayer()),
  poly: transport.add(new PolyLayer())
};

mountBar(document.getElementById('bar'), app);

/* ---- simple router: #rudiments → the rudiments module ---- */
const view = document.getElementById('view');
let current = null;
function route() {
  const id = (location.hash.slice(1) || 'home');
  const mod = MODULES[id] || home;
  if (current === mod) return;
  current?.unmount();
  current = mod;
  view.innerHTML = '';
  mod.mount(view, app);
  document.querySelectorAll('#nav a').forEach(a => a.setAttribute('aria-current', String(a.getAttribute('href') === '#' + mod.id)));
  document.title = mod.id === 'home' ? "Drummer's Toolkit" : `${mod.title} · Drummer's Toolkit`;
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
route();

/* Space bar starts/stops the metronome from anywhere (unless you're typing). */
addEventListener('keydown', e => {
  if (e.code !== 'Space' || /INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) return;
  e.preventDefault();
  transport.toggle();
});

/* Offline support: register the service worker (sw.js). Only works on a
   real web address (https, or localhost while testing), so in previews it
   quietly does nothing. */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* preview or blocked: fine */ });
}
