/* =====================================================================
   techniques/data.js — suggested techniques
   ---------------------------------------------------------------------
   Each technique has variants; each variant is a kit groove (see
   core/kit.js) with its own speed ladder. Your own techniques are stored
   separately (store.data.custom.techniques) in the same shape, so the
   screen treats both the same way. Your exercises are in that list too,
   marked kind: 'exercise'.

   SOURCES (checked December 2026)
   - Wikipedia, "Blast beat": the four main variants (traditional, bomb,
     hammer, freehand/gravity) and the skank beat.
   - Drumeo, "The 5 Best Metal Drum Beats": bomb blast = hammer-blast hands over
     16th notes on the feet.
   - drumlessons.com (Jared Falk), "One handed roll": the rim as a pivot,
     and its use in the gravity blast.
   - Wikipedia, "Gravity roll": gravity blast as 16ths on the snare with
     one hand, 8ths on the hi-hat with the other.

   Foot techniques:
   - Tim Waterson, "Heel Toe & Swivel Bass Technique" (Live Drum Lesson
     #19, freedrumlessons.com): swivel = heel up, beater resting on the
     head, ball of the foot stays on the board; right heel swings in for
     one stroke and out for the next (left foot mirrors); each swing is a
     stroke; exaggerate it at first; hard to play slowly; at speed it
     becomes more beater control than swivel; keep the leg relaxed, as
     tension can hurt the knees. Heel-toe = heel stroke as the leg drops,
     toe stroke as the heel lifts. Spring tension higher for fast music.
   - Wikipedia, "Heel-toe technique": used for double (and triple)
     strokes on the bass drum or hi-hat.
   - drumlessons.com (Dave Atkinson), "Slide Technique": doubles by
     sliding the foot up the footboard; at speed the two motions merge.
   - MusicRadar, "Drum techniques: foot and leg strokes": heel-up strokes
     and the slide for fast doubles.
   - Roland, "KD-200 Recommended Parameter Settings": Mask Time 10 ms on
     the TD-17 for that kick pad (Mask Time ignores a second kick hit that
     arrives too soon, which can swallow fast doubles).

   LADDERS
   Tempos are quarter-note BPM. Blast beats are usually quoted in 16th
   notes at quarter-note BPM, e.g. "180 BPM sixteenths", which matches.
   ===================================================================== */

const R8 = 'x.x.x.x.x.x.x.x.';        // every 8th note (on the beat and "and")
const OFF = '.x.x.x.x.x.x.x.x';       // the 16ths in between
const ALL = 'xxxxxxxxxxxxxxxx';       // every 16th
const RL = 'RLRLRLRLRLRLRLRL', RRLL = 'RRLLRRLLRRLLRRLL', RR = 'RRRRRRRRRRRRRRRR';
const QUARTERS = 'x...x...x...x...';

const WIKI = { label: 'Wikipedia: Blast beat', url: 'https://en.wikipedia.org/wiki/Blast_beat' };
const DRUMEO = { label: 'Drumeo: The 5 Best Metal Drum Beats', url: 'https://www.drumeo.com/beat/5-iconic-beats-every-metal-drummer-should-know/' };
const ONEHAND = { label: 'drumlessons.com: One handed roll', url: 'https://www.drumlessons.com/drum-lessons/general-drum-lessons/one-handed-roll/' };
const GRAVITY = { label: 'Wikipedia: Gravity roll', url: 'https://en.wikipedia.org/wiki/Gravity_roll' };
const WATERSON = { label: 'Tim Waterson: Heel Toe & Swivel Bass Technique (Live Lesson #19)', url: 'https://freedrumlessons.com/drum-lessons/heel-toe-swivel-technique-tim-waterson.php' };
const HEELTOE = { label: 'Wikipedia: Heel-toe technique', url: 'https://en.wikipedia.org/wiki/Heel-toe_technique' };
const FALK_HT = { label: 'drumlessons.com (Jared Falk): Heel-Toe Technique', url: 'https://www.drumlessons.com/?p=4522' };
const SLIDE = { label: 'drumlessons.com (Dave Atkinson): Slide Technique', url: 'https://www.drumlessons.com/drum-lessons/bass-drum-lessons/slide-technique/' };
const MR_FEET = { label: 'MusicRadar: Drum techniques, foot and leg strokes', url: 'https://www.musicradar.com/tuition/drums/drum-techniques-foot-and-leg-strokes-207586' };
const ROLAND_KD = { label: 'Roland: KD-200 recommended settings (incl. TD-17 Mask Time)', url: 'https://www.roland.com/us/support/by_product/kd-200-ms/support_documents/0aca9204-e08b-4e93-8698-28a75248e8f8/' };

