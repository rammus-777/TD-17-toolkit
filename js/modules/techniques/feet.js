/* =====================================================================
   techniques/feet.js — the foot-position diagram
   ---------------------------------------------------------------------
   Foot techniques are hard to explain with notation alone, so variants
   can carry a `foot` description and this file animates it:

     foot: { view: 'top' | 'side', poses: ['in', 'out'] }

   - 'top'  looks down on both pedals. Used for the swivel, where the heel
            swings side to side around the ball of the foot.
   - 'side' shows each pedal from the side (left foot and right foot next
            to each other). Used for heel-up, heel-toe and slide.

   HOW THE ANIMATION WORKS (why it's smooth)
   Each pose is a handful of numbers (angles and positions), not a
   picture. For each foot we build a timeline of "keyframes": the pose
   at each of that foot's notes, plus in-between frames where the foot
   lifts or the beater rebounds. Every screen frame we look up where we
   are in the pattern and blend between the two nearest keyframes, so the
   foot moves continuously and arrives at each pose exactly on its note.
   The SVG is built once; only a few attributes change per frame, so
   nothing else on the page moves.

   `poses` cycles PER FOOT: with ['in', 'out'] and RLRL sticking, the
   right foot goes in, out, in … and so does the left.
   ===================================================================== */

export const POSE_TEXT = {
  center: ['Ready', 'Ball of the foot on the board, heel raised and centred'],
  in: ['Heel in', 'Heel swings in (towards the other foot): one stroke'],
  out: ['Heel out', 'Heel swings back out: the next stroke'],
  lift: ['Lift', 'Foot and leg lift together, heel up'],
  press: ['Stroke', 'The leg\'s weight drops through the ball of the foot'],
  heel: ['Heel stroke', 'The leg drops and the heel leads; toes stay on the board'],
  toe: ['Toe stroke', 'The heel lifts and the ball of the foot presses'],
  back: ['First stroke', 'Ball of the foot around the middle of the board'],
  fwd: ['Slide up', 'Slide up the board towards the top: second stroke']
};

/** Smallest gap between kick notes, in beats (for the TD-17 Mask Time note). */
export function kickGap(parsed) {
  const b = [...new Set(parsed.strokes.filter(s => s.lane === 'kick').map(s => s.beat))].sort((x, y) => x - y);
  if (b.length < 2) return null;
  let g = parsed.length - b[b.length - 1] + b[0];        // wrap-around gap
  for (let i = 1; i < b.length; i++) g = Math.min(g, b[i] - b[i - 1]);
  return g;
}

/* ---------------- geometry ---------------- */
const rad = d => d * Math.PI / 180;
const rot = ([x, y], d) => [x * Math.cos(rad(d)) - y * Math.sin(rad(d)), x * Math.sin(rad(d)) + y * Math.cos(rad(d))];
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);                  // smoothstep: gentle start and stop

// TOP VIEW: one number per foot, the heel angle (degrees, right foot; the
// left foot is mirrored when drawn).
const TOP = { center: 0, in: 16, out: -16 };
const topPose = pose => ({ ang: TOP[pose] ?? 0 });

// SIDE VIEW: footboard angle `a`, where the ball of the foot sits along
// the board `d`, how far the heel is raised `tilt` (degrees relative to
// the board), how far the foot hovers above the board `lift`, and the
// beater position. Blending these numbers (rather than screen positions)
// keeps the foot on or above the board in every in-between frame.
const HINGE = [28, 146], BOARD = 168, BALL = 70, ANKLE = [20, -34];
const BEATER_UP = [186, 46], BEATER_HIT = [214, 64];
const SIDE = {
  lift:  { a: 20, d: 124, tilt: 26, lift: 16 },
  press: { a: 8,  d: 124, tilt: 26, lift: 0 },
  heel:  { a: 8,  d: 102, tilt: -4, lift: 0 },
  toe:   { a: 8,  d: 120, tilt: 30, lift: 0 },
  back:  { a: 8,  d: 82,  tilt: 24, lift: 0 },
  fwd:   { a: 8,  d: 132, tilt: 24, lift: 0 }
};
function sidePose(pose) {
  const p = SIDE[pose] || SIDE.lift;
  const [bx, by] = pose === 'lift' ? BEATER_UP : BEATER_HIT;
  return { ...p, bx, by };
}
// Where the shoe goes on screen for a set of side-view numbers.
function shoeAt(p) {
  const P = [HINGE[0] + p.d * Math.cos(rad(p.a)), HINGE[1] - p.d * Math.sin(rad(p.a))];
  const r = -p.a + p.tilt, off = rot([BALL, 0], r);
  return { ox: P[0] - off[0], oy: P[1] - off[1] - p.lift, r };
}
const mix = (p, q, t) => Object.fromEntries(Object.keys(p).map(k => [k, lerp(p[k], q[k], t)]));

