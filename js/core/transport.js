/* =====================================================================
   transport.js — the one clock everything plays to
   ---------------------------------------------------------------------
   WHAT IT IS
   A "transport" (the word DAWs like Ableton use) holds the tempo and the
   running/stopped state. Anything that makes sound on a beat — the
   metronome click, a rudiment, later a song or a groove — is a "layer"
   that the transport asks for its notes, a little ahead of time.

   HOW TIME WORKS HERE
   Positions are counted in quarter notes ("beats") from when Play was
   pressed: beat 0, 1, 2.5 ... The transport converts beats to audio-clock
   seconds with timeAt(). Tempo changes re-anchor the conversion at "now",
   so a tempo change never makes the music jump.

   A song whose tempo changes brings its own conversion, a "line" (made by
   lineFor() in tempomap.js). Notes are scheduled a moment ahead, so the clock must
   know about a jump in tempo before it happens, not when it does.

   THE SCHEDULER LOOP (the standard Web Audio technique)
   Every 25 ms a timer wakes up and asks each layer for the notes falling
   in the next 120 ms. Those notes are then scheduled at exact times on
   the audio clock. The timer itself can be late without anyone hearing it.
   ===================================================================== */

import { audio } from './audio.js';

export class Transport extends EventTarget {
  constructor() {
    super();
    this.bpm = 100;          // always in quarter notes per minute internally
    this.running = false;
    this.layers = [];        // objects with schedule(fromBeat, toBeat, transport)
    this.lookahead = 0.12;   // seconds of audio scheduled in advance
    this.timer = null;
    this.anchorTime = 0;     // audio time at which...
    this.anchorBeat = 0;     // ...this beat position happened
    this.scheduledTo = 0;    // beat up to which notes are already scheduled
    this.line = null;        // { timeAt(beat), beatAt(time) } while a song with a changing tempo plays
  }

  add(layer) { this.layers.push(layer); return layer; }

  beatAt(time) { return this.line ? this.line.beatAt(time) : this.anchorBeat + (time - this.anchorTime) * this.bpm / 60; }
  timeAt(beat) { return this.line ? this.line.timeAt(beat) : this.anchorTime + (beat - this.anchorBeat) * 60 / this.bpm; }

  /** Current position in beats (0 when stopped). */
  get beat() { return this.running ? this.beatAt(audio.now) : 0; }

  /** Press Play. `beat`: where to start counting (a count-in starts before 0).
      `quiet`: play nothing yet, because the caller is about to align() the clock with a song. */
  start(beat = 0, quiet = false) {
    if (this.running) return;
    const ctx = audio.ensure();
    ctx.resume();
    this.anchorTime = ctx.currentTime + 0.08; // small gap so beat 0 isn't late
    this.anchorBeat = beat; this.line = null;
    this.scheduledTo = beat;
    this.running = true;
    this.timer = setInterval(() => this.tick(), 25);
    if (!quiet) this.tick();
    this._keepScreenOn(true);
    this.dispatchEvent(new Event('state'));
  }

  stop() {
    if (!this.running) return;
    clearInterval(this.timer);
    this.running = false; this.line = null;
    for (const l of this.layers) l.reset?.();
    this._keepScreenOn(false);
    this.dispatchEvent(new Event('state'));
  }

  toggle() { this.running ? this.stop() : this.start(); }

  /** exact: keep decimals (a song at 141.7 BPM played at 85% speed needs
      the click at exactly 120.445, or it drifts away from the music). */
  setBpm(bpm, exact = false) {
    bpm = Math.min(400, Math.max(20, bpm));
    if (!exact) bpm = Math.round(bpm);
    if (bpm === this.bpm) return;
    if (this.running) {            // re-anchor so the beat position stays continuous
      const now = audio.now;
      this.anchorBeat = this.beatAt(now);
      this.anchorTime = now;
    }
    this.bpm = bpm;
    this.dispatchEvent(new Event('tempo'));
  }

  /** Line the beat grid up with something else that's playing (a song):
      "at audio time `time`, we're at beat `beat`". Notes already
      scheduled stay; new ones follow the new grid. */
  align(time, beat) {
    this.anchorTime = time; this.anchorBeat = beat; this.line = null;
    this.scheduledTo = this.beatAt(audio.now);   // schedule from now on, on the new grid
  }

  /** Follow a song whose tempo changes, along `line`, until stop() or align().
      jump: we're going to another place in the song, so schedule from now on.
      Otherwise the same music goes on (a loop repeats, or the speed changed), and what's
      already scheduled is remembered, so that nothing sounds twice. */
  follow(line, jump = false) {
    const t = jump ? audio.now : this.timeAt(this.scheduledTo);
    this.line = line; this.scheduledTo = line.beatAt(t);
  }
  /** While following a line: the tempo to show in the bottom bar. It doesn't move any beats. */
  show(bpm) {
    const changed = Math.round(bpm) !== Math.round(this.bpm);
    this.bpm = bpm;
    if (changed) this.dispatchEvent(new Event('tempo'));
  }

  /** Renumber the beats without moving them in time (a song loop jumped
      back a whole number of beats: the clicks stay put, only "which beat
      of the bar" changes). */
  relabel(delta) { this.anchorBeat -= delta; this.scheduledTo -= delta; }

  tick() {
    const until = this.beatAt(audio.now + this.lookahead);
    if (until <= this.scheduledTo) return;
    for (const l of this.layers) l.schedule(this.scheduledTo, until, this);
    this.scheduledTo = until;
  }

  /* On a phone the screen turning off mid-exercise would stop the sound.
     The Screen Wake Lock API keeps it on while playing (supported in
     Chrome and in recent Firefox; silently skipped where it isn't). */
  async _keepScreenOn(on) {
    try {
      if (on && navigator.wakeLock) this._lock = await navigator.wakeLock.request('screen');
      else if (this._lock) { await this._lock.release(); this._lock = null; }
    } catch { /* not allowed here: fine */ }
  }
}
