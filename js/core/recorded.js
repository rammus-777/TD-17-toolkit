/* =====================================================================
   recorded.js — drums played from recordings, at several strengths
   ---------------------------------------------------------------------
   WHAT THIS FILE DOES
   Plays the Acoustic kit, and a few percussion sounds (tumba, muted
   congas, cuica). Each drum is one sound file with many hits in a row, plus
   a line in hits.json for each hit: how hard it was played, where it
   starts, how long it lasts, and a loudness correction.

   WHY SEVERAL STRENGTHS
   A soft hit isn't just a quieter hard hit: a ghost note is mostly
   snare wires, an accent is mostly shell and crack. So a note picks the
   recording closest to how hard it's played. Its LOUDNESS then follows the
   same rule as in every other kit (twice as hard = twice as loud), so changing
   kits doesn't change the balance between accents and ghost notes.

   WHY "TAKES"
   Playing the same recording 16 times in a row sounds like a machine gun.
   Every strength has two or more recordings, and they're played in turn.

   WHERE THE RECORDINGS COME FROM
   Virtuosity Drums by Versilian Studios and Karoryfer Lecolds, released
   under CC0 (free for anyone to reuse): a jazz kit played with sticks by
   Austin McMahon. https://github.com/sfzinstruments/virtuosity_drums
   tools/build_acoustic.py picks, mixes and trims the hits.

   WHEN THEY'RE DOWNLOADED
   The kit is about 4 MB, so it's only fetched once you choose it. Until it
   has arrived (or if it can't), the Rock kit's sounds fill in.
   ===================================================================== */

import { audio, voices, outBus } from './audio.js';

/** One folder of recordings (the kit is one, the percussion another). */
export class RecordedSet {
  constructor(folder) {
    this.folder = folder;
    this.state = 'none';              // 'none' | 'loading' | 'ready' | 'failed'
    this.table = null;                // hits.json
    this.buffers = {};                // drum → decoded sound file
    this.turn = {};                   // drum + strength → which take comes next
    this.job = null;
  }

  /** Fetch and decode everything, once. Safe to call as often as you like. Never throws: look at `state`. */
  load() {
    return this.job ||= this.fetchAll().then(
      () => this.set('ready'),
      err => { this.job = null; console.warn(`Recordings in ${this.folder} not loaded:`, err); this.set('failed'); });   // the next call tries again
  }

  async fetchAll() {
    this.set('loading');
    const get = async name => {
      const res = await fetch(new URL(`../../sounds/${this.folder}/${name}`, import.meta.url));
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return res;
    };
    const table = await (await get('hits.json')).json();
    // An offline context can decode audio without waiting for a tap on the page.
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext, dec = new AC(1, 1, 48000);
    await Promise.all(Object.keys(table).map(async k => { this.buffers[k] = await dec.decodeAudioData(await (await get(`${k}.ogg`)).arrayBuffer()); }));
    this.table = table;
  }

  set(state) { this.state = state; window.dispatchEvent(new CustomEvent('recorded', { detail: this })); }

  /** The recording for a hit this hard: the closest strength, and the next take of it. */
  pick(drum, v) {
    const { hits } = this.table[drum];
    let at = hits[0][0];
    for (const h of hits) if (Math.abs(h[0] - v) < Math.abs(at - v)) at = h[0];
    const takes = hits.filter(h => h[0] === at), key = drum + at;
    this.turn[key] = ((this.turn[key] ?? -1) + 1) % takes.length;
    return takes[this.turn[key]];
  }

  /**
   * Play one hit. db: louder (+) or softer (-) in decibels, to balance this drum with the others. rate: 1 = as recorded, lower = deeper
   * and longer. Returns false if the recordings aren't here (yet).
   */
  play(drum, t, v, { db = 0, rate = 1, dest } = {}) {
    if (!this.table) { if (this.state !== 'failed') this.load(); return false; }
    const ctx = audio.ctx, [, start, len, even] = this.pick(drum, v);
    const src = ctx.createBufferSource(); src.buffer = this.buffers[drum];
    src.playbackRate.value = rate * audio.tune;            // custom kits can tune a sound up or down
    const g = ctx.createGain(); g.gain.value = v * 10 ** (db / 20) * even;
    src.connect(g).connect(dest || outBus());
    src.start(t, start, len);                               // only this hit's part of the file
    return true;
  }
}

/* =====================================================================
   THE ACOUSTIC KIT
   ===================================================================== */

export const acoustic = new RecordedSet('acoustic');

/* One line per sound: which recordings, how loud, how it's tuned, and which
   Rock voice stands in until the recordings are here.
   `db` was set by measuring, not by ear. It lies between two balances: how loud each
   drum really was in the room ("natural" in hits.json), and how the other kits
   are mixed. In the room the ride was 20 dB under the snare, which would drown in a
   practice app; here it's about 12 under. */
const PIECES = {
  kick:          { db: 11.5, until: 'bdRock' },
  snare:         { db: 9.5, until: 'snRock' },
  rimshot:       { db: 10, until: 'rimshot' },
  sideStick:     { db: 1, until: 'sideStick' },
  tomHigh:       { db: 9.5, until: 'tomRockHigh' },
  // The library has two toms. Played slower, the high one becomes the middle one: 4
  // semitones down puts it halfway between the high tom (181 Hz) and the floor tom (114 Hz).
  tomMid:        { db: 9.5, until: 'tomRockMid', from: 'tomHigh', rate: 0.794 },
  tomFloor:      { db: 8.5, until: 'tomRockFloor' },
  tomCrossStick: { db: 0, until: 'tomCrossStick' },
  hihat:         { db: -3, until: 'hhRock', hat: 'shut' },
  hihatHalf:     { db: 0, until: 'hhHalfRock', hat: 'rings' },
  hihatOpen:     { db: 2, until: 'hhOpenRock', hat: 'rings' },
  hhfoot:        { db: -4, until: 'hf', hat: 'shut' },
  crash:         { db: 3.5, until: 'crashRock' },
  ride:          { db: -3, until: 'rideRock' },
  rideBell:      { db: 1, until: 'rideBell' },
  rideCrash:     { db: 3, until: 'rideCrash' }
};

/* The two hi-hat cymbals are one instrument: whatever they do next ends what they were
   doing. A recorded open hi-hat rings for seconds and would blur into the groove. */
let ringing = null;                   // { gain, t } of the hi-hat still sounding
function hatGain(t, kind) {
  if (ringing && ringing.t < t - 0.005) {
    ringing.gain.gain.setValueAtTime(1, t); ringing.gain.gain.linearRampToValueAtTime(0, t + 0.04);
    ringing = null;
  }
  const g = audio.ctx.createGain(); g.connect(outBus());
  if (kind === 'rings') ringing = { gain: g, t };
  return g;
}

// The voices are called "acoustic:<drum>"; the KITS table in kit.js points to them.
for (const [lane, p] of Object.entries(PIECES)) {
  voices['acoustic:' + lane] = (t, v) => {
    v = Math.min(1, v);
    const dest = p.hat && acoustic.table ? hatGain(t, p.hat) : undefined;
    if (!acoustic.play(p.from || lane, t, v, { db: p.db, rate: p.rate, dest })) voices[p.until](t, v);
  };
}
