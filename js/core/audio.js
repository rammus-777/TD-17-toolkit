/* =====================================================================
   audio.js — the Toolkit's sound engine
   ---------------------------------------------------------------------
   WHAT THIS FILE DOES
   Owns the one shared AudioContext (the browser's audio "clock" and
   mixer) and the synthesized drum sounds every module plays.

   WHY ONE SHARED CONTEXT
   Browsers allow only a few AudioContexts, and every sound scheduled on
   the same context shares the same clock. The metronome and the pattern
   player both use this one, so they can never drift apart.

   WHY SYNTHESIZED SOUNDS (FOR NOW)
   Synth drums are built from noise and tones in code, so there are no
   sample files to download and the app works offline. Later the Toolkit
   can send MIDI to the TD-17 so exercises play on your kit's own sounds,
   or load recorded samples; only this file would need to change.

   WHY "SCHEDULE AHEAD" INSTEAD OF "PLAY NOW"
   JavaScript timers can be late by tens of milliseconds, which you can
   hear. Instead, every function here takes an exact time `t` on the audio
   clock and the browser plays it sample-accurately at that moment.
   ===================================================================== */

export const audio = {
  ctx: null,      // the AudioContext, created on first use
  master: null,   // master volume for everything
  kitBus: null,   // volume for the drum sounds ("Kit volume")
  clickBus: null, // volume for the metronome click ("Click volume")
  noise: null,    // half a second of white noise, reused by snare/hi-hat
  tune: 1,        // pitch multiplier for the hit being built (custom kits, kits.js)
  roomSend: 1,    // how much of that hit goes to the rock kit's room
  clickSound: 'beep', // which metronome sound (see CLICKS at the bottom)

  /** Create the context the first time it's needed. Must be called from a
      click or key press: browsers block audio that starts on its own. */
  ensure(ctx) {
    if (this.ctx) return this.ctx;
    // `ctx` can be passed in for testing (an OfflineAudioContext renders
    // sound to memory instead of the speakers, faster than real time).
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = ctx || new AC({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    /* LIMITER: the last stop before the speakers. If many sounds pile up
       (fast rolls, accents on top of the click) it turns the total down
       instead of letting it distort. Settings: only acts above -8 dB,
       reacts in 2 ms, recovers in 0.1 s. */
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -8;
    this.limiter.knee.value = 4;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.1;
    this.master.connect(this.limiter).connect(this.ctx.destination);
    // Two volume knobs feed the master: drums and click. The master itself
    // stays at full; it only exists so the limiter sees everything.
    this.kitBus = this.ctx.createGain();
    this.kitBus.connect(this.master);
    this.clickBus = this.ctx.createGain();
    this.clickBus.connect(this.master);
    // Fill a buffer with random values = white noise.
    const len = Math.floor(this.ctx.sampleRate * 0.5);
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.setVolumes(this._vol ?? 0.8, this._clickVol ?? 0.7);
    return this.ctx;
  },

  /** Volumes are 0..1. Stored so they apply even before the context exists. */
  setVolumes(kit, click) {
    this._vol = kit; this._clickVol = click;
    if (!this.ctx) return;
    this.kitBus.gain.value = kit;
    this.clickBus.gain.value = click;
  },

  get now() { return this.ctx ? this.ctx.currentTime : 0; }
};

/* ---------- small building blocks ---------- */

// A gain "envelope": jump to `peak` at time t, then fade out over `decay`
// seconds. Exponential fades sound natural, but can't reach exactly 0.
// Where drum sounds go: normally the kit bus (Kit volume). playHit() can
// point them at a per-hit gain instead, to choke a cymbal at a set time.
export const outBus = () => audio.voiceDest || audio.kitBus;

function envelope(t, peak, decay, dest) {
  const g = audio.ctx.createGain();
  g.gain.setValueAtTime(Math.max(peak, 0.0002), t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  g.connect(dest || outBus());
  return g;
}

// Filtered noise burst (snare wires, hi-hat).
export function noiseHit(t, type, freq, peak, decay, dest) {
  const src = audio.ctx.createBufferSource();
  src.buffer = audio.noise;
  const f = audio.ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq * audio.tune;
  src.connect(f).connect(envelope(t, peak, decay, dest));
  src.start(t); src.stop(t + decay + 0.05);
}

// Pitched tone that can sweep from f0 to f1 (drum shells, kick, click).
export function tone(t, wave, f0, f1, peak, decay, dest) {
  const o = audio.ctx.createOscillator();
  o.type = wave;
  o.frequency.setValueAtTime(f0 * audio.tune, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1 * audio.tune, t + decay * 0.6);
  o.connect(envelope(t, peak, decay, dest));
  o.start(t); o.stop(t + decay + 0.05);
}

function metal(t, peak, decay, hp) {
  const ctx = audio.ctx;
  const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp * audio.tune;
  const out = envelope(t, peak, decay);
  f.connect(out);
  for (const r of [2, 3, 4.16, 5.43, 6.79, 8.21]) {
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 40 * r * 1.33 * audio.tune;
    const g = ctx.createGain(); g.gain.value = 0.18;
    o.connect(g).connect(f); o.start(t); o.stop(t + decay + 0.05);
  }
}

/* ---------- metal kit helpers ---------- */

// Soft-clipping curve: rounds off the peaks so a sound gets denser and
// louder-feeling without hard digital clipping. Made once, shared.
let _drive;
function drive(dest, amount = 2.5) {
  const ctx = audio.ctx;
  if (!_drive) {
    const n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(x * amount) / Math.tanh(amount); }
    _drive = c;
  }
  const ws = ctx.createWaveShaper(); ws.curve = _drive; ws.oversample = '2x';
  ws.connect(dest);
  return ws;
}

// Several oscillators at fixed pitches through one filter and envelope
// (used for the china's trashy core and the ride's bell).
function partials(t, wave, freqs, filt, peak, decay, dest) {
  const ctx = audio.ctx;
  const out = envelope(t, peak, decay, dest);
  const f = ctx.createBiquadFilter(); f.type = filt.type; f.frequency.value = filt.freq * audio.tune; f.Q.value = filt.q || 0.7;
  f.connect(out);
  for (const hz of freqs) {
    const o = ctx.createOscillator(); o.type = wave; o.frequency.value = hz * audio.tune;
    const g = ctx.createGain(); g.gain.value = 1 / freqs.length;
    o.connect(g).connect(f); o.start(t); o.stop(t + decay + 0.05);
  }
}

// A small "room" for the rock kit: a reverb made from half a second of
// fading noise. Sounds sent here get a short tail, like drums in a room
// rather than straight into the ears. Made once, shared.
let _room;
function room() {
  if (_room && _room.context === audio.ctx) return _room.input;
  const ctx = audio.ctx, len = Math.floor(ctx.sampleRate * 0.6);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.22;
  conv.connect(wet).connect(audio.kitBus);
  _room = { context: ctx, input: conv };
  return conv;
}
// Send a sound both straight out and into the room.
function roomBus() {
  const g = audio.ctx.createGain();
  g.connect(outBus());
  // The room is shared, so this hit's volume has to be applied on the way in.
  const send = audio.ctx.createGain(); send.gain.value = audio.roomSend;
  g.connect(send).connect(room());
  return g;
}

// TR-808 cymbal and hi-hat core: six square waves at the pitches the
// original machine used, filtered high.
function metal808(t, peak, decay) {
  const ctx = audio.ctx;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 10000 * audio.tune; bp.Q.value = 0.8;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000 * audio.tune;
  bp.connect(hp).connect(envelope(t, peak, decay));
  for (const hz of [205.3, 304.4, 369.6, 522.7, 540, 800]) {
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = hz * audio.tune;
    const g = ctx.createGain(); g.gain.value = 0.25;
    o.connect(g).connect(bp); o.start(t); o.stop(t + decay + 0.05);
  }
}

/* ---------- the voices ----------
   Every voice: (t = audio-clock time in seconds, v = velocity 0..1).
   Velocity changes both loudness and length, as on a real drum:
   ghost notes are short and quiet, accents long and loud. */
export const voices = {
  sn(t, v) {                       // snare: wires (noise) + shell (tone)
    noiseHit(t, 'highpass', 1300, v * 0.75, 0.08 + v * 0.12);
    tone(t, 'triangle', 230, 165, v * 0.45, 0.07);
  },
  /* Buzz (multiple-bounce) stroke.
     The first version stacked many separate noise bursts; they overlapped
     and added up past full volume, which is what sounded harsh. Now it's
     ONE continuous sound, the way a pressed stick works:
       - a soft stick attack at the start,
       - then filtered noise (the snare wires) whose volume wobbles 25-35
         times a second (the bounces), fading as the stick settles,
       - lasting until the next stroke, so a buzz roll sounds smooth. */
  snBuzz(t, v, dur) {
    const ctx = audio.ctx;
    const len = Math.max(0.08, Math.min(dur, 0.8));
    // stick attack: quieter and shorter than a normal stroke
    noiseHit(t, 'highpass', 1800, v * 0.35, 0.035);
    tone(t, 'triangle', 210, 170, v * 0.25, 0.05);
    // the wires
    const src = ctx.createBufferSource();
    src.buffer = audio.noise; src.loop = true;
    src.loopStart = Math.random() * 0.3;          // vary the grain each stroke
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500;
    // bounce wobble: a slow sine wave nudging the volume up and down
    const wob = ctx.createGain(); wob.gain.value = 0.65;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 25 + Math.random() * 10;
    const depth = ctx.createGain(); depth.gain.value = 0.3;
    lfo.connect(depth).connect(wob.gain);
    // overall shape: quick rise, settle, fade out just before the next stroke
    const env = ctx.createGain();
    const peak = v * 0.55;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.006);
    env.gain.exponentialRampToValueAtTime(peak * 0.55, t + 0.06);
    env.gain.linearRampToValueAtTime(peak * 0.38, t + len * 0.85);
    env.gain.linearRampToValueAtTime(0.0001, t + len);
    src.connect(hp).connect(lp).connect(wob).connect(env).connect(outBus());
    src.start(t, src.loopStart); src.stop(t + len + 0.02);
    lfo.start(t); lfo.stop(t + len + 0.02);
  },
  /* Backstick: the butt end of the stick on the rim/head. A short,
     woody click with less snare wire than a normal stroke. */
  stick(t, v) {
    tone(t, 'square', 1700, 1250, v * 0.18, 0.025);
    noiseHit(t, 'bandpass', 2500, v * 0.3, 0.03);
  },
  /* Sweep: the stick brushed across the head. A soft swish that
     rises and falls instead of a sharp attack. */
  sweep(t, v) {
    const ctx = audio.ctx, src = ctx.createBufferSource();
    src.buffer = audio.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3000; f.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v * 0.35, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    src.connect(f).connect(g).connect(outBus());
    src.start(t); src.stop(t + 0.2);
  },
  bd(t, v) { tone(t, 'sine', 150, 46, v * 1.3, 0.32); },          // bass drum
  /* Cymbals: six square waves at clashing (inharmonic) pitches, filtered
     high, the classic way drum machines fake metal. Length is what makes
     the difference between a hi-hat, a ride and a crash. */
  hh(t, v) { metal(t, v * 0.5, 0.05, 7000); },
  ride(t, v) { metal(t, v * 0.32, 0.45, 5000); tone(t, 'sine', 2900, 0, v * 0.06, 0.3); },
  crash(t, v) { metal(t, v * 0.42, 1.3, 4000); noiseHit(t, 'highpass', 5000, v * 0.3, 1.0); },
  hf(t, v) { noiseHit(t, 'highpass', 7000, v * 0.55, 0.035); },     // hi-hat foot

  /* ----- METAL KIT -----
     Modelled on how modern metal drums are usually produced: a short,
     clicky kick (beater "click" on top, a tight low thump underneath, so
     fast double bass stays note-for-note clear instead of turning into
     a rumble), a high, cracking snare, and a china for blasting.
     All built from noise and oscillators, like the standard kit. */
  bdMetal(t, v) {
    const bus = drive(outBus(), 2.2);
    noiseHit(t, 'bandpass', 3800, v * 1.4, 0.014, bus);      // beater click
    tone(t, 'square', 1400, 700, v * 0.10, 0.012, bus);      // the "tick" of a trigger
    tone(t, 'sine', 125, 52, v * 1.15, 0.13, bus);           // body: quick pitch drop, short tail
  },
  snMetal(t, v) {
    const bus = drive(outBus(), 1.8);
    tone(t, 'triangle', 340, 240, v * 0.55, 0.07, bus);      // high-tuned shell crack
    tone(t, 'sine', 190, 170, v * 0.30, 0.09, bus);          // a little body
    noiseHit(t, 'bandpass', 4200, v * 0.95, 0.06 + v * 0.1, bus);   // bright wires
    noiseHit(t, 'highpass', 7500, v * 0.35, 0.03, bus);      // stick attack
  },
  china(t, v) {                                              // trashy, short-ish
    const bus = drive(outBus(), 3);
    partials(t, 'square', [431, 557, 682, 873, 1093, 1291], { type: 'bandpass', freq: 3600, q: 0.9 }, v * 0.42, 0.22 + v * 0.25, bus);
    noiseHit(t, 'bandpass', 5200, v * 0.30, 0.18 + v * 0.2, bus);
  },
  rideMetal(t, v) {                                          // bell-forward ride, cuts through fast kicks
    partials(t, 'sine', [742, 1183, 1866, 2577], { type: 'highpass', freq: 600 }, v * 0.40, 0.55);
    metal(t, v * 0.18, 0.35, 6000);
  },
  hhMetal(t, v) {                                            // tight closed hat
    metal(t, v * 0.42, 0.035, 8000);
    noiseHit(t, 'highpass', 9000, v * 0.25, 0.025);
  },

  /* ----- ROCK KIT -----
     Bigger and rounder: a lower kick with a felt-beater thud and a longer
     tail, a fatter snare, washier cymbals, all with a little room sound. */
  bdRock(t, v) {
    const bus = roomBus();
    tone(t, 'sine', 95, 47, v * 1.25, 0.38, bus);
    noiseHit(t, 'lowpass', 900, v * 0.45, 0.03, bus);
  },
  snRock(t, v) {
    const bus = roomBus();
    tone(t, 'triangle', 200, 160, v * 0.50, 0.12, bus);
    tone(t, 'sine', 180, 175, v * 0.30, 0.15, bus);
    noiseHit(t, 'bandpass', 2600, v * 0.85, 0.12 + v * 0.18, bus);
  },
  hhRock(t, v) { metal(t, v * 0.42, 0.06, 6500); noiseHit(t, 'highpass', 8000, v * 0.22, 0.045); },
  rideRock(t, v) { metal(t, v * 0.30, 0.8, 4500); tone(t, 'sine', 3100, 0, v * 0.07, 0.5); },
  crashRock(t, v) { metal(t, v * 0.40, 1.6, 3500); noiseHit(t, 'highpass', 4500, v * 0.32, 1.3, roomBus()); },

  /* ----- 808 KIT -----
     The Roland TR-808 drum machine, rebuilt the way it made its sounds:
     a sine "boom" kick, two tuned tones plus noise for the snare, and the
     six-square-wave metal for hats and cymbal. */
  bd808(t, v) {
    const o = audio.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120 * audio.tune, t);
    o.frequency.exponentialRampToValueAtTime(50 * audio.tune, t + 0.06);    // fast drop, then a long low hum
    const decay = 0.45 + v * 0.35;
    o.connect(envelope(t, v * 1.25, decay)); o.start(t); o.stop(t + decay + 0.05);
  },
  sn808(t, v) {
    tone(t, 'sine', 238, 0, v * 0.45, 0.10);
    tone(t, 'sine', 476, 0, v * 0.25, 0.07);
    noiseHit(t, 'highpass', 1800, v * 0.65, 0.10 + v * 0.12);
  },
  hh808(t, v) { metal808(t, v * 0.75, 0.05); },
  hhOpen808(t, v) { metal808(t, v * 0.75, 0.45); },
  cy808(t, v) { metal808(t, v * 0.9, 0.9); },
  /* ----- MORE KIT PIECES (for transcriptions): toms, open hi-hat,
     ride bell, side stick, splash, china. One shared recipe each, with
     a "style" per kit (see TOM_STYLE below and the KITS table in
     kit.js), so every kit has every piece. ----- */
  hhOpen(t, v) { metal(t, v * 0.45, 0.4, 6500); noiseHit(t, 'highpass', 8000, v * 0.2, 0.35); },
  hhOpenMetal(t, v) { metal(t, v * 0.42, 0.32, 7500); noiseHit(t, 'highpass', 9000, v * 0.22, 0.28); },
  hhOpenRock(t, v) { metal(t, v * 0.42, 0.5, 6000); noiseHit(t, 'highpass', 7500, v * 0.22, 0.45, roomBus()); },
  /* Half-open hi-hat: the cymbals touch loosely and sizzle against each other, so it's
     shorter than an open one and has more hiss than ring. */
  hhHalf(t, v) { metal(t, v * 0.34, 0.2, 6500); noiseHit(t, 'highpass', 7000, v * 0.32, 0.24); },
  hhHalfMetal(t, v) { metal(t, v * 0.32, 0.16, 7500); noiseHit(t, 'highpass', 8000, v * 0.32, 0.19); },
  hhHalfRock(t, v) { metal(t, v * 0.32, 0.24, 6000); noiseHit(t, 'highpass', 6500, v * 0.32, 0.28); },
  hhHalf808(t, v) { metal808(t, v * 0.75, 0.2); },
  rideBell(t, v) { partials(t, 'sine', [990, 1520, 2380], { type: 'highpass', freq: 700 }, v * 0.42, 0.7); },
  rideBellMetal(t, v) { partials(t, 'sine', [1050, 1660, 2510, 3330], { type: 'highpass', freq: 800 }, v * 0.48, 0.6); },
  sideStick(t, v) { tone(t, 'triangle', 1750, 1100, v * 0.8, 0.04); noiseHit(t, 'bandpass', 2600, v * 0.6, 0.03); },
  /* Tom cross-stick: the same click as a side stick, but over a tom's deeper
     shell and without snare wires, so it's lower and rounder. */
  tomCrossStick(t, v) { tone(t, 'triangle', 1150, 800, v * 0.7, 0.045); tone(t, 'sine', 210, 180, v * 0.45, 0.12); noiseHit(t, 'bandpass', 1900, v * 0.5, 0.025); },
  /* Ride played as a crash: the shoulder of the stick on the edge. A wash like a crash, but
     darker, and with a bit of the ride's ping left. */
  rideCrash(t, v) { metal(t, v * 0.36, 1.1, 3200); noiseHit(t, 'highpass', 3800, v * 0.26, 0.9); tone(t, 'sine', 2900, 0, v * 0.04, 0.5); },
  /* Rimshot: stick on the head and the rim at once. The snare plus a loud,
     ringing crack from the rim, which is what sets it apart. */
  rimshot(t, v) {
    voices.sn(t, v);
    tone(t, 'triangle', 480, 420, v * 0.6, 0.09);
    tone(t, 'square', 1650, 1350, v * 0.16, 0.04);
    noiseHit(t, 'bandpass', 3400, v * 0.6, 0.035);
  },
  splash(t, v) { metal(t, v * 0.4, 0.45, 6000); noiseHit(t, 'highpass', 6500, v * 0.28, 0.35); },
  chinaRock(t, v) {
    partials(t, 'square', [380, 503, 655, 821, 1040], { type: 'bandpass', freq: 3000, q: 0.8 }, v * 0.35, 0.3 + v * 0.3, roomBus());
    noiseHit(t, 'bandpass', 4500, v * 0.25, 0.3 + v * 0.2);
  },

  cb(t, v) {                                                         // cowbell
    const f = audio.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 800 * audio.tune; f.Q.value = 2.5;
    f.connect(envelope(t, v * 0.5, 0.22));
    for (const hz of [540, 800]) {
      const o = audio.ctx.createOscillator();
      o.type = 'square'; o.frequency.value = hz * audio.tune;
      o.connect(f); o.start(t); o.stop(t + 0.27);
    }
  },
  /** Metronome click. level: 'bar' (first beat), 'beat', or 'sub'
      (subdivision). The sound is chosen in the metronome bar (CLICKS
      below); every sound keeps the same three levels so beat 1 always
      stands out and subdivisions always sit underneath. */
  click(t, level) {
    const c = CLICKS[audio.clickSound] || CLICKS.beep;
    G = c.gain; c.play(t, level);
  },
  /** Play a specific click sound regardless of the metronome setting
      (the Rhythm Lab gives each layer its own sound). */
  clickAs(name, t, level) {
    const c = CLICKS[name] || CLICKS.beep;
    G = c.gain; c.play(t, level);
  }
};

