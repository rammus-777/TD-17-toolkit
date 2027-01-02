/* =====================================================================
   drumedit.js — drum transcription on a song's Practice tab
   ---------------------------------------------------------------------
   One panel that:
   - TRANSCRIBES the drums (the drums stem if the song is split, else the
     whole mix) with the model in transcribe.worker.js, for the whole song
     or just the current loop, and snaps the hits to the song's beats
     (drumscore.js).
   - SHOWS the result as notation, a few bars at a time, following the
     playhead while the song plays.
   - PLAYS it along with the song in the current kit (scorelayer.js), so
     you can compare it with the real drums (mute the Drums stem to hear
     only the transcription).
   - EDITING MODE: a grid with one row per drum sound.
       Select tool:  tap a note to select it; with "Add to selection" on
                     (or Shift/Ctrl held), taps add or remove notes; drag
                     across the grid to select everything inside.
       Draw tool:    tap an empty cell to add a note of that row's sound,
                     tap a note to remove it.
       With notes selected: change them to another sound, make them
                     normal / accent / ghost, move them a step earlier or
                     later, set how long cymbals ring (or drag the end of a
                     cymbal's ring line), change the feel of their beats,
                     or delete them.
       "Select all": every note of one sound in the whole song, the loop,
                     or the bars on screen, e.g. to fix a sound the
                     transcriber got wrong throughout.
       Tap a beat's label (16 / 3 / 6 / 32) above the grid to change how
       that beat is divided; its notes snap again from where they were
       heard. Every edit can be undone.
   - CHANGES METER AND TEMPO: the button with the meter on it, next to the
     bar number, opens a form for "7/8 from this bar on" or "150 BPM from
     this bar on" (meterpanel.js).
   - SAVES a MIDI file of it, for Ableton or any DAW.
   ===================================================================== */

import { store, esc } from '../../core/storage.js';
import { media, unpackPCM } from '../../core/media.js';
import { decodeFile, saveBlob, fileName, fmtTime, RATE, cssColor } from '../../core/audiofile.js';
import { detectTempo } from '../../core/bpm.js';
import { Grid, mapFor, rightSpeed, sameMap, fitPart } from '../../core/tempomap.js';
import { barsOf, beatInfo, nameOfMeter, gridFor, tempoOf, startTempoAt } from '../../core/meters.js';
import { findGhosts } from './ghosts.js';
import { playHit, audio } from '../../core/audio.js';
import { INSTRUMENTS, ALL_SOUNDS, KIT_SOUNDS, PERC_SOUNDS, voiceFor } from '../../core/kit.js';
import { loadPercussion } from '../../core/percussion.js';
import { renderPattern } from '../../core/render.js';
import * as ds from './drumscore.js';
import { MeterPanel } from './meterpanel.js';
import { LATIN_BOXES } from './transcribe-core.js';

const RING_CHOICES = [[null, 'Let ring'], [0.25, '1/16 note'], [0.5, '1/8 note'], [1, '1 beat'], [2, '2 beats'], [4, '4 beats']];
const UNDO_MAX = 100;
// Set to false to hide the Latin percussion listener (its model file is then unused).
const LATIN_READY = true;

export class DrumPanel {
  /** box: the panel's element. ctx: { song, app, player, onChange(), wave }
      For a scanned chart (modules/scanner): scan: true, `song` is the chart, `player`
      a ChartPlayer, and onDraw(from, to) is told which bars are showing.
      onScore(score), if given, hears about every new or changed drum part.
      Also only for scanned charts: afterEdit(the score before, as JSON) can add to an edit, and
      barLabel(from, to) and barNumber(bar) name bars that are played more than once. */
  constructor(box, ctx) {
    Object.assign(this, ctx);
    this.box = box;
    this.score = null;
    this.sel = new Set();
    this.undo = []; this.redo = [];
    this.page = 0;                // first bar on screen
    this.follow = true;
    this.editing = false;
    this.tool = 'select';
    this.multi = false;
    this.showAll = false;
    this.metersOpen = false;      // the form for changing the meter
    this.showPerc = false;        // Latin percussion rows in the grid
    this.job = null;
    this.key = `${this.song.id}:drums`;
    this._raf = 0;
    // Playing the transcription on its own ("solo"): the song plays muted
    // underneath, which keeps everything in step (see player.setMuted).
    // When playback stops for any reason, put things back as they were.
    this.solo = false;
    this._onState = () => {
      if (!this.player.playing && this.solo) this.endSolo();
      const b = this.box.querySelector('#dPlayBtn');
      if (b) { b.textContent = this.player.playing ? '❚❚ Pause' : '▶ Play'; b.classList.toggle('on', this.player.playing); }
    };
    this.player.addEventListener('state', this._onState);
    this.load();
  }

  /* ---------------- loading and saving ---------------- */

  async load() {
    const before = this.score && JSON.stringify(this.score);      // (only if this drum part was open already)
    if (!this.score) this.score = await media.get(this.key) || null;
    const s = this.song;
    // The song's tempo or first beat changed since transcribing: re-snap.
    if (!this.scan && this.score && s.bpm && (Math.abs(this.score.bpm - s.bpm) > 1e-6 || Math.abs(this.score.offset - (s.offset || 0)) > 1e-6 || !sameMap(this.score.map, s.tempoMap))) {
      ds.regrid(this.score, { bpm: s.bpm, offset: s.offset || 0, meter: s.meter, meters: s.meters, tempos: s.tempos, map: s.tempoMap });
      // Undo can take it back: it puts the song's tempo back as well (see timingToSong).
      if (before) { this.undo.push(before); this.redo = []; }
      this.notice = 'The song\'s tempo or beat 1 changed since this was transcribed, so the notes were snapped to the new beat grid.';
      this.save();
    }
    // The meter or tempo was changed before this drum part was open. Otherwise: is it an old one that needs its beats cut anew?
    else if (!this.scan && this.score && s.bpm && !ds.sameTempos(this.score, s)) { ds.setTiming(this.score, s); this.save(); }
    else if (!this.scan && this.score && !ds.sameMeters(this.score, s)) { ds.setMeters(this.score, { meter: s.meter || [4, 4], meters: s.meters }); this.save(); }
    else if (this.score && ds.upgrade(this.score)) this.save();
    this.layer.score = this.score;
    if (this.score?.notes.some(n => INSTRUMENTS[n.s]?.perc)) loadPercussion();
    this.render(); this.onScore?.(this.score);
  }

  get layer() { return this.app.score; }

