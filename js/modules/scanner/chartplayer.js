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

import { beatInfo } from '../../core/meters.js';
import { lineFor } from '../../core/tempomap.js';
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
    // +/− in the bottom bar while a chart with tempo changes plays: everything gets that much faster or slower.
    this._onTempo = () => { if (this.playing && this.line && !this._showing) this._ride({ rate: app.transport.bpm / this.bpmNow() }); };
    app.transport.addEventListener('tempo', this._onTempo);
    this._timer = setInterval(() => this._tick(), 25);
  }

  setScore(score) {
    this.score = score;
    const old = this.beat; this.beat = beatInfo(score);
    const { bars, grid } = this.beat, { transport } = this.app;
    if (grid !== old?.grid) {
      // The chart's own tempo changed. Places are kept in seconds here, so move them along with their beats.
      if (old) for (const [o, k] of [[this, 'pausedAt'], [this.loop, 'a'], [this.loop, 'b']]) o[k] = grid.secAt(old.grid.beatAt(o[k]));
      // A chart with tempo changes says how fast it goes, so the bottom bar shows that. If you
      // had it slower or faster than written, it stays that much slower or faster.
      if (grid.varied && !this.playing) transport.setBpm(score.bpm * (old?.grid.varied ? transport.bpm / old.bpm : 1), true);
      if (this.playing && grid.varied) this._ride({ rate: this.line ? this.rate : transport.bpm / score.bpm });
      else if (this.playing && this.line) {                       // the last change was taken out: one tempo again
        const beat = transport.beat; this.line = null; transport.setBpm(score.bpm * this.rate, true); transport.align(audio.now, beat);
      }
    }
    // The chart ends after the bar with the last note.
    this.end = bars.start(bars.barAt(Math.max(0, ...score.notes.map(x => x.b))) + 1);
    if (this.playing && old.bars !== bars) { this.app.click.follow(this.beat); this.app.refreshBar?.(); }      // the meter was changed while playing
  }
  /* A chart without tempo changes simply goes at the tempo in the bottom bar. One with changes needs a
     "line" (see lineFor in core/tempomap.js): the chart is at `sec` at audio time `out`. Without those,
     it carries on from where it is now.
     rate: 1 = the tempos as written. */
  _ride({ rate = this.rate, sec, out, lead = null, jump = false }) {
    const { grid } = this.beat, { transport } = this.app;
    if (sec == null) {
      // Still counting in? Then the chart comes in after the rest of the count.
      const beat = transport.beat, from = Math.max(beat, this.startAt);
      sec = grid.secAt(from); out = audio.now + (from - beat) * 60 / (grid.bpmAt(sec) * rate);
    }
    this.rate = rate; this.line = lineFor(grid, { out, sec, rate, lead });
    transport.follow(this.line, jump);
  }
  /** The written tempo of the moment. */
  bpmNow() { return this.beat.grid.bpmAt(this.position()); }
  // Seconds are only a stand-in here: the editor thinks in seconds, the clock in beats.
  beatOf(sec) { return this.beat.grid.beatAt(sec); }
  position() { return this.playing ? this.beat.grid.secAt(Math.max(this.startAt, this.app.transport.beat)) : this.pausedAt; }
  setMuted() {}                                          // no recording to mute

  play() {
    if (this.playing) return;
    const { transport, click, score: layer } = this.app, { bars } = this.beat;
    const at = b => this.beat.grid.beatAt(b);
    let from = at(this.pausedAt);
    if (this.loop.on && (from < at(this.loop.a) - 1e-6 || from >= at(this.loop.b) - 1e-6)) from = at(this.loop.a);
    from = bars.start(bars.barAt(from)); if (from >= this.end) from = 0;      // start on a bar line
    const lead = this.countIn ? bars.len(bars.barAt(from)) : 0;
    if (transport.running) transport.stop();
    audio.ensure();
    click.follow(this.beat, this.countIn ? from : null); this.app.refreshBar?.();
    this._clickWas = click.enabled; click.enabled = this.click; click.forceUntil = from;
    layer.from = from; this.startAt = from;
    // The clock starts a bar early for the count-in. start() plays the first
    // moments straight away, so tell it where it is before it does.
    const { grid } = this.beat;
    if (grid.varied) {
      // The bottom bar shows the tempo the chart starts at.
      const rate = transport.bpm / this.score.bpm, sec = grid.secAt(from);
      transport.start(from - lead, true);
      this._ride({ rate, sec, out: transport.anchorTime + lead * 60 / (grid.bpmAt(sec) * rate), jump: true });
      transport.scheduledTo = from - lead;
    } else transport.start(from - lead);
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
    // Back to the tempo at the start, at the speed it was playing.
    if (this.line) { this.line = null; this.app.transport.setBpm(this.score.bpm * this.rate, true); }
    const { click, score: layer } = this.app;
    click.enabled = this._clickWas ?? true; click.forceUntil = 0; layer.from = -Infinity;
    click.meter = click.meter; this.app.refreshBar?.();             // (forgets the chart's bars)
    this.dispatchEvent(new Event('state'));
  }
  seek(sec) { const was = this.playing; if (was) this.pause(); this.pausedAt = Math.max(0, sec); if (was) this.play(); else this.dispatchEvent(new Event('state')); }
  setLoop(on, a = this.loop.a, b = this.loop.b) { this.loop = { on: on && b > a, a, b }; this.dispatchEvent(new Event('loop')); }
  setClick(on) { this.click = on; if (this.playing) this.app.click.enabled = on; }

  _tick() {
    if (!this.playing) return;
    const { transport } = this.app, grid = this.beat.grid, now = transport.beat, soon = transport.beatAt(audio.now + 0.15);
    if (this.loop.on) {
      const a = grid.beatAt(this.loop.a), b = grid.beatAt(this.loop.b);
      // Just before the end of the loop, renumber the clock's beats: the clicks
      // don't move, and what comes next is the loop's beginning.
      if (soon >= b && now < b + 1) {
        if (this.line) this._ride({ sec: this.loop.a, out: transport.timeAt(b), lead: this.loop.b }); else transport.relabel(b - a);
        this.startAt = this.app.score.from = a; this.app.click.forceUntil = -Infinity; this.app.click.countIn = null;
      }
    } else if (now >= this.end) { this.pause(); this.pausedAt = 0; this.dispatchEvent(new Event('state')); }
    // The bottom bar shows the tempo of this moment.
    if (this.playing && this.line) { this._showing = true; transport.show(this.bpmNow() * this.rate); this._showing = false; }
  }

  dispose() { this.pause(); clearInterval(this._timer); this.app.transport.removeEventListener('state', this._onState); this.app.transport.removeEventListener('tempo', this._onTempo); this.app.score.from = -Infinity; }
}
