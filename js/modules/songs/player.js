/* =====================================================================
   player.js — plays a song (or its stems) at any speed, with the click
   ---------------------------------------------------------------------
   SPEED WITHOUT CHIPMUNKS
   Playing audio slower normally lowers its pitch. A "time-stretcher"
   changes speed while keeping pitch: we use Signalsmith Stretch (MIT
   licence), which runs inside the browser's audio thread.

   ALL STEMS IN ONE STRETCHER
   The stems go into ONE stretcher as one multi-channel recording (drums
   L+R, bass L+R, …). That keeps them perfectly in step at any speed.
   After it, a "splitter" separates the pairs again so each stem gets its
   own volume knob (mute, solo, drumless …) without touching the audio.

   THE CLICK FOLLOWS THE SONG (when "Click with the song" is on)
   With the song's BPM and first beat known, every point in the song has a
   beat number: beat = (seconds − firstBeat) × BPM ÷ 60. On Play we tell
   the shared clock (transport.js) "at this moment we're at beat X, at
   this tempo", so the metronome's clicks land on the song's beats, at any
   speed. Changing the tempo in the bottom bar changes the song's speed.
   With the click off, the song plays on its own: the metronome in the
   bottom bar, if running, keeps its own tempo and isn't touched.

   WHEN THE TEMPO CHANGES DURING THE SONG (the band drifts, or you set tempo
   changes) one BPM isn't enough for the clock, so it gets a "line": when every
   beat of the song will sound. See lineFor() in core/tempomap.js.

   Where the bar lines are, in a song that changes meter, comes from
   core/meters.js: the click gets the song's list of bars.

   LOOPS
   The stretcher loops a section by itself. At each repeat we only tell the
   clock "this moment is now called beat A again", so the click carries on
   and its first beat stays on the song's.
   ===================================================================== */

import SignalsmithStretch from '../../../vendor/signalsmith/SignalsmithStretch.mjs';
import { audio } from '../../core/audio.js';
import { RATE } from '../../core/audiofile.js';
import { lineFor } from '../../core/tempomap.js';

const LEAD = 0.12;        // seconds between pressing Play and the first sound
export const MIN_RATE = 0.5, MAX_RATE = 1.25;

export class SongPlayer extends EventTarget {
  constructor(app) {
    super();
    this.app = app;
    this.node = null; this.out = null; this.gains = {};
    this.names = []; this.duration = 0;
    this.rate = 1;
    this.playing = false; this.pausedAt = 0;
    this.anchor = { out: 0, in: 0 };          // "at audio time `out`, the song was at `in` seconds"
    this.loop = { on: false, a: 0, b: 0 };
    this.beat = null;                         // from beatInfo() in core/meters.js, when the song's tempo is known
    this.click = false; this.countIn = false;
    this.wantClock = false;                   // something else follows the song's beats (a transcription playing along)
    this.startedClock = false;
    this.nextWrap = Infinity;
    this._busy = false;
    this._timer = setInterval(() => this._tick(), 25);
    this._onTempo = () => this._tempoFromBar();
    // Stopped from the bottom bar while the click follows the song: stop the song too.
    this._onClock = () => { if (!app.transport.running && this.playing && this.usedClock) { this.startedClock = false; this.pause(); } };
    app.transport.addEventListener('tempo', this._onTempo);
    app.transport.addEventListener('state', this._onClock);
  }