/* =====================================================================
   CLICK SOUNDS
   Each one is built from the same small pieces as the drums. `lv` maps
   the level to [pitch multiplier, loudness]: beat 1 a little higher
   and louder, subdivisions lower and quieter.
   `gain` evens out loudness: each sound's level was measured and scaled
   so switching sounds doesn't suddenly make the click much louder.
   ===================================================================== */
let G = 1; // per-sound loudness match, set just before each sound plays
const lv = level => level === 'bar' ? [1.25, G] : level === 'beat' ? [1, 0.72 * G] : [0.85, 0.36 * G];
const bus = () => audio.clickBus;

export const CLICKS = {
  beep: { name: 'Electronic beep', gain: 1.1, play(t, level) {      // the original: a pure tone
    const [p, v] = lv(level);
    tone(t, 'sine', 1760 * p, 0, 0.42 * v, 0.03, bus());
  } },
  tick: { name: 'Metronome tick', gain: 1, play(t, level) {       // wind-up metronome: dry tick, bell on beat 1
    const [, v] = lv(level);
    noiseHit(t, 'highpass', 3500, 0.9 * v, 0.012, bus());
    tone(t, 'triangle', 3800, 2600, 0.25 * v, 0.01, bus());
    if (level === 'bar') {                                // the little bell old metronomes ring
      tone(t, 'sine', 2637, 0, 0.16, 0.45, bus());
      tone(t, 'sine', 5274, 0, 0.05, 0.25, bus());
    }
  } },
  woodblock: { name: 'Wood block', gain: 0.55, play(t, level) {      // hollow "tok": two resonances + a knock
    const [p, v] = lv(level);
    tone(t, 'sine', 900 * p, 820 * p, 0.55 * v, 0.07, bus());
    tone(t, 'sine', 2350 * p, 0, 0.18 * v, 0.03, bus());
    noiseHit(t, 'bandpass', 2000 * p, 0.25 * v, 0.012, bus());
  } },
  clave: { name: 'Clave', gain: 0.75, play(t, level) {               // bright, very short and pitched
    const [p, v] = lv(level);
    tone(t, 'sine', 2500 * p, 0, 0.5 * v, 0.045, bus());
    tone(t, 'sine', 5000 * p, 0, 0.08 * v, 0.02, bus());
  } },
  cowbell: { name: 'Cowbell', gain: 0.32, play(t, level) {           // two clashing square waves through a filter
    const [p, v] = lv(level);
    const f = audio.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 850 * p; f.Q.value = 2.5;
    f.connect(envelope(t, 0.75 * v, level === 'sub' ? 0.08 : 0.18, bus()));
    for (const hz of [562 * p, 845 * p]) {
      const o = audio.ctx.createOscillator();
      o.type = 'square'; o.frequency.value = hz;
      o.connect(f); o.start(t); o.stop(t + 0.22);
    }
  } },
  hihat: { name: 'Hi-hat', gain: 0.65, play(t, level) {              // closed hat; open-ish on beat 1
    const [, v] = lv(level);
    noiseHit(t, 'highpass', 7500, 0.8 * v, level === 'bar' ? 0.12 : 0.045, bus());
    noiseHit(t, 'bandpass', 10000, 0.3 * v, 0.03, bus());
  } },
  rim: { name: 'Side stick', gain: 1.25, play(t, level) {            // stick laid across the rim: woody crack
    const [p, v] = lv(level);
    tone(t, 'triangle', 1900 * p, 1500 * p, 0.35 * v, 0.03, bus());
    noiseHit(t, 'bandpass', 3200 * p, 0.55 * v, 0.025, bus());
  } }
};

