/* =====================================================================
   metronome.js — the click layer and the always-visible metronome bar
   ---------------------------------------------------------------------
   THE CLICK LAYER
   A transport layer (see transport.js) that produces clicks for the
   current meter: a high click on beat 1 (if "accent" is on), a middle
   click on every beat, and soft clicks on subdivisions.

   WHAT "A BEAT" MEANS IN EACH METER
   /4 meters (4/4, 3/4 ...): the quarter note.
   Compound /8 meters (6/8, 9/8, 12/8): the dotted quarter, which is how
     drummers count them ("1 2" in 6/8, with three eighths per beat).
   Other /8 meters (3/8, 5/8, 7/8): the eighth note.
   The tempo shown in the bar uses that same beat, so 6/8 at "♩. = 60"
   is what you'd read in a book. Internally the transport always runs in
   quarter notes; toDisplay()/fromDisplay() convert.

   THE BAR (UI)
   Fixed at the bottom of every screen: play/stop, tempo −/+, tap tempo,
   beat lights, and a "More" panel with meter, subdivision and volume.
   ===================================================================== */

import { setKit } from './kit.js';
import { kitOptions } from './kits.js';
import { audio, voices, CLICKS } from './audio.js';
import { store } from './storage.js';

const EPS = 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-4;

export class ClickLayer {
  constructor() {
    this.meter = [4, 4];
    this.perBeat = 1;      // clicks per beat: 1, 2, 3 (triplets) or 4
    this.accent = true;
    this.enabled = true;   // false = silent (e.g. "Click" off while a rudiment plays)
    this.forceUntil = 0;   // clicks always sound before this beat (count-ins)
  }
  /** Length of one beat, in quarter notes. */
  get pulse() {
    const [n, d] = this.meter;
    if (d === 8) return (n % 3 === 0 && n > 3) ? 1.5 : 0.5;
    return 4 / d;
  }
  /** Length of one bar, in quarter notes. */
  get bar() { return this.meter[0] * 4 / this.meter[1]; }
  get beatsPerBar() { return Math.round(this.bar / this.pulse); }

  schedule(from, to, tr) {
    const step = this.pulse / this.perBeat;
    for (let k = Math.ceil(from / step - EPS); k * step < to - EPS; k++) {
      const b = k * step;
      if (b < from - EPS) continue;
      if (!this.enabled && b >= this.forceUntil - EPS) continue;
      const inBar = ((b % this.bar) + this.bar) % this.bar;
      let level = near(inBar, 0) || near(inBar, this.bar) ? 'bar' : near(inBar % this.pulse, 0) || near(inBar % this.pulse, this.pulse) ? 'beat' : 'sub';
      if (level === 'bar' && !this.accent) level = 'beat';
      voices.click(tr.timeAt(b), level);
    }
  }
}

/* Tempo unit helpers: transport bpm (quarters) <-> what the bar shows. */
export function unitFor(meter) {
  const [n, d] = meter;
  if (d === 8) return (n % 3 === 0 && n > 3) ? { sym: '♩.', factor: 1.5, name: 'dotted quarter' } : { sym: '♪', factor: 0.5, name: 'eighth' };
  if (d === 2) return { sym: '𝅗𝅥', factor: 2, name: 'half' };
  return { sym: '♩', factor: 1, name: 'quarter' };
}
export const toDisplay = (bpm, meter) => Math.round(bpm / unitFor(meter).factor);
export const fromDisplay = (v, meter) => v * unitFor(meter).factor;

const METERS = ['2/4', '3/4', '4/4', '5/4', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];
const SUBS = [[1, 'Beats only'], [2, '2 per beat'], [3, '3 per beat'], [4, '4 per beat']];