  /** tracks: [{ name, channels: [Float32Array L, R] }] at 44.1 kHz. The arrays are handed over (not copied). */
  async load(tracks) {
    this.pause(); this._teardown();
    const ctx = audio.ensure();
    const n = tracks.length;
    this.names = tracks.map(t => t.name);
    this.duration = tracks[0].channels[0].length / RATE;
    this.node = await SignalsmithStretch(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2 * n] });
    // Phones: a lighter setting, so 4 stems at once don't overload the processor.
    if (/Android|iPhone|iPad/i.test(navigator.userAgent)) await this.node.configure({ blockMs: null, preset: 'cheaper' });
    const split = ctx.createChannelSplitter(2 * n);
    this.node.connect(split);
    this.out = ctx.createGain();
    this.out.gain.value = this.muted ? 0 : this._vol ?? 0.9;
    this.out.connect(audio.master);
    this.gains = {};
    tracks.forEach((t, i) => {
      const merge = ctx.createChannelMerger(2);
      split.connect(merge, 2 * i, 0); split.connect(merge, 2 * i + 1, 1);
      const g = ctx.createGain(); merge.connect(g).connect(this.out);
      this.gains[t.name] = g;
    });
    const chans = tracks.flatMap(t => t.channels);
    await this.node.addBuffers(chans, chans.map(c => c.buffer));
    this.pausedAt = Math.min(this.pausedAt, this.duration);
    this.dispatchEvent(new Event('state'));
  }

  setGain(name, g) { if (this.gains[name]) this.gains[name].gain.setTargetAtTime(g, audio.now, 0.02); }
  setVolume(v) { this._vol = v; if (this.out && !this.muted) this.out.gain.setTargetAtTime(v, audio.now, 0.02); }
  // Silences the song without stopping it. The drum transcription's own Play
  // button uses this to play the transcription alone: the song still runs
  // underneath, so position, speed, loops and the click all keep working
  // exactly as they do with the song audible.
  setMuted(m) {
    this.muted = !!m;
    if (this.out) this.out.gain.setTargetAtTime(this.muted ? 0 : this._vol ?? 0.9, audio.now, 0.01);
  }

  /** Where the song is (seconds) at audio time t (default: now). */
  position(t = audio.now) {
    if (!this.playing) return this.pausedAt;
    let p = this.anchor.in + Math.max(0, t - this.anchor.out) * this.rate;
    const { on, a, b } = this.loop;
    if (on && b > a && this.anchor.in < b && p >= b) p = a + (p - b) % (b - a);
    return p;
  }

  get beat() { return this._beat; }
  // Changed while playing (you added a meter or tempo change): the click follows right away.
  set beat(b) {
    const old = this._beat; this._beat = b;
    if (!b || !this.playing || !this.usedClock) return;
    this.app.click.follow(b); this.app.refreshBar?.();
    if (old && old.grid !== b.grid && (old.grid.varied || b.grid.varied)) { const t = Math.max(audio.now, this.anchor.out); this._alignClock(t, this.position(t)); }
  }
  beatOf(sec) { return this.beat ? this.beat.grid.beatAt(sec) : 0; }
  /** The song's own tempo at a moment. */
  bpmOf(sec) { return this.beat.grid.bpmAt(sec); }

  async play(from = this.pausedAt) {
    if (!this.node || this.playing) return;
    const ctx = audio.ensure(); await ctx.resume();
    if (from >= this.duration - 0.05) from = this.loop.on ? this.loop.a : 0;
    if (this.loop.on && (from < this.loop.a || from >= this.loop.b)) from = this.loop.a;
    // Use the shared clock only when the song needs it: a click or count-in
    // to play, or a transcription playing along. Otherwise the song plays on
    // its own and a running metronome carries on independently.
    const useClock = !!this.beat && (this.click || this.countIn || this.wantClock);
    const { bars } = this.beat || {}, countSec = useClock && this.countIn ? bars.len(bars.barAt(this.beatOf(from))) * 60 / (this.bpmOf(from) * this.rate) : 0;
    const t0 = ctx.currentTime + LEAD + countSec;
    this._applyLoop();
    this.node.schedule({ output: t0, input: from, rate: this.rate, active: true });
    this.anchor = { out: t0, in: from };
    this.playing = true;
    this._planWrap();
    this.usedClock = useClock;
    if (useClock) this._startClock(t0, from);
    this.dispatchEvent(new Event('state'));
  }

  pause() {
    if (!this.playing) return;
    this.pausedAt = Math.min(this.position(), this.duration);
    this.node?.schedule({ output: audio.now, active: false });
    this.playing = false;
    this._stopClock();
    this.dispatchEvent(new Event('state'));
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  seek(sec) {
    sec = Math.max(0, Math.min(this.duration, sec));
    if (!this.playing) { this.pausedAt = sec; this.dispatchEvent(new Event('state')); return; }
    const t = audio.now + 0.04;
    this.node.schedule({ output: t, input: sec, rate: this.rate });
    this.anchor = { out: t, in: sec };
    this._planWrap();
    if (this.usedClock) this._alignClock(t, sec, true);
  }

  setRate(r) {
    r = Math.max(MIN_RATE, Math.min(MAX_RATE, r));
    if (Math.abs(r - this.rate) < 1e-4) return;
    if (this.playing) {
      const t = audio.now + 0.04, pos = this.position(t);
      this.node.schedule({ output: t, input: pos, rate: r });
      this.anchor = { out: t, in: pos };
      this.rate = r;
      this._planWrap();
      if (this.usedClock) this._alignClock(t, pos);
    } else this.rate = r;
    this.dispatchEvent(new Event('rate'));
  }

  setLoop(on, a = this.loop.a, b = this.loop.b) {
    this.loop = { on: on && b > a + 0.05, a, b };
    this._applyLoop();
    if (this.playing && this.loop.on) {
      const p = this.position();
      if (p < a || p >= b) this.seek(a); else this._planWrap();
    }
    this.dispatchEvent(new Event('loop'));
  }

  /* ---------- the click ---------- */

  _startClock(t0, from) {
    const { transport, click } = this.app;
    click.follow(this.beat, this.countIn ? this.beatOf(from) : null); this.app.refreshBar?.();
    click.enabled = this.click;
    click.forceUntil = this.countIn ? this.beatOf(from) : 0;
    if (!transport.running) { this.startedClock = true; transport.start(0, true); }      // (quiet: or beat 0 would click a moment before the song's first beat)
    this._alignClock(t0, from, true);
  }

  /** "At audio time t, the song is at `sec`." jump: not where it would have been anyway. */
  _alignClock(t, sec, jump = false) {
    const { transport } = this.app, { grid } = this.beat;
    this._settingTempo = true;
    transport.setBpm(this.bpmOf(sec) * this.rate, true);
    this._settingTempo = false;
    if (grid.varied) transport.follow(lineFor(grid, { out: t, sec, rate: this.rate }), jump);
    else transport.align(t, this.beatOf(sec));
  }

  _stopClock() {
    if (!this.usedClock) return;
    this.usedClock = false;
    const { transport, click } = this.app;
    click.enabled = true; click.forceUntil = 0; click.meter = click.meter;      // (forgets the song's bars)
    this.app.refreshBar?.();
    if (this.startedClock) { this.startedClock = false; transport.stop(); }
  }

  // Tempo changed in the bottom bar while the song plays with the click:
  // follow it by changing the song's speed.
  _tempoFromBar() {
    if (this._settingTempo || !this.playing || !this.beat || !this.usedClock || !this.app.transport.running) return;
    this.setRate(this.app.transport.bpm / this.bpmOf(this.position()));
  }

  /* ---------- loops and the end of the song ---------- */

  _applyLoop() {
    if (!this.node) return;
    const { on, a, b } = this.loop;
    this.node.schedule({ output: audio.now, loopStart: on ? a : 0, loopEnd: on ? b : 0 });
  }

  _planWrap() {
    const { on, a, b } = this.loop;
    this.nextWrap = on && this.anchor.in < b ? this.anchor.out + (b - this.anchor.in) / this.rate : Infinity;
  }

  _tick() {
    if (!this.playing) return;
    const now = audio.now;
    // About to repeat the loop: keep the click's bar position right.
    if (now + 0.15 >= this.nextWrap) {
      const { a, b } = this.loop, tw = this.nextWrap;
      if (this.beat && this.usedClock) {
        // The end of the loop and its start are the same moment from here on. (A bar of 7/8 is 3.5
        // beats, so this must work for any length, not just whole beats.)
        const { transport } = this.app, { grid } = this.beat, beats = this.beatOf(b) - this.beatOf(a), whole = Math.round(beats);
        if (grid.varied) transport.follow(lineFor(grid, { out: tw, sec: a, rate: this.rate, lead: b }));
        else transport.relabel(Math.abs(beats - whole) < 0.02 ? whole : beats);
        this.app.click.forceUntil = -Infinity; this.app.click.countIn = null;       // the count-in is over
      }
      this.anchor = { out: tw, in: a };
      this._planWrap();
      this.dispatchEvent(new Event('wrap'));
    }
    // The bottom bar shows the tempo of this moment. (`anchor.in` while the count-in still plays.)
    if (this.beat?.grid.varied && this.usedClock) {
      this._settingTempo = true;
      this.app.transport.show(this.bpmOf(now < this.anchor.out ? this.anchor.in : this.position(now)) * this.rate);
      this._settingTempo = false;
    }
    if (!this.loop.on && this.position(now) >= this.duration) {
      this.pause(); this.pausedAt = 0;
      this.dispatchEvent(new Event('ended'));
      this.dispatchEvent(new Event('state'));
    }
  }

  _teardown() {
    try { this.node?.disconnect(); this.out?.disconnect(); } catch { /* already gone */ }
    this.node = null; this.out = null; this.gains = {};
  }

  dispose() {
    this.pause(); this._teardown();
    clearInterval(this._timer);
    this.app.transport.removeEventListener('tempo', this._onTempo);
    this.app.transport.removeEventListener('state', this._onClock);
  }
}