/* ---------- toms for every kit ----------
   A tom is a pitched drum: a sine that drops a little in pitch as the
   head settles, plus a short noise "attack". Each kit tunes and shapes
   them its own way; the voices are made here as tomMetalHigh,
   tom808Floor and so on (KITS in kit.js picks them). */
const TOM_PITCH = { High: 210, Mid: 160, Floor: 105 };
const TOM_STYLE = {
  Basic: { tune: 1,    drop: 0.75, decay: 0.32, attack: 0.35 },
  Metal: { tune: 1.12, drop: 0.7,  decay: 0.26, attack: 0.55, drive: 1.8 },   // tight, clicky, cuts through
  Rock:  { tune: 0.9,  drop: 0.8,  decay: 0.5,  attack: 0.3,  room: true },   // big and boomy
  808:   { tune: 0.8,  drop: 0.85, decay: 0.7,  attack: 0 }                   // the machine's pure sine toms
};
for (const [style, st] of Object.entries(TOM_STYLE)) {
  for (const [size, hz] of Object.entries(TOM_PITCH)) {
    voices[`tom${style}${size}`] = (t, v) => {
      const dest = st.drive ? drive(outBus(), st.drive) : st.room ? roomBus() : undefined;
      const f = hz * st.tune, decay = st.decay * (size === 'Floor' ? 1.3 : 1);
      tone(t, 'sine', f, f * st.drop, v * 0.95, decay, dest);
      if (st.attack) noiseHit(t, 'bandpass', f * 6, v * st.attack, 0.03, dest);
    };
  }
}

/**
 * Play one drum hit by voice name. `len` (seconds, optional) chokes it:
 * the sound is faded out quickly at t + len, like grabbing a cymbal.
 */
export function playHit(name, t, v, len) {
  const fn = voices[name] || voices.sn;
  if (!len) { fn(t, v); return; }
  const g = audio.ctx.createGain();
  g.connect(audio.kitBus);
  g.gain.setValueAtTime(1, t + len);
  g.gain.linearRampToValueAtTime(0, t + len + 0.04);
  audio.voiceDest = g;
  try { fn(t, v); } finally { audio.voiceDest = null; }
}
