/* =====================================================================
   home/view.js — the start screen: pick up where you left off, and see
   which sections exist and which are coming.
   ===================================================================== */

import { store, esc, fmtDay } from '../../core/storage.js';
import { RUDIMENTS } from '../rudiments/data.js';

const COMING = [
  ['Kit connection', 'Your TD-17 over USB or Bluetooth: hit-by-hit timing feedback, grooves through its own kits']
];

export default {
  id: 'home', title: 'Home',
  mount(el) {
    const last = RUDIMENTS.find(r => r.id === store.ui('rudiment'));
    const recent = [...store.data.sessions].sort((a, b) => b.at - a.at)[0];
    el.innerHTML = `
      <div class="page">
        <section class="hero">
          <h1>Drummer's Toolkit</h1>
          <p>Practice rudiments with notation and playback, keep the metronome running from any screen, and log each session to watch your tempos climb.</p>
          <div class="trow">
            <a class="primary btnlink" href="#rudiments">${last ? `Continue: ${esc(last.name)}` : 'Start with the rudiments'}</a>
            <a class="btnlink" href="#log">Practice Log</a>
          </div>
          ${recent ? `<p class="hint">Last session: ${esc(recent.name)} at ${esc(recent.unit)} = ${esc(recent.shown)}, ${fmtDay(recent.at)}.</p>` : ''}
        </section>
        <section>
          <h2>Ready now</h2>
          <div class="cards">
            <a class="mod" href="#rudiments"><b>Rudiments</b><span>All 40 PAS rudiments and 52 hybrids: notation, playback, speed trainer</span></a>
            <a class="mod" href="#techniques"><b>Techniques/Exercises</b><span>Blast beats, double bass, and your own techniques and exercises, with speed ladders</span></a>
            <a class="mod" href="#rhythm"><b>Rhythm Lab</b><span>Polyrhythms: two layers, a circle to watch and a grid to count</span></a>
            <a class="mod" href="#songs"><b>Songs</b><span>Your song library with journal and Spotify, plus the Stem lab: split songs, play drumless, slow down, loop. See which blast beats, double bass and rudiments a song uses</span></a>
            <a class="mod" href="#scanner"><b>Scanner</b><span>Photos of drum charts and book pages into notation you can play, loop and correct</span></a>
            <a class="mod" href="#sounds"><b>Sounds</b><span>Your drum kits: swap and tune single sounds, load your own files, choose what the kit menus list</span></a>
            <a class="mod" href="#log"><b>Practice Log</b><span>Sessions, ratings and your best clean tempo over time</span></a>
            <a class="mod" href="#data"><b>Backup</b><span>Save or load your data to move it between devices</span></a>
          </div>
          <h2>Coming next</h2>
          <div class="cards soon">${COMING.map(([t, d]) => `<div class="mod"><b>${t}</b><span>${d}</span></div>`).join('')}</div>
        </section>
      </div>`;
  },
  unmount() {}
};