export const TECHNIQUES = [
  {
    id: 'blast-beats', name: 'Blast beats',
    about: 'Very fast, even strokes shared between kick, snare and a cymbal: the engine of death metal, grindcore and black metal. The variants differ in which limbs play together and which alternate.',
    tips: [
      'Start each variant well below your limit and only move up a rung when the last one felt relaxed. Tension is what stops blasts getting faster.',
      'Listen for the kick and snare as one even stream (traditional) or as perfect unisons (hammer). Flams between them are the most common problem.',
      'On the TD-17 the kick pad rebounds differently from an acoustic bass drum head; heel-up with a light ankle motion usually works best for speed.'
    ],
    sources: [WIKI, DRUMEO],
    variants: [
      { id: 'traditional', name: 'Traditional blast', meter: [4, 4], grid: '16', ladder: [120, 220, 10],
        lanes: { cymbal: R8, snare: OFF, kick: R8 }, hands: 'R L R L R L R L R L R L R L R L ',
        about: 'Kick and snare alternate as one single-stroke stream; the cymbal hand plays with every kick. Usually led with the kick.' },
      { id: 'skank', name: 'Skank beat', meter: [4, 4], grid: '16', ladder: [100, 200, 10],
        lanes: { cymbal: ALL, snare: OFF, kick: R8 },
        about: 'Like the traditional blast, but the cymbal plays on every note, kick and snare alike: a sped-up 2/4 "polka" beat, also called the thrash beat.' },
      { id: 'hammer', name: 'Hammer blast', meter: [4, 4], grid: '16', ladder: [100, 200, 10],
        lanes: { cymbal: R8, snare: R8, kick: R8 },
        about: 'Kick, snare and cymbal all hit together on every 8th note. It sounds like half the speed of a traditional blast at the same tempo, but it\'s a wall of unisons.' },
      { id: 'bomb', name: 'Bomb blast', meter: [4, 4], grid: '16', ladder: [100, 200, 10],
        lanes: { cymbal: R8, snare: R8, kick: ALL },
        about: 'Hammer-blast hands (snare and cymbal together on 8ths) over 16th notes on double bass. Also called the "Cannibal" blast.' },
      { id: 'gravity', name: 'Gravity (freehand) blast', meter: [4, 4], grid: '16', ladder: [100, 220, 10],
        lanes: { hihat: R8, snare: ALL, kick: R8 },
        about: 'One hand plays 16ths on the snare using the rim as a pivot (the one-handed or "gravity" roll), while the other plays 8ths on the hi-hat. The feet vary; 8ths are shown.',
        note: 'The gravity roll needs a real rim to pivot on. The TD-17\'s snare pad has one, but pivoting on it may trigger rim sounds; try a cross-stick-free kit setting and expect it to feel different from an acoustic snare.',
        sources: [ONEHAND, GRAVITY] }
    ]
  },
  {
    id: 'double-bass', name: 'Double bass basics',
    about: 'Even strokes between two kick pedals (or a double pedal). The foundation for bomb blasts and most metal kick patterns.',
    tips: [
      'Keep both feet at the same height and volume. Record yourself (later, over MIDI) to hear whether one foot is louder.',
      'Practice leading with each foot; most patterns feel very different started on the weak side.'
    ],
    sources: [{ label: 'Wikipedia: Double bass drum', url: 'https://en.wikipedia.org/wiki/Double_bass_drum' }],
    variants: [
      { id: 'sixteenths', name: 'Straight 16ths', meter: [4, 4], grid: '16', ladder: [80, 200, 10],
        lanes: { ride: 'x...x...x...x...', snare: '....x.......x...', kick: ALL },
        about: 'Continuous 16ths on the feet under a simple backbeat.' },
      { id: 'gallop', name: 'Gallop', meter: [4, 4], grid: '16', ladder: [80, 200, 10],
        lanes: { ride: 'x...x...x...x...', snare: '....x.......x...', kick: 'x.xxx.xxx.xxx.xx' },
        about: 'One 8th followed by two 16ths, over and over: the "horse\'s canter" rhythm of thrash and power metal.' },
      { id: 'triplets', name: '16th-note triplets', meter: [4, 4], grid: '16t', ladder: [60, 160, 10],
        lanes: { ride: 'x.....x.....x.....x.....', snare: '......x...........x.....', kick: 'xxxxxxxxxxxxxxxxxxxxxxxx' },
        about: 'Six even notes per beat on the feet. Harder to keep even than 16ths because the lead foot switches every beat.' }
    ]
  },
  {
    id: 'foot-technique', name: 'Foot techniques',
    about: 'Where your feet sit on the pedals and how they move. Each variant shows the motion on a diagram that follows the playback, with steps for getting into position. Notes are marked R and L for right and left foot.',
    setup: [
      'Sit so your thighs are about level or slope slightly down towards the pedals; too low and the knees do the work, too high and you lose the leg\'s weight.',
      'Line both pedals up the same way: same distance from you and the same angle, so each foot finds the same spot without looking.',
      'Spring tension: Tim Waterson raises it for fast music (quicker beater return) and keeps it medium for everyday playing. Higher tension gives speed but less power.',
      'Stay relaxed from the hip down. Waterson warns that leg tension in fast foot work can lead to knee problems; stop and shake out if your shin or knee aches.',
      'TD-17: one kick pad hears both beaters, and its Mask Time ignores any kick hit that comes too soon after the last. If fast doubles go missing, check the kick\'s Mask Time (Roland suggests 10 ms for its KD-200 pad on the TD-17). The gap between your notes is shown under the diagram.'
    ],
    tips: [
      'Work each foot alone before putting them together; the weaker foot sets the real speed limit.',
      'Exaggerate a new motion at slow tempos, then let it shrink as it gets faster.',
      'Swivel and heel-toe are both hard to play very slowly; if the lowest rungs feel awkward, start at the rung where the motion begins to flow.'
    ],
    sources: [WATERSON, MR_FEET, ROLAND_KD],
    variants: [
      { id: 'heel-up', name: 'Heel-up singles', meter: [4, 4], grid: '16', ladder: [60, 180, 10],
        lanes: { ride: QUARTERS, kick: ALL }, hands: RL,
        foot: { view: 'side', poses: ['press'] },
        about: 'The everyday double bass motion and the base for the others: one stroke per foot movement, alternating feet.',
        steps: [
          'Put the ball of each foot on the upper part of the footboard, heels raised off the heel plate.',
          'Let the weight of the leg drop through the ball of the foot for each stroke; the ankle and thigh move together.',
          'Let the beater come back off the head after each note, the same way on both feet.'
        ],
        sources: [MR_FEET] },
      { id: 'swivel-one', name: 'Swivel: one foot', meter: [4, 4], grid: '16', ladder: [60, 140, 10],
        lanes: { ride: QUARTERS, kick: ALL }, hands: RR,
        foot: { view: 'top', poses: ['in', 'out'] },
        about: 'Single strokes from one foot by swinging the heel side to side. Learn it on each foot alone: play along with your right foot, then your left (the left foot is the mirror image).',
        steps: [
          'Heel up, with the beater resting against the head and the ball of the foot on the board.',
          'Keep the ball of the foot where it is: it\'s the pivot.',
          'Right foot: swing the heel in (towards your other foot) for one stroke, then out for the next. The left foot does the mirror image.',
          'Every swing is a stroke, so in-out-in-out makes a stream of notes.',
          'Make the swing big at first; it gets smaller as it speeds up, and at high speed it becomes more about controlling the beater than swivelling.'
        ],
        sources: [WATERSON] },
      { id: 'swivel-both', name: 'Swivel: both feet', meter: [4, 4], grid: '16', ladder: [90, 200, 10],
        lanes: { ride: QUARTERS, snare: '....x.......x...', kick: ALL }, hands: RL,
        foot: { view: 'top', poses: ['in', 'out'] },
        about: 'Alternating 16ths between the feet, each foot swivelling on its own notes (right in, left in, right out, left out …). Gives single strokes with less leg tension than plain heel-up.',
        steps: [
          'Set both feet up as for the one-foot swivel: heels up, balls of the feet on the boards as pivots.',
          'Each foot swings in on its first note and out on its next; the two feet take turns.',
          'Watch that both feet swing the same amount, so both beaters hit equally hard.'
        ],
        sources: [WATERSON] },
      { id: 'heel-toe', name: 'Heel-toe doubles', meter: [4, 4], grid: '16', ladder: [60, 180, 10],
        lanes: { ride: QUARTERS, kick: ALL }, hands: RRLL,
        foot: { view: 'side', poses: ['heel', 'toe'] },
        about: 'Two strokes from one foot movement, like push-pull with the hands. Here as doubles between the feet: RRLL.',
        steps: [
          'Start heel up with the beater against the head.',
          'Let the leg drop: the heel leads the foot down and plays the first note.',
          'Lift the heel and press with the ball of the foot: the second note, and the beater ends up back against the head, ready to repeat.',
          'Keep the toes on the board through both strokes.'
        ],
        sources: [WATERSON, HEELTOE, FALK_HT] },
      { id: 'slide', name: 'Slide doubles', meter: [4, 4], grid: '16', ladder: [60, 180, 10],
        lanes: { ride: QUARTERS, kick: ALL }, hands: RRLL,
        foot: { view: 'side', poses: ['back', 'fwd'] },
        about: 'The other common way to get doubles from one foot: the foot slides up the footboard between the two notes. Here as RRLL between the feet.',
        steps: [
          'Play the first note with the ball of the foot around the middle of the footboard.',
          'Slide the foot up towards the top of the board and play the second note on the way.',
          'At slow tempos these are two separate moves; as the tempo rises they merge into one sliding motion.'
        ],
        sources: [SLIDE, MR_FEET] }
    ]
  }
];

/** Ladder rungs from [start, target, step]. */
export const rungs = ([a, b, s]) => { const out = []; for (let v = a; v <= b; v += s) out.push(v); return out; };