  save() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => {
      if (!this.score) return;
      media.put(this.key, this.score).catch(() => {});
      this.song.drums = { notes: this.score.notes.length, made: this.score.made, edited: Date.now() };
      this.onChange?.(); this.onScore?.(this.score);
    }, 400);
  }

  /** Run an edit with undo. fn changes this.score in place. */
  edit(fn) {
    this.undo.push(JSON.stringify(this.score));
    if (this.undo.length > UNDO_MAX) this.undo.shift();
    this.redo = [];
    fn(); this.afterEdit?.(this.undo[this.undo.length - 1]);
    // Selected notes that no longer exist drop out of the selection.
    const live = new Set(this.score.notes.map(n => n.id));
    for (const id of [...this.sel]) if (!live.has(id)) this.sel.delete(id);
    this.layer.score = this.score;
    this.timingToSong(); this.save(); this.draw();
  }
  /** Change where the bar lines are ({ meter, meters }) or how fast it goes ({ bpm, tempos }), see core/meters.js. */
  setTiming(m) {
    const sc = this.score, { transport } = this.app;
    if (this.scan && 'bpm' in m && !m.tempos && !sc.tempos) {
      // A chart that keeps one tempo goes at the tempo in the bottom bar. Nothing in it changes.
      transport.setBpm(m.bpm); store.set('bpm', transport.bpm);
    } else this.edit(() => {
      if (!('bpm' in m) && !sc.tempos) { ds.setMeters(sc, m); return; }
      const x = { ...sc, tempoMap: sc.map, ...m };
      if (x.tempos) delete x.tempoMap;                // you say what the tempo is now, so stop following the band
      ds.setTiming(sc, x);
    });
    this.meterPanel?.draw();
  }
  /* The click, the loops and the waveform use the song's meter and tempo, so those have to match the
     drum part's. Checked after every edit, and after undo and redo too. */
  timingToSong() {
    const s = this.song, { bpm, offset, meter, meters, tempos, map } = this.score;
    if (this.scan || ds.sameMeters(s, this.score) && ds.sameTempos(s, this.score) && s.bpm === bpm && (s.offset || 0) === (offset || 0) && sameMap(s.tempoMap, map)) return;
    const put = (k, v) => { if (v) s[k] = v; else delete s[k]; };
    if (s.bpm !== bpm) { s.bpm = bpm; s.bpmSource = 'entered'; }
    s.offset = offset || 0; s.meter = meter; put('meters', meters); put('tempos', tempos); put('tempoMap', map);
    this.useTempo();
  }
  /** What the meter and tempo form works on. A chart without tempo changes goes at the tempo in the bottom bar. */
  get timing() { return this.scan && !this.score.tempos ? { ...this.score, bpm: Math.round(this.app.transport.bpm * 100) / 100 } : this.score; }
  /** Which tempo and starting point fit the drum hits between the tempo change at `bar` and the next one? → { bpm, tempos, v } or null */
  fitTempo(bar) {
    const sc = this.score, grid = gridFor(sc), bars = barsOf(sc), at = grid.secAt(bars.start(bar)), next = sc.tempos.find(c => c.bar > bar);
    const end = next ? grid.secAt(bars.start(next.bar)) : Infinity;
    // Filled-in ghost notes were placed on the beats, so they'd prove nothing.
    const fit = fitPart(sc.notes.filter(n => !n.pooled && n.t >= at - 0.04 && n.t < end - 0.04), tempoOf(sc, bar), at);
    if (!fit) return null;
    const x = { ...sc, tempos: sc.tempos.map(c => c.bar === bar ? { ...c, bpm: fit.bpm } : c) };
    return { ...startTempoAt(x, bar, fit.at), v: fit.v };
  }
  step(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(this.score));
    this.score = JSON.parse(from.pop());
    this.layer.score = this.score;
    this.sel.clear(); this.timingToSong(); this.save(); this.draw(); this.meterPanel?.draw();
  }

  /** The panel's Play button: the song and transcription together when
   *  "Play it with the song" is ticked, otherwise the transcription alone. */
  togglePlay() {
    const p = this.player;
    if (p.playing) { p.pause(); return; }
    if (!this.layer.on) {
      this.solo = true;
      this.layer.on = true; p.wantClock = true; p.setMuted(true);
    }
    p.play();
  }

  /** Show the bars from beat a to beat b, and stay there. */
  showBeats(a) {
    this.follow = false; this.page = this.bars.barAt(a);
    const f = this.box.querySelector('#dFollow'); if (f) f.checked = false;
    this.draw();
  }

  /** (Scanned charts) Repeat the bars on screen. They stay put while they loop. */
  loopBars(on) {
    const t = b => ds.secOfBeat(this.score, b), [a, b] = this.pageBeats;
    this.player.setLoop(on, t(a), t(Math.min(b, this.player.end)));
    if (on) { this.follow = false; this.box.querySelector('#dFollow').checked = false; if (this.player.playing) this.player.seek(t(a)); }
  }

  endSolo() {
    this.solo = false;
    const withSong = !!this.box.querySelector('#dPlay')?.checked;
    this.layer.on = withSong; this.player.wantClock = withSong;
    this.player.setMuted(false);
  }

  dispose() {
    this.player.removeEventListener('state', this._onState);
    if (this.solo) this.endSolo();
    cancelAnimationFrame(this._raf);
    this.job?.terminate();
    this.layer.on = false; this.layer.score = null;
    this.player.wantClock = false;
    removeEventListener('keydown', this._keys);
    this._ro?.disconnect();
  }

  /* ---------------- the panel ---------------- */

  render() {
    const s = this.song, sc = this.score;
    const hasDrums = s.audio?.stems?.includes('drums');
    const loop = this.player.loop;
    const loopTxt = loop.b > loop.a ? `${fmtTime(loop.a)}–${fmtTime(loop.b)}` : '';
    if (this.job) return this.progressView();
    if (!sc && this.scan) { this.box.innerHTML = ''; return; }
    if (!sc) {
      this.box.innerHTML = `
        <h2>Drum transcription</h2>
        <p>Writes out the drum part as notation you can read, play along with and correct. It tells apart
          kick, snare, rimshot, side stick, three toms, open, half-open, closed and pedal hi-hat, ride, ride bell and crash.
          In Editing mode you can change any note to another sound.</p>
        ${hasDrums ? '' : '<p class="warn">Works much better on the Drums stem: split the song into stems first (above) if you can.</p>'}
        ${s.bpm ? '' : '<p class="hint">The song\'s tempo will be detected first, so the notes can be snapped to its beats.</p>'}
        <div class="trow">
          <button class="primary" data-a="all">Transcribe the ${hasDrums ? 'drums' : 'whole song'}</button>
          ${loopTxt ? `<button data-a="loop">Only the loop (${loopTxt})</button>` : ''}
        </div>
        ${this.latinBox()}
        <p class="hint">Runs on this device and takes about a minute for a song (longer on a phone). A first draft: expect to fix some notes.</p>
        <p class="warn" id="dMsg"></p>`;
      this.bindLatin();
      this.box.querySelector('[data-a="all"]').onclick = () => this.transcribe(false);
      const l = this.box.querySelector('[data-a="loop"]'); if (l) l.onclick = () => this.transcribe(true);
      return;
    }
    this.box.innerHTML = `
      <h2>${this.scan ? 'The drum part' : 'Drum transcription'}</h2>
      ${this.notice ? `<p class="hint">${esc(this.notice)}</p>` : ''}
      <div class="trow dtop">
        <button id="dPlayBtn" class="dplay ${this.player.playing ? 'on' : ''}">${this.player.playing ? '❚❚ Pause' : '▶ Play'}</button>
        ${this.scan ? `<label class="chk"><input type="checkbox" id="dClick" ${this.player.click ? 'checked' : ''}> Click</label>
        <label class="chk"><input type="checkbox" id="dCount" ${this.player.countIn ? 'checked' : ''}> Count-in</label>
        <label class="chk"><input type="checkbox" id="dLoopBars" ${this.player.loop.on ? 'checked' : ''}> Loop these bars</label>`
        : `<label class="chk"><input type="checkbox" id="dPlay" ${this.layer.on ? 'checked' : ''}> Play it with the song</label>`}
        <label class="chk"><input type="checkbox" id="dFollow" ${this.follow ? 'checked' : ''}> Follow playback</label>
        <button id="dEditBtn" class="${this.editing ? 'on' : ''}" aria-pressed="${this.editing}">${this.editing ? 'Done editing' : 'Editing mode'}</button>
        <button id="dMidi">Save as MIDI</button>
        <details class="more" ${this.scan ? 'hidden' : ''}><summary>More</summary>
          <div class="trow">
            <button id="dRedo">Transcribe again${loopTxt ? '…' : ''}</button>
            ${loopTxt ? `<button id="dRedoLoop">Transcribe the loop again (${loopTxt})</button>` : ''}
            <button id="dDel" class="danger">Delete transcription</button>
          </div>
          ${this.latinBox()}
        </details>
      </div>
      <p class="hint" id="dInfo"></p>
      <label class="chk" id="dPoolBox" hidden><input type="checkbox" id="dPool"> <span id="dPoolText"></span></label>
      <div class="pager trow">
        <button id="dPrev" aria-label="Earlier bars">◀</button><b id="dBars"></b><button id="dNext" aria-label="Later bars">▶</button>
        <button id="dMeter" class="${this.metersOpen ? 'on' : ''}" aria-expanded="${this.metersOpen}"></button>
      </div>
      <div id="dMeters" class="meterbox" ${this.metersOpen ? '' : 'hidden'}></div>
      ${this.scan ? '<div id="dPhoto" class="photo"></div>' : ''}
      <div class="paper"><div id="dScore" class="score"></div></div>
      <div id="dEdit" ${this.editing ? '' : 'hidden'}>
        <div class="etools trow">
          <div class="seg" role="group" aria-label="Tool">
            <button data-tool="select" aria-pressed="${this.tool === 'select'}">Select</button>
            <button data-tool="draw" aria-pressed="${this.tool === 'draw'}">Draw / erase</button>
          </div>
          <label class="chk"><input type="checkbox" id="dMulti" ${this.multi ? 'checked' : ''}> Add to selection</label>
          <button id="dUndo" aria-label="Undo">↶ Undo</button><button id="dRedoE" aria-label="Redo">↷ Redo</button>
        </div>
        <div class="trow selall">
          <span>Select all</span>
          <select id="dAllSound" aria-label="Sound to select">${this.soundOptions()}</select>
          <select id="dAllWhere" aria-label="Where"><option value="song">in the whole song</option>${loop.b > loop.a ? '<option value="loop">in the loop</option>' : ''}<option value="page">in these bars</option></select>
          <button id="dAllGo">Select</button>
        </div>
        <div class="selbar" id="dSelBar"></div>
        <canvas id="dGrid" class="dgrid" aria-label="Drum grid: one row per sound, one column per step"></canvas>
        <div class="trow"><label class="chk"><input type="checkbox" id="dShowAll" ${this.showAll ? 'checked' : ''}> Show every drum sound as a row</label>
          <label class="chk"><input type="checkbox" id="dShowPerc" ${this.showPerc ? 'checked' : ''}> Show Latin percussion rows</label></div>
        <p class="hint">Tap a beat's number above the grid (16, 3, 6, 32) to change how that beat is divided: 16ths, triplets, 16th triplets or 32nds.</p>
      </div>
      <p class="hint credit" ${this.scan ? 'hidden' : ''}>Transcribed with ADTOF (M. Zehren, M. Alunno, P. Bientinesi; PyTorch port by X. Riley) and the Toolkit's own models trained from it with the E-GMD (Google Magenta, CC BY 4.0) and MDB Drums (C. Southall and others) recordings. CC BY-NC-SA 4.0: free for personal, non-commercial use.</p>`;
    const $ = id => this.box.querySelector('#' + id);
    this.bindLatin();
    $('dPlayBtn').onclick = () => this.togglePlay();
    if (this.scan) {
      const p = this.player;
      $('dClick').onchange = e => p.setClick(e.target.checked);
      $('dCount').onchange = e => { p.countIn = e.target.checked; };
      $('dLoopBars').onchange = e => this.loopBars(e.target.checked);
    }
    else $('dPlay').onchange = e => {
      // Ticked while the transcription plays alone: just bring the song in.
      if (this.solo && e.target.checked) { this.solo = false; this.player.setMuted(false); return; }
      this.layer.on = e.target.checked; this.player.wantClock = e.target.checked;
      if (this.player.playing) { this.player.pause(); this.player.play(); }
    };
    $('dPool').onchange = e => { const on = e.target.checked; this.edit(() => ds.setPooled(this.score, on)); };
    $('dFollow').onchange = e => { this.follow = e.target.checked; };
    $('dEditBtn').onclick = () => { this.editing = !this.editing; this.render(); };
    $('dMidi').onclick = () => { saveBlob(ds.toMidi(this.timing, `${s.title} - drums`), fileName(`${s.title} - drums.mid`)); };
    $('dRedo').onclick = () => this.confirm($('dRedo'), 'Tap again: replaces the whole transcription, edits included', () => this.transcribe(false));
    const rl = $('dRedoLoop'); if (rl) rl.onclick = () => this.confirm(rl, 'Tap again: replaces the notes in the loop', () => this.transcribe(true));
    $('dDel').onclick = () => this.confirm($('dDel'), 'Tap again to delete it', async () => {
      await media.del(this.key); this.score = null; this.layer.score = null; this.song.drums = null; this.onChange?.(); this.render(); this.onScore?.(null);
    });
    $('dPrev').onclick = () => { this.follow = false; $('dFollow').checked = false; this.page -= this.barsShown(); this.draw(); this.meterPanel.draw(); };
    $('dNext').onclick = () => { this.follow = false; $('dFollow').checked = false; this.page += this.barsShown(); this.draw(); this.meterPanel.draw(); };
    $('dMeter').onclick = () => {
      this.metersOpen = !this.metersOpen; $('dMeters').hidden = !this.metersOpen;
      $('dMeter').classList.toggle('on', this.metersOpen); $('dMeter').setAttribute('aria-expanded', String(this.metersOpen));
      if (this.metersOpen) this.meterPanel.draw();
    };
    this.meterPanel = new MeterPanel($('dMeters'), {
      get: () => this.timing, set: m => this.setTiming(m), bar: () => this.page, one: () => this.one, where: 'This bar',
      ...(!this.scan && { at: () => this.player.position(), fit: bar => this.fitTempo(bar) }),
      go: bar => this.showBeats(this.bars.start(bar))
    });
    if (this.editing) this.bindEditor();
    this._ro?.disconnect();
    this._ro = new ResizeObserver(() => this.draw());
    this._ro.observe(this.box);
    this.draw();
    this.loop();
  }

  /* Listening for Latin percussion is a choice per song, one instrument at
     a time and all off by default: the listener imagines instruments that
     aren't there, so it only reports the ones you say are.
     "No drum kit": many Latin bands have no kit, but the drum listener has
     never heard a conga or a güiro and writes them down as snare hits. */
  latinBox() {
    if (!LATIN_READY) return '';
    const on = this.song.latin || [];
    return `<details class="latin" ${on.length ? 'open' : ''}><summary>Latin percussion (experimental)</summary>
      <p class="hint">Tick only what you can hear in this song. Mistakes are common, so check these notes.</p>
      <div class="latinlist">${LATIN_BOXES.map(x =>
        `<label class="chk"><input type="checkbox" data-latin="${x.id}" ${on.includes(x.id) ? 'checked' : ''}> ${x.name}</label>`).join('')}</div>
      <label class="chk"><input type="checkbox" id="dNoKit" ${this.song.noKit ? 'checked' : ''} ${on.length ? '' : 'disabled'}> No drum kit in this song, only percussion</label>
    </details>`;
  }
  bindLatin() {
    const boxes = [...this.box.querySelectorAll('[data-latin]')];
    const noKit = this.box.querySelector('#dNoKit');
    for (const c of boxes) c.onchange = () => {
      this.song.latin = boxes.filter(b => b.checked).map(b => b.dataset.latin);
      noKit.disabled = !this.song.latin.length;       // with nothing ticked there'd be nothing to listen for
      this.onChange?.();
    };
    if (noKit) noKit.onchange = () => { this.song.noKit = noKit.checked; this.onChange?.(); };
  }

  confirm(btn, text, fn) {
    if (btn.dataset.armed === '1') fn();
    else { btn.dataset.armed = '1'; btn.textContent = text; }
  }

  usedSounds() {
    const used = new Set(this.score.notes.map(n => n.s));
    return ALL_SOUNDS.filter(k => used.has(k));
  }
  soundOptions() { return this.usedSounds().map(k => `<option value="${k}">${INSTRUMENTS[k].name}</option>`).join(''); }
  rows() {
    const used = new Set(this.score.notes.map(n => n.s));
    const base = ['crash', 'ride', 'hihat', 'snare', 'tomHigh', 'tomMid', 'tomFloor', 'kick'];
    return [...KIT_SOUNDS.filter(k => this.showAll || used.has(k) || base.includes(k)),
      ...PERC_SOUNDS.filter(k => this.showPerc || used.has(k))];
  }
  barsShown() {
    const w = this.box.clientWidth || 600;
    return w < 520 ? 1 : w < 900 ? 2 : 4;
  }
  get bars() { return barsOf(this.score); }
  // The number of the first bar. A scanned chart can start at any number, to match the ones printed in the book.
  get one() { return this.scan ? this.song.first ?? 1 : 1; }
  firstBar() { return this.bars.barAt(Math.min(0, ...this.score.notes.map(n => n.b))); }
  lastBar() { return this.bars.barAt(Math.max(0, ...this.score.notes.map(n => n.b + 0.01))) + 1; }      // (the one after the last)

  /* ---------------- notation + grid drawing ---------------- */

  draw() {
    if (!this.score || !this.box.querySelector('#dScore')) return;
    const n = this.barsShown();
    this.page = Math.max(this.firstBar(), Math.min(this.page, this.lastBar() - 1));
    const from = this.page, to = from + n;
    // Bar 0 and below: a pickup (notes before the first downbeat).
    const one = this.one, bars = this.bars;
    this.box.querySelector('#dBars').textContent = this.barLabel ? this.barLabel(from, Math.min(to, this.lastBar())) : this.scan ? (n === 1 ? `Bar ${from + one}` : `Bars ${from + one}–${Math.min(to, this.lastBar()) - 1 + one}`)
      : n === 1 ? (from + 1 <= 0 ? 'Pickup' : `Bar ${from + 1}`)
      : from + 1 <= 0 ? (to >= 1 ? `Pickup, bars 1–${to}` : 'Pickup') : `Bars ${from + 1}–${to}`;
    // The meters of the bars on screen: "4/4", or "4/4, 7/8" if it changes here.
    const here = [...new Set(Array.from({ length: n }, (_, i) => nameOfMeter(bars.meterOf(from + i))))].join(', ');
    // And their tempos, if you set tempo changes.
    const fast = this.score.tempos ? [...new Set(Array.from({ length: n }, (_, i) => Math.round(tempoOf(this.score, from + i))))].join(', ') + ' BPM' : '';
    const mb = this.box.querySelector('#dMeter'); mb.textContent = fast ? `${here} · ${fast}` : `Meter, tempo: ${here}`; mb.setAttribute('aria-label', `Meter: ${here}${fast && `, tempo: ${fast}`}. Change the meter or tempo`);
    this.box.querySelector('#dInfo').textContent =
      `${this.score.notes.length} notes` + (this.scan ? '' : ` · snapped to ${this.score.map ? `the band's tempo (${[...new Set([this.score.map.low, this.score.map.high])].join('–')} BPM)` : this.score.tempos ? 'the tempos you set' : `${this.score.bpm} BPM`}`) + (this.sel.size ? ` · ${this.sel.size} selected` : '');
    // Ghost notes worked out from repeats rather than heard outright: say so, and let them be switched off.
    const spare = this.score.spare?.length || 0, pooled = spare || this.score.notes.filter(x => x.pooled).length;
    this.box.querySelector('#dPoolBox').hidden = !pooled;
    this.box.querySelector('#dPool').checked = !spare;
    this.box.querySelector('#dPoolText').textContent = `Include ${pooled} faint ghost notes, found by comparing repeated bars (some may be wrong)`;
    // Notation for these bars.
    // One staff for the kit, plus a second for Latin percussion if used.
    // this.vf / vfIds / vfPat list the notes of all staves one after another.
    const box = this.box.querySelector('#dScore');
    box.innerHTML = ''; this.vf = []; this.vfPat = [];
    const ids = this.vfIds = [];
    for (const st of ds.staves(this.score, from, to)) {
      if (st.title) box.insertAdjacentHTML('beforeend', `<p class="stafftitle"><b>${st.title}</b> ${esc(st.key)}</p>`);
      const div = box.appendChild(document.createElement('div'));
      this.vf.push(...renderPattern(div, st.pattern, this.score.meter, { repeat: false, firstBar: this.barNumber?.(from) ?? from + one, perLine: n, grow: true }));
      this.vfPat.push(...st.pattern.notes); ids.push(...st.ids);
    }
    this.vf.forEach((el, i) => {
      if (!el) return;
      const selected = ids[i].some(id => this.sel.has(id));
      el.classList.toggle('sel', selected);
      el.style.cursor = this.editing ? 'pointer' : '';
      el.onclick = this.editing ? () => this.pick(new Set(ids[i]), true) : null;
    });
    this.pageBeats = [bars.start(from), bars.start(to)];
    this.onDraw?.(from, to);
    if (this.editing) {
      this.drawGrid(); this.selBar();
      // Keep the "Select all" list in step with the sounds now in use.
      const all = this.box.querySelector('#dAllSound'), html = this.soundOptions();
      if (all && all.dataset.html !== html) { const v = all.value; all.innerHTML = html; all.dataset.html = html; if (this.usedSounds().includes(v)) all.value = v; }
    }
  }

  /* The grid: rows = sounds, columns = steps (each beat split by its feel). */
  layout() {
    const c = this.box.querySelector('#dGrid');
    const w = c.clientWidth || 600, rows = this.rows();
    const L = Math.min(110, Math.max(70, w * 0.18)), H = 24, top = this.bars.varied || this.score.tempos ? 38 : 26;      // (room for the meter and tempo beside the bar number)
    const [b0, b1] = this.pageBeats;
    const bw = (w - L - 4) / (b1 - b0);
    const cells = []; for (let b = this.bars.barAt(b0); this.bars.start(b) < b1; b++) cells.push(...this.bars.cells(b));
    return { c, w, rows, L, H, top, b0, b1, bw, cells, h: top + rows.length * H + 4 };
  }

  drawGrid() {
    const g = this.layout(); const { c, w, rows, L, H, top, b0, b1, bw, h } = g;
    const dpr = devicePixelRatio || 1;
    c.style.height = h + 'px';
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const col = (n, f) => cssColor(c, n, f);
    const ink = col('--ink', '#111'), mute = col('--mute', '#888'), line = col('--line', '#ccc'),
      red = col('--red', '#d4202a'), panel = col('--panel', '#f3f3f3');
    x.clearRect(0, 0, w, h);
    x.font = '600 12px Barlow, system-ui, sans-serif'; x.textBaseline = 'middle';
    // Row stripes and names.
    rows.forEach((k, r) => {
      const y = top + r * H;
      if (r % 2) { x.fillStyle = panel; x.fillRect(0, y, w, H); }
      x.fillStyle = ink; x.textAlign = 'left';
      x.fillText(INSTRUMENTS[k].row || INSTRUMENTS[k].name, 6, y + H / 2, L - 10);
    });
    // Columns: steps, beats and bars; feel labels on top.
    const bars = this.bars; let shown = '';
    for (const { k, len, bar: nr } of g.cells) {
      const f = ds.feelOf(this.score, k), X = L + (k - b0) * bw;
      for (let j = 1; j < f * len - 1e-6; j++) { x.fillStyle = line; x.globalAlpha = 0.5; x.fillRect(Math.round(X + j * bw / f), top, 1, rows.length * H); }
      x.globalAlpha = 1;
      const bar = k === bars.start(nr);
      x.fillStyle = bar ? ink : mute; x.fillRect(Math.round(X), bar ? 0 : top, bar ? 2 : 1, rows.length * H + (bar ? top : 0));
      x.fillStyle = f === 4 ? mute : red; x.textAlign = 'center';
      x.fillText(String(ds.FEELS[f] && { 4: '16', 3: '3', 6: '6', 8: '32', 5: '5', 7: '7' }[f]), X + bw * len / 2, top - 11);
      if (bar) {
        const m = nameOfMeter(bars.meterOf(nr)), sig = bars.varied && m !== shown ? ` (${m})` : '', at = this.score.tempos?.find(c => c.bar === nr); shown = m;
        x.textAlign = 'left'; x.fillStyle = ink; x.fillText(nr + this.one + sig + (at ? ` ♩=${Math.round(at.bpm)}` : ''), X + 4, 8);
      }
    }
    // Notes.
    const rIdx = new Map(rows.map((k, i) => [k, i]));
    this.hits = [];
    for (const n of this.score.notes) {
      if (n.b < b0 - 1e-6 || n.b >= b1 - 1e-6 || !rIdx.has(n.s)) continue;
      const f = ds.feelOf(this.score, bars.cellAt(n.b).k);
      const cw = bw / f, cx = L + (n.b - b0) * bw + cw / 2, cy = top + rIdx.get(n.s) * H + H / 2;
      const rad = Math.max(4, Math.min(9, cw / 2 - 1, H / 2 - 3));
      // Cymbal ring: a line to where it's choked.
      if (n.ring != null) {
        const ex = cx + n.ring * bw;
        x.strokeStyle = red; x.lineWidth = 2; x.beginPath(); x.moveTo(cx, cy); x.lineTo(ex, cy); x.stroke();
        x.fillStyle = red; x.fillRect(ex - 2, cy - 6, 4, 12);
        this.hits.push({ id: n.id, ring: true, x: ex, y: cy });
      }
      x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2);
      if (n.d === 'ghost') { x.strokeStyle = ink; x.lineWidth = 1.5; x.stroke(); }
      else { x.fillStyle = n.d === 'accent' ? red : ink; x.fill(); }
      if (this.sel.has(n.id)) { x.strokeStyle = red; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, rad + 3, 0, Math.PI * 2); x.stroke(); }
      this.hits.push({ id: n.id, x: cx, y: cy, r: rad + 3 });
    }
    // Marquee.
    if (this.marq) {
      const { x0, y0, x1, y1 } = this.marq;
      x.strokeStyle = red; x.setLineDash([4, 3]); x.lineWidth = 1;
      x.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); x.setLineDash([]);
    }
    // Playhead.
    if (this.player.beat && this.player.playing) {
      const pb = this.player.beatOf(this.player.position());
      if (pb >= b0 && pb < b1) { x.fillStyle = red; x.fillRect(L + (pb - b0) * bw - 1, 0, 2, h); }
    }
    this.geom = g;
  }

  // Grid position → { row sound, beat k, step j, at (beat) } or null.
  cellAt(px, py) {
    const { rows, L, H, top, b0, bw } = this.geom;
    if (px < L) return null;
    const beat = b0 + (px - L) / bw, { k, len } = this.bars.cellAt(beat), f = ds.feelOf(this.score, k);
    const j = Math.min(Math.round(f * len) - 1, Math.floor((beat - k) * f));
    const r = Math.floor((py - top) / H);
    return { sound: py < top ? null : rows[r] || null, k, len, j, at: k + j / f, header: py < top };
  }
  noteAt(px, py) {
    let best = null, bd = Infinity;
    for (const h of this.hits || []) {
      const d = Math.hypot(h.x - px, h.y - py);
      if (h.ring ? d < 12 : d <= h.r) if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  /* ---------------- editing ---------------- */

  bindEditor() {
    const $ = id => this.box.querySelector('#' + id);
    this.box.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { this.tool = b.dataset.tool; this.render(); });
    $('dMulti').onchange = e => { this.multi = e.target.checked; };
    $('dUndo').onclick = () => this.step(this.undo, this.redo);
    $('dRedoE').onclick = () => this.step(this.redo, this.undo);
    $('dShowAll').onchange = e => { this.showAll = e.target.checked; this.draw(); };
    $('dShowPerc').onchange = e => { this.showPerc = e.target.checked; if (this.showPerc) loadPercussion(); this.draw(); };
    $('dAllGo').onclick = () => {
      const s = $('dAllSound').value, where = $('dAllWhere').value;
      let from = -Infinity, to = Infinity;
      if (where === 'loop') { from = this.player.beatOf(this.player.loop.a); to = this.player.beatOf(this.player.loop.b); }
      if (where === 'page') [from, to] = this.pageBeats;
      this.pick(ds.idsOfSound(this.score, s, from, to), this.multi);
    };
    const c = $('dGrid');
    const pos = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.onpointerdown = e => {
      const [px, py] = pos(e); c.setPointerCapture(e.pointerId);
      const add = this.multi || e.shiftKey || e.ctrlKey || e.metaKey;
      const hit = this.noteAt(px, py), cell = this.cellAt(px, py);
      this.drag = { px, py, hit, cell, add, moved: false };
    };
    c.onpointermove = e => {
      const d = this.drag; if (!d) return;
      const [px, py] = pos(e);
      if (Math.hypot(px - d.px, py - d.py) > 6) d.moved = true;
      if (!d.moved) return;
      if (d.hit?.ring) {                       // dragging a cymbal's choke point
        const n = this.score.notes.find(x => x.id === d.hit.id);
        const cell = this.cellAt(px, py); if (!n || !cell) return;
        d.ring = Math.max(0.125, cell.at + 1 / ds.feelOf(this.score, cell.k) - n.b);
        n.ring = d.ring; this.drawGrid();
      } else if (this.tool === 'select' && !d.hit) {
        this.marq = { x0: d.px, y0: d.py, x1: px, y1: py }; this.drawGrid();
      }
    };
    c.onpointerup = e => {
      const d = this.drag; this.drag = null;
      if (!d) return;
      if (d.hit?.ring && d.moved) {             // finish a ring drag as one undoable edit
        const n = this.score.notes.find(x => x.id === d.hit.id); const v = n.ring;
        n.ring = d.prev; this.edit(() => ds.setRing(this.score, new Set([n.id]), v));
        return;
      }
      if (this.marq) {                          // marquee selection
        const { x0, y0, x1, y1 } = this.marq; this.marq = null;
        const ids = new Set((this.hits || []).filter(h => !h.ring && h.x >= Math.min(x0, x1) && h.x <= Math.max(x0, x1) && h.y >= Math.min(y0, y1) && h.y <= Math.max(y0, y1)).map(h => h.id));
        this.pick(ids, d.add); return;
      }
      if (d.moved) return;
      if (d.cell?.header) {                     // tap a beat label: next feel
        const k = d.cell.k, can = ds.feelsFor(d.cell.len), next = can[(can.indexOf(ds.feelOf(this.score, k)) + 1) % can.length];
        this.edit(() => ds.resnapBeats(this.score, [k], next)); return;
      }
      if (this.tool === 'draw') {
        if (d.hit && !d.hit.ring) this.edit(() => ds.remove(this.score, new Set([d.hit.id])));
        else if (d.cell?.sound) { this.audition(d.cell.sound); this.edit(() => ds.add(this.score, d.cell.sound, d.cell.at)); }
        return;
      }
      if (d.hit && !d.hit.ring) { this.audition(this.score.notes.find(n => n.id === d.hit.id)?.s); this.pick(new Set([d.hit.id]), d.add); }
      else if (!d.add) { this.sel.clear(); this.draw(); }
      else if (d.cell?.sound && !d.cell.header) this.audition(d.cell.sound);
    };
    // Remember the ring value before a drag starts (for undo).
    c.addEventListener('pointerdown', () => {
      const d = this.drag; if (d?.hit?.ring) d.prev = this.score.notes.find(x => x.id === d.hit.id)?.ring;
    });
    // Keyboard: Delete, arrows, Ctrl+Z / Ctrl+Y (not while typing).
    removeEventListener('keydown', this._keys);
    this._keys = e => {
      if (!this.editing || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.step(this.redo, this.undo) : this.step(this.undo, this.redo); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.step(this.redo, this.undo); }
      else if (!this.sel.size) return;
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.edit(() => ds.remove(this.score, this.sel)); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); this.edit(() => ds.move(this.score, this.sel, -1)); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); this.edit(() => ds.move(this.score, this.sel, 1)); }
      else if (e.key === 'Escape') { this.sel.clear(); this.draw(); }
    };
    addEventListener('keydown', this._keys);
  }

  pick(ids, add) {
    if (!add) this.sel = new Set(ids);
    else if ([...ids].every(id => this.sel.has(id))) ids.forEach(id => this.sel.delete(id));   // all already selected: toggle off
    else ids.forEach(id => this.sel.add(id));
    this.draw();
  }

  audition(sound) {
    if (!sound) return;
    audio.ensure();
    playHit(voiceFor(sound, store.settings.kit || 'metal'), audio.now + 0.01, 0.8);
  }

  // The bar of actions for the selected notes.
  selBar() {
    const bar = this.box.querySelector('#dSelBar'); if (!bar) return;
    if (!this.sel.size) { bar.innerHTML = '<p class="hint">Select notes to change them.</p>'; return; }
    const notes = this.score.notes.filter(n => this.sel.has(n.id));
    const sounds = new Set(notes.map(n => n.s));
    const cymbals = notes.some(n => INSTRUMENTS[n.s]?.cymbal);
    const cells = notes.map(n => this.bars.cellAt(n.b)), beats = [...new Set(cells.map(c => c.k))];
    const can = ds.FEEL_ORDER.filter(f => cells.some(c => ds.feelsFor(c.len).includes(f)));      // (half a beat can't be a triplet)
    const feels = new Set(beats.map(k => ds.feelOf(this.score, k)));
    bar.innerHTML = `
      <div class="trow">
        <b>${this.sel.size} selected</b>
        <label>Change to <select id="dTo">
          ${sounds.size > 1 ? '<option value="">(several sounds)</option>' : ''}
          ${[['Drum kit', KIT_SOUNDS], ['Latin percussion', PERC_SOUNDS]].map(([label, list]) => `<optgroup label="${label}">${list.map(k =>
            `<option value="${k}" ${sounds.size === 1 && sounds.has(k) ? 'selected' : ''}>${INSTRUMENTS[k].name}</option>`).join('')}</optgroup>`).join('')}
        </select></label>
        <div class="seg" role="group" aria-label="Dynamics">
          <button data-d="">Normal</button><button data-d="accent">Accent</button><button data-d="ghost">Ghost</button>
        </div>
        <label>Grace notes <select id="dFlam"><option value="0">None</option><option value="1">Flam</option><option value="2">Drag</option></select></label>
        <button id="dLeft" aria-label="One step earlier">◀ Earlier</button><button id="dRight" aria-label="One step later">Later ▶</button>
      </div>
      <div class="trow">
        ${cymbals ? `<label>Ring <select id="dRing">${RING_CHOICES.map(([v, t]) => `<option value="${v ?? ''}">${t}</option>`).join('')}</select></label>` : ''}
        <label>Feel of ${beats.length === 1 ? 'this beat' : `these ${beats.length} beats`} <select id="dFeel">
          ${feels.size > 1 ? '<option value="">(mixed)</option>' : ''}
          ${can.map(f => `<option value="${f}" ${feels.size === 1 && feels.has(f) ? 'selected' : ''}>${ds.FEELS[f].name}</option>`).join('')}
        </select></label>
        <button id="dDelSel" class="danger">Delete</button>
        <button id="dClear">Clear selection</button>
      </div>`;
    const $ = id => bar.querySelector('#' + id);
    $('dTo').onchange = e => { if (e.target.value) { this.audition(e.target.value); this.edit(() => ds.setSound(this.score, this.sel, e.target.value)); } };
    bar.querySelectorAll('[data-d]').forEach(b => b.onclick = () => this.edit(() => ds.setDynamic(this.score, this.sel, b.dataset.d)));
    const flams = new Set(notes.map(n => n.flam || 0)); $('dFlam').value = flams.size === 1 ? [...flams][0] : '';
    $('dFlam').onchange = e => this.edit(() => ds.setFlam(this.score, this.sel, +e.target.value));
    $('dLeft').onclick = () => this.edit(() => ds.move(this.score, this.sel, -1));
    $('dRight').onclick = () => this.edit(() => ds.move(this.score, this.sel, 1));
    const r = $('dRing');
    if (r) {
      const rings = new Set(notes.filter(n => INSTRUMENTS[n.s]?.cymbal).map(n => n.ring ?? ''));
      r.value = rings.size === 1 ? String([...rings][0]) : '';
      r.onchange = e => this.edit(() => ds.setRing(this.score, this.sel, e.target.value === '' ? null : +e.target.value));
    }
    $('dFeel').onchange = e => { if (e.target.value) this.edit(() => ds.resnapBeats(this.score, beats, +e.target.value)); };
    $('dDelSel').onclick = () => this.edit(() => ds.remove(this.score, this.sel));
    $('dClear').onclick = () => { this.sel.clear(); this.draw(); };
  }

  /* ---------------- following playback ---------------- */

  loop() {
    cancelAnimationFrame(this._raf);
    let lastBar = null, lastBeat = null;
    const tick = () => {
      this._raf = requestAnimationFrame(tick);
      if (!this.score || !this.player.beat || !this.box.isConnected) return;
      const pb = this.player.beatOf(this.player.position());
      if (this.follow && this.player.playing) {
        const n = this.barsShown(), bar = this.bars.barAt(pb);
        const page = Math.floor((bar - this.firstBar()) / n) * n + this.firstBar();
        if (page !== this.page && page !== lastBar) { lastBar = page; this.page = page; this.draw(); return; }
      }
      // Highlight the notes being played in the notation.
      if (this.vf && this.player.playing) {
        const [b0] = this.pageBeats || [0];
        const cur = Math.floor((pb - b0) * 4) / 4;
        if (cur !== lastBeat) {
          lastBeat = cur;
          const pat = this.vfPat;
          this.vf.forEach((el, i) => el?.classList.toggle('on', pat[i] && !pat[i].rest && pb - b0 >= pat[i].beat - 0.01 && pb - b0 < pat[i].beat + 0.2));
        }
        if (this.editing) this.drawGrid();
      }
    };
    tick();
  }

  /* ---------------- transcribing ---------------- */

  progressView() {
    this.box.innerHTML = `<h2>Transcribing the drums…</h2>
      <progress id="dProg" max="1" value="${this.prog || 0}"></progress>
      <p class="hint" id="dProgText">${esc(this.progText || 'Getting ready…')}</p>
      <button id="dCancel">Cancel</button>`;
    this.box.querySelector('#dCancel').onclick = () => { this.job?.terminate(); this.job = null; this.render(); };
  }

  /** The song's tempo was found or changed here: tell the player and the rest of the page. */
  useTempo() {
    this.player.beat = beatInfo(this.song);
    this.onChange?.('tempo');
  }

  async transcribe(loopOnly) {
    const s = this.song;
    const show = (v, t) => {
      this.prog = v; this.progText = t;
      const p = this.box.querySelector('#dProg'); if (p) { p.value = v; this.box.querySelector('#dProgText').textContent = t; }
    };
    this.job = { terminate() {} };
    this.progressView();
    try {
      show(0, 'Reading the audio…');
      let channels;
      if (s.audio?.stems?.includes('drums')) channels = unpackPCM(await media.get(`${s.id}:stem:drums`));
      else channels = (await decodeFile(await media.get(`${s.id}:original`))).channels;
      let guessed = false;               // did we just work out the tempo ourselves?
      // The beat grid is needed to snap notes: detect it first if unknown.
      if (!s.bpm) {
        show(0.02, 'Finding the tempo…');
        await new Promise(r => setTimeout(r, 20));
        const r = detectTempo(channels, RATE, 4);
        if (!r) throw new Error('couldn\'t find the tempo. Set the BPM (below) and try again.');
        Object.assign(s, { bpm: r.bpm, offset: r.offset, bpmSource: 'detected from the audio' });
        guessed = true;
        this.useTempo();
      }
      // Only the loop: cut it out (with half a second either side for context).
      let shift = 0, keep = null;
      if (loopOnly) {
        const { a, b } = this.player.loop;
        const i0 = Math.max(0, Math.floor((a - 0.5) * RATE)), i1 = Math.min(channels[0].length, Math.ceil((b + 0.5) * RATE));
        channels = channels.map(ch => ch.slice(i0, i1));
        shift = i0 / RATE; keep = [a, b];
      }
      const worker = new Worker(new URL('./transcribe.worker.js', import.meta.url), { type: 'module' });
      this.job = worker;
      const result = await new Promise((ok, fail) => {
        worker.onmessage = e => {
          const m = e.data;
          if (m.type === 'progress') show(m.done, m.done < 0.15 ? 'Listening…' : m.done < 0.95 ? 'Recognizing the drums…' : 'Putting it together…');
          else if (m.type === 'result') ok(m); else if (m.type === 'error') fail(new Error(m.message));
        };
        worker.onerror = e => fail(new Error(e.message || 'the transcriber stopped unexpectedly'));
        const [L, R] = channels.map(c => new Float32Array(c));
        const latin = LATIN_READY ? s.latin || [] : [];
        worker.postMessage({ left: L, right: R, latin, kit: !(s.noKit && latin.length) }, [L.buffer, R.buffer]);
      });
      worker.terminate(); this.job = null;
      let hits = result.hits.map(h => ({ ...h, t: h.t + shift }));
      if (keep) hits = hits.filter(h => h.t >= keep[0] - 0.02 && h.t < keep[1] - 0.02);
      // Did the band drift? Then follow it beat by beat (unless you asked for a fixed tempo).
      const kit = hits.filter(h => !INSTRUMENTS[h.s]?.perc), duration = shift + channels[0].length / RATE;
      if (!loopOnly && !s.fixedTempo && !s.tempos) {      // (nor if you've set the tempo changes yourself)
        const one = s.oneSet || !guessed ? s.offset || 0 : null;
        // Now that we know the hits: was the tempo counted at half (or 2/3) speed? Only ask about a tempo the app found itself,
        // and not if you've already halved or doubled it: then you know better.
        const fix = /^detected from/.test(s.bpmSource || '') && !/halved|doubled/.test(s.bpmSource) && !s.tempoMap && rightSpeed(hits, s, duration);
        if (fix) { Object.assign(s, fix, { bpmSource: 'corrected to fit the hits' }); this.useTempo(); }
        // Percussion counts too: congas keep time as well as a kit does.
        const map = mapFor(hits, s, duration, one);
        if (map || s.tempoMap) {
          // The detected tempo can be 2/3 or 3/2 of the real one; mapFor says so if it had to correct it.
          if (map?.bpm) { s.bpm = map.bpm; s.bpmSource = 'corrected to fit the hits'; }
          if (map) { s.tempoMap = map; s.offset = Math.round(new Grid({ map }).secAt(0) * 1000) / 1000; } else delete s.tempoMap;
          this.useTempo();
        }
      }
      const grid = { bpm: s.bpm, offset: s.offset || 0, meter: s.meter || [4, 4], meters: s.meters, tempos: s.tempos, map: s.tempoMap };
      // Faint ghost notes that only show up when repeated bars are compared.
      if (!loopOnly && result.snare) {
        hits = [...hits, ...findGhosts(result.snare, 1, [0], 100, kit, gridFor(grid), duration, barsOf(s))].sort((a, b) => a.t - b.t);
      }
      const fresh = ds.fromHits(hits, grid);
      if (keep && this.score) {
        // Replace just the loop's notes, as one undoable edit.
        const from = ds.beatOfSec(this.score, keep[0]), to = ds.beatOfSec(this.score, keep[1]);
        this.edit(() => {
          this.score.notes = this.score.notes.filter(n => n.b < from - 1e-6 || n.b >= to - 1e-6);
          let id = this.score.notes.reduce((m, n) => Math.max(m, n.id), 0);
          for (const n of fresh.notes) this.score.notes.push({ ...n, id: ++id });
          for (const [k, f] of Object.entries(fresh.feel)) if (+k >= from - 1 && +k < to) this.score.feel[k] = f;
          this.score.notes.sort((a, b) => a.b - b.b);
        });
      } else {
        if (this.score) this.undo.push(JSON.stringify(this.score));
        this.score = fresh;
        fresh.source = s.audio?.stems?.includes('drums') ? 'drums stem' : 'whole song';
      }
      this.notice = `Found ${hits.length} hits in ${Math.max(1, Math.round(result.seconds))} s.` +
        (loopOnly ? ' (Loop only.)' : '') + ' Turn on "Play it with the song" to compare, and use Editing mode to fix what it got wrong.';
      this.layer.score = this.score;
      if (this.score.notes.some(n => INSTRUMENTS[n.s]?.perc)) loadPercussion();
      this.page = this.bars.barAt(ds.beatOfSec(this.score, this.player.position()));
      this.save(); this.render();
    } catch (err) {
      this.job?.terminate?.(); this.job = null;
      this.render();
      const m = this.box.querySelector('#dMsg') || this.box.querySelector('#dInfo');
      if (m) m.textContent = `The transcription didn't work: ${err.message}`;
    }
  }
}