/* ---------------- the drawing (built once) ---------------- */
const SHOE_TOP = 'M-15,-4 C-17,-27 -9,-42 0,-42 C9,-42 17,-27 15,-4 L11,48 C10,59 -10,59 -11,48 Z';
const SHOE_SIDE = 'M0,0 L98,0 C108,0 107,-10 97,-13 L52,-21 L32,-38 L8,-38 C-1,-29 -2,-10 0,0 Z';
const TOP_X = { L: 70, R: 170 }, SIDE_X = { L: 0, R: 240 };

function heelArc(cx, cy, r, spread) {
  const p = d => [cx + r * Math.cos(rad(90 + d)), cy + r * Math.sin(rad(90 + d))].map(v => v.toFixed(1)).join(',');
  return `M${p(-spread)} A${r},${r} 0 0 1 ${p(spread)}`;
}

function topSVG() {
  const pedal = side => {
    const cx = TOP_X[side];
    return `<g class="pedal" data-side="${side}">
      <rect x="${cx - 24}" y="14" width="48" height="128" rx="9" class="board"/>
      <rect x="${cx - 24}" y="142" width="48" height="20" rx="4" class="plate"/>
      <path d="${heelArc(cx, 52, 50, 22)}" class="arc"/>
      <g class="foot"><path d="${SHOE_TOP}" class="shoe"/><circle r="4" class="pivot"/></g>
      <text x="${cx}" y="184" class="lab">${side === 'R' ? 'Right' : 'Left'} foot</text></g>`;
  };
  return `<svg viewBox="0 0 240 192" class="footsvg" role="img" aria-label="Both pedals seen from above">
    <text x="120" y="10" class="lab small">bass drum ↑</text>${pedal('L')}${pedal('R')}</svg>`;
}

function sideSVG() {
  const pedal = side => `<g class="pedal" data-side="${side}" transform="translate(${SIDE_X[side]} 0)">
      <line x1="226" y1="16" x2="226" y2="160" class="head"/>
      <line x1="200" y1="150" class="rod"/><circle r="9" class="beater"/>
      <line x1="${HINGE[0]}" y1="${HINGE[1]}" class="sideboard"/>
      <circle cx="${HINGE[0]}" cy="${HINGE[1]}" r="5" class="pivot"/>
      <line class="shin"/><g class="foot"><path d="${SHOE_SIDE}" class="shoe"/></g>
      <text x="120" y="186" class="lab">${side === 'R' ? 'Right' : 'Left'} foot</text></g>`;
  return `<svg viewBox="0 0 480 196" class="footsvg wide" role="img" aria-label="Left and right pedals seen from the side">
    <text x="474" y="12" class="lab small end">drum head</text>${pedal('L')}${pedal('R')}</svg>`;
}

/* ---------------- the animated diagram ---------------- */
export class FootDiagram {
  /** box: element to draw in; foot: the variant's foot settings; parsed: parseKit result. */
  constructor(box, foot, parsed) {
    this.foot = foot; this.L = parsed.length;
    this.side = foot.view === 'side';
    box.innerHTML = this.side ? sideSVG() : topSVG();
    this.el = {};
    for (const s of ['L', 'R']) {
      const g = box.querySelector(`.pedal[data-side="${s}"]`);
      this.el[s] = { g, foot: g.querySelector('.foot'), board: g.querySelector('.sideboard'),
        shin: g.querySelector('.shin'), rod: g.querySelector('.rod'), beater: g.querySelector('.beater') };
    }
    this.hits = this.#hits(parsed);
    this.tracks = { L: this.#track('L', parsed), R: this.#track('R', parsed) };
    this.active = null;
  }

  // Every kick note: when, which foot, which pose.
  #hits(parsed) {
    const count = { R: 0, L: 0 }, out = [];
    for (const n of parsed.notes) {
      if (!parsed.strokes.some(s => s.note === n.i && s.lane === 'kick')) continue;
      const side = n.hand === 'L' ? 'L' : 'R';
      out.push({ beat: n.beat, side, pose: this.foot.poses[count[side]++ % this.foot.poses.length] });
    }
    return out;
  }