/** Build the bottom bar. `app` holds the shared transport and click layer. */
export function mountBar(el, app) {
  const { transport, click } = app;
  el.innerHTML = `
    <div class="more" id="mMore" hidden>
      <label>Meter <select id="mMeter">${METERS.map(m => `<option>${m}</option>`).join('')}</select></label>
      <label>Sound <select id="mSound">${Object.entries(CLICKS).map(([k, c]) => `<option value="${k}">${c.name}</option>`).join('')}</select></label>
      <button id="mHear" class="hear" aria-label="Hear this click sound">Hear it</button>
      <label>Clicks <select id="mSub">${SUBS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      <label class="chk"><input type="checkbox" id="mAccent"> Accent beat 1</label>
      <label>Tempo <span class="rangeval"><b id="mRangeVal"></b> BPM</span> <input type="range" id="mRange" min="20" max="300" aria-describedby="mRangeVal"></label>
      <label>Drum kit <select id="mKit">${kitOptions(store.settings.kit)}</select></label>
      <label>Kit volume <input type="range" id="mVol" min="0" max="100"></label>
      <label>Click volume <input type="range" id="mClickVol" min="0" max="100"></label>
    </div>
    <div class="row">
      <button id="mPlay" class="play" aria-label="Start metronome">▶</button>
      <div class="tempo">
        <button id="mDown" aria-label="Slower">−</button>
        <label class="bpm"><span id="mUnit">♩ =</span><input id="mBpm" inputmode="numeric" type="number" min="20" max="300" aria-label="Tempo"></label>
        <button id="mUp" aria-label="Faster">+</button>
      </div>
      <button id="mTap" class="tap">Tap</button>
      <div class="lights" id="mLights" aria-hidden="true"></div>
      <button id="mMoreBtn" class="morebtn" aria-expanded="false" aria-controls="mMore">Sound settings</button>
    </div>`;
  const $ = id => el.querySelector('#' + id);
  const s = store.settings;

  // Apply saved settings.
  click.meter = s.meter; click.perBeat = s.perBeat; click.accent = s.accent;
  transport.setBpm(s.bpm);
  audio.setVolumes(s.volume, s.clickVolume);
  audio.clickSound = s.clickSound;

  function refresh() {
    const u = unitFor(click.meter);
    $('mUnit').textContent = u.sym + ' =';
    $('mBpm').value = toDisplay(transport.bpm, click.meter);
    $('mRange').value = toDisplay(transport.bpm, click.meter);
    $('mRangeVal').textContent = toDisplay(transport.bpm, click.meter);
    $('mMeter').value = click.meter.join('/');
    $('mSub').value = click.perBeat;
    $('mAccent').checked = click.accent;
    $('mSound').value = audio.clickSound;
    $('mKit').value = s.kit || 'metal';
    $('mVol').value = Math.round(s.volume * 100);
    $('mClickVol').value = Math.round(s.clickVolume * 100);
    $('mPlay').textContent = transport.running ? '■' : '▶';
    $('mPlay').setAttribute('aria-label', transport.running ? 'Stop' : 'Start metronome');
    $('mPlay').classList.toggle('on', transport.running);
    $('mLights').innerHTML = Array.from({ length: click.beatsPerBar }, () => '<i></i>').join('');
  }
  app.refreshBar = refresh;
  window.addEventListener('kitchange', e => { store.set('kit', e.detail); $('mKit').value = e.detail; });

  // Kits added, renamed or hidden on the Sounds screen: rebuild the menu.
  window.addEventListener('kitlist', () => { $('mKit').innerHTML = kitOptions(store.settings.kit); });

  const setDisplayBpm = v => {
    if (!Number.isFinite(v)) return;
    transport.setBpm(fromDisplay(v, click.meter));
    store.set('bpm', transport.bpm);
  };

  $('mPlay').onclick = () => transport.toggle();
  $('mDown').onclick = () => setDisplayBpm(toDisplay(transport.bpm, click.meter) - 1);
  $('mUp').onclick = () => setDisplayBpm(toDisplay(transport.bpm, click.meter) + 1);
  $('mBpm').onchange = e => setDisplayBpm(+e.target.value);
  $('mRange').oninput = e => setDisplayBpm(+e.target.value);
  $('mMeter').onchange = e => { click.meter = e.target.value.split('/').map(Number); store.set('meter', click.meter); refresh(); };
  $('mSub').onchange = e => { click.perBeat = +e.target.value; store.set('perBeat', click.perBeat); };
  /* Changing the sound plays one bar of it (unless the metronome is
     already running, in which case you just hear the change). */
  const preview = () => {
    if (transport.running) return;
    const ctx = audio.ensure(); ctx.resume();
    const t = ctx.currentTime + 0.05, gap = 60 / transport.bpm * click.pulse;
    ['bar', 'beat', 'beat', 'beat'].forEach((lvl, i) => voices.click(t + i * gap, lvl));
  };
  $('mKit').onchange = e => setKit(e.target.value);
  $('mSound').onchange = e => { audio.clickSound = e.target.value; store.set('clickSound', e.target.value); preview(); };
  $('mHear').onclick = preview;
  $('mAccent').onchange = e => { click.accent = e.target.checked; store.set('accent', click.accent); };
  $('mVol').oninput = e => { s.volume = e.target.value / 100; audio.setVolumes(s.volume, s.clickVolume); store.set('volume', s.volume); };
  $('mClickVol').oninput = e => { s.clickVolume = e.target.value / 100; audio.setVolumes(s.volume, s.clickVolume); store.set('clickVolume', s.clickVolume); };
  $('mMoreBtn').onclick = () => {
    const panel = $('mMore'); panel.hidden = !panel.hidden;
    $('mMoreBtn').setAttribute('aria-expanded', String(!panel.hidden));
  };

  /* Tap tempo: average the gaps between your last few taps.
     A pause longer than 2 seconds starts a new count. */
  let taps = [];
  $('mTap').onclick = () => {
    const now = performance.now();
    taps = taps.filter(t => now - t < 2000).concat(now).slice(-6);
    if (taps.length >= 2) {
      const gaps = taps.slice(1).map((t, i) => t - taps[i]);
      const avg = gaps.reduce((a, b) => a + b) / gaps.length;
      setDisplayBpm(Math.round(60000 / avg));
    }
  };

  transport.addEventListener('state', refresh);
  transport.addEventListener('tempo', () => {
    $('mBpm').value = toDisplay(transport.bpm, click.meter);
    $('mRange').value = toDisplay(transport.bpm, click.meter);
    $('mRangeVal').textContent = toDisplay(transport.bpm, click.meter);
  });

  // Beat lights: light the current beat of the bar while running.
  (function animate() {
    const lights = $('mLights').children;
    const on = transport.running ? Math.floor((((transport.beat % click.bar) + click.bar) % click.bar) / click.pulse + 1e-6) : -1;
    for (let i = 0; i < lights.length; i++) lights[i].className = i === on ? (i === 0 ? 'on one' : 'on') : '';
    requestAnimationFrame(animate);
  })();

  refresh();
}
