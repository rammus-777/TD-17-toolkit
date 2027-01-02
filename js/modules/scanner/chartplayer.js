/* =====================================================================
   chartplayer.js — plays a scanned chart on the shared clock
   ---------------------------------------------------------------------
   A scanned chart has no recording behind it, so the metronome's clock IS
   the music: the tempo in the bottom bar sets the speed, and the click
   plays along if you want it.

   This offers the same controls as the song player (songs/player.js): play,
   pause, loop, position, beatOf. That's what lets the drum-part editor
   (songs/drumedit.js) work for both without knowing the difference.
   ===================================================================== */

import { Grid } from '../../core/tempomap.js';
import { audio } from '../../core/audio.js';
import { store } from '../../core/storage.js';

export class ChartPlayer extends EventTarget {
  constructor(app, score) {
    super();
    this.app = app; this.playing = false; this.pausedAt = 0; this.rate = 1;
    this.loop = { on: false, a: 0, b: 0 };
    this.countIn = true; this.click = false;
    this.setScore(score);
    this._onState = () => { if (this.playing && !app.transport.running) this._stopped(); };      // stopped from the bottom bar
    app.transport.addEventListener('state', this._onState);
    this._timer = setInterval(() => this._tick(), 25);
  }

  setScore(score) {
    this.score = score;
    const [n, d] = score.meter;
    this.beat = { bpm: score.bpm, offset: 0, meter: score.meter, beatsPerBar: n * 4 / d, grid: new Grid({ bpm: score.bpm, offset: 0 }) };
    // The chart ends after the bar with the last note.
    this.end = (Math.floor(Math.max(0, ...score.notes.map(x => x.b)) / this.beat.beatsPerBar + 1e-6) + 1) * this.beat.beatsPerBar;
  }
  // Seconds are only a stand-in here: the editor thinks in seconds, the clock in beats.
  beatOf(sec) { return this.beat.grid.beatAt(sec); }
  position() { return this.playing ? this.beat.grid.secAt(Math.max(this.startAt, this.app.transport.beat)) : this.pausedAt; }
  setMuted() {}                                          // no recording to mute

  play() {
    if (this.playing) return;
    const { transport, click, score: layer } = this.app, per = this.beat.beatsPerBar;
    const at = b => this.beat.grid.beatAt(b);
    let from = at(this.pausedAt);
    if (this.loop.on && (from < at(this.loop.a) - 1e-6 || from >= at(this.loop.b) - 1e-6)) from = at(this.loop.a);
    from = Math.floor(from / per + 1e-6) * per; if (from >= this.end) from = 0;      // start on a bar line
    const lead = this.countIn ? per : 0;
    if (transport.running) transport.stop();
    audio.ensure();
    click.meter = this.beat.meter; this.app.refreshBar?.();
    this._clickWas = click.enabled; click.enabled = this.click; click.forceUntil = from;
    layer.from = from; this.startAt = from;
    // The clock starts a bar early for the count-in. start() plays the first
    // moments straight away, so tell it where it is before it does.
    transport.start(from - lead);
    this.playing = true;
    this.dispatchEvent(new Event('state'));
  }

  pause() {
    if (!this.playing) return;
    this.pausedAt = this.position();
    this.app.transport.stop();                           // → _stopped()
  }
  _stopped() {
    this.playing = false;
    const { click, score: layer } = this.app;
    click.enabled = this._clickWas ?? true; click.forceUntil = 0; layer.from = -Infinity;
    this.dispatchEvent(new Event('state'));
  }
  seek(sec) { const was = this.playing; if (was) this.pause(); this.pausedAt = Math.max(0, sec); if (was) this.play(); else this.dispatchEvent(new Event('state')); }
  setLoop(on, a = this.loop.a, b = this.loop.b) { this.loop = { on: on && b > a, a, b }; this.dispatchEvent(new Event('loop')); }
  setClick(on) { this.click = on; if (this.playing) this.app.click.enabled = on; }

  _tick() {
    if (!this.playing) return;
    const { transport } = this.app, grid = this.beat.grid, now = transport.beat, ahead = 0.15 * transport.bpm / 60;
    if (this.loop.on) {
      const a = grid.beatAt(this.loop.a), b = grid.beatAt(this.loop.b);
      // Just before the end of the loop, renumber the clock's beats: the clicks
      // don't move, and what comes next is the loop's beginning.
      if (now + ahead >= b && now < b + 1) { transport.relabel(b - a); this.startAt = this.app.score.from = a; }
    } else if (now >= this.end) { this.pause(); this.pausedAt = 0; this.dispatchEvent(new Event('state')); }
  }

  dispose() { this.pause(); clearInterval(this._timer); this.app.transport.removeEventListener('state', this._onState); this.app.score.from = -Infinity; }
}