  // One foot's keyframes. Side view adds an in-between frame after each
  // note: a lift if the foot has time to come up, otherwise a small
  // rebound (board and beater spring back a little between doubles).
  #track(side, parsed) {
    const make = this.side ? sidePose : topPose;
    const rest = this.side ? 'lift' : 'center';
    const mine = this.hits.filter(h => h.side === side);
    if (!mine.length) return [{ beat: 0, p: make(rest) }];
    const step = parsed.notes[1] ? parsed.notes[1].beat - parsed.notes[0].beat : 0.25;
    const keys = [];
    mine.forEach((h, i) => {
      const next = mine[(i + 1) % mine.length];
      const gap = (next.beat - h.beat + this.L) % this.L || this.L;
      const p = make(h.pose);
      keys.push({ beat: h.beat, p, hit: true });
      if (!this.side) return;
      if (gap > step * 1.5) keys.push({ beat: (h.beat + Math.min(gap / 2, step * 1.5)) % this.L, p: make(rest) });
      else {
        const q = make(next.pose), m = mix(p, q, 0.5);
        keys.push({ beat: (h.beat + gap / 2) % this.L, p: { ...m, a: 14, bx: BEATER_UP[0] + 12, by: BEATER_UP[1] + 6 } });
      }
    });
    return keys.sort((x, y) => x.beat - y.beat);
  }

  // Blend the two keyframes around beat b (the pattern loops).
  #sample(keys, b) {
    if (keys.length === 1) return keys[0].p;
    let i = keys.findIndex(k => k.beat > b) - 1;
    if (i === -2) i = keys.length - 1;                         // past the last keyframe
    const k0 = keys[(i + keys.length) % keys.length], k1 = keys[(i + 1) % keys.length];
    let b0 = k0.beat, b1 = k1.beat;
    if (i < 0) b0 -= this.L;                                    // before the first: came from the end of the last loop
    if (b1 <= b0) b1 += this.L;
    const bb = b < b0 ? b + this.L : b;
    return mix(k0.p, k1.p, ease(Math.min(1, Math.max(0, (bb - b0) / (b1 - b0)))));
  }

  /** Draw the moment at beat b (0 … pattern length). Returns the latest hit, for the pose list. */
  draw(b) {
    b = ((b % this.L) + this.L) % this.L;
    for (const s of ['L', 'R']) this.#apply(s, this.#sample(this.tracks[s], b));
    let last = null;
    for (const h of this.hits) if (h.beat <= b + 1e-6) last = h;
    last = last || this.hits[this.hits.length - 1] || null;
    if (last?.side !== this.active?.side) {
      for (const s of ['L', 'R']) this.el[s].g.classList.toggle('on', last?.side === s);
    }
    this.active = last;
    return last;
  }

  #apply(s, p) {
    const e = this.el[s];
    if (!this.side) {
      const ang = (s === 'R' ? 1 : -1) * p.ang;
      e.foot.setAttribute('transform', `translate(${TOP_X[s]} 52) rotate(${ang.toFixed(2)})`);
      return;
    }
    const ex = HINGE[0] + BOARD * Math.cos(rad(p.a)), ey = HINGE[1] - BOARD * Math.sin(rad(p.a));
    e.board.setAttribute('x2', ex.toFixed(1)); e.board.setAttribute('y2', ey.toFixed(1));
    const { ox, oy, r } = shoeAt(p);
    e.foot.setAttribute('transform', `translate(${ox.toFixed(1)} ${oy.toFixed(1)}) rotate(${r.toFixed(2)})`);
    const k = rot(ANKLE, r), A = [ox + k[0], oy + k[1]];
    e.shin.setAttribute('x1', A[0].toFixed(1)); e.shin.setAttribute('y1', A[1].toFixed(1));
    e.shin.setAttribute('x2', (A[0] - 30).toFixed(1)); e.shin.setAttribute('y2', '8');
    e.rod.setAttribute('x2', p.bx.toFixed(1)); e.rod.setAttribute('y2', p.by.toFixed(1));
    e.beater.setAttribute('cx', p.bx.toFixed(1)); e.beater.setAttribute('cy', p.by.toFixed(1));
    e.beater.classList.toggle('hit', p.bx > BEATER_HIT[0] - 3);
  }
}
