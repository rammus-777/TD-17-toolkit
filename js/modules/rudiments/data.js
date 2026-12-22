/* =====================================================================
   rudiments/data.js — the 40 PAS International Drum Rudiments
   ---------------------------------------------------------------------
   SOURCES
   - Names, order and stroke patterns: the Percussive Arts Society's
     40 International Drum Rudiments (checked against Wikipedia's
     "Drum rudiment" article, Dec 2026).
   - Roll rhythms follow the Drum Roll Chart in your W5PR-Drums book
     (written → primary strokes → played), so the Toolkit matches the
     book you practice from. Example: the 7-stroke roll is three diddled
     16ths and a single 16th (RR LL RR L).

   WHAT'S A CHOICE, NOT A RULE
   PAS defines the stroke pattern (hands, diddles, grace notes, accents).
   The rhythm each is written in varies between books. Where the choice
   matters, the `about` text says so.

   FORMAT (see core/notation.js for the pattern language)
     n       PAS number
     cat     category
     meter   time signature of ONE bar
     bpm     suggested starting tempo, in quarter notes
     pat     the pattern, right-hand lead
     mirror  true = add a second bar with the hands swapped (left lead)
     about   what it is and what to listen for
   ===================================================================== */

export const CATEGORIES = [
  'Single stroke rolls', 'Multiple bounce rolls', 'Double stroke rolls',
  'Paradiddles', 'Flams', 'Drags'
];

// Repeat a group of tokens n times.
const x = (n, s) => Array(n).fill(s).join(' ');

export const RUDIMENTS = [
  // ---- I. Roll rudiments: A. Single stroke ----
  { n: 1, id: 'single-stroke-roll', name: 'Single stroke roll', cat: 'Single stroke rolls', meter: [2, 4], bpm: 80,
    pat: x(4, 'R/16 L/16'),
    about: 'Alternating single strokes, evenly spaced. Aim for both hands to sound identical: same height, same volume.' },
  { n: 2, id: 'single-stroke-four', name: 'Single stroke four', cat: 'Single stroke rolls', meter: [2, 4], bpm: 60,
    pat: 'R/16t L/16t R/16t L>/8 R/16t L/16t R/16t L>/8',
    about: 'Four alternating strokes: a triplet leading into an accented eighth note.' },
  { n: 3, id: 'single-stroke-seven', name: 'Single stroke seven', cat: 'Single stroke rolls', meter: [2, 4], bpm: 60, mirror: true,
    pat: 'R/16t L/16t R/16t L/16t R/16t L/16t R>/4',
    about: 'Six even notes (a sextuplet) leading into an accent. The accent alternates hands each time.' },

  // ---- I. B. Multiple bounce ----
  { n: 4, id: 'multiple-bounce-roll', name: 'Multiple bounce roll', cat: 'Multiple bounce rolls', meter: [2, 4], bpm: 70,
    pat: x(2, 'Rz/8 Lz/8'),
    about: 'Also called the buzz or closed roll. Each stroke presses into the head for several bounces, with no set number. The goal is a smooth, continuous sound.' },
  { n: 5, id: 'triple-stroke-roll', name: 'Triple stroke roll', cat: 'Multiple bounce rolls', meter: [2, 4], bpm: 60,
    pat: x(2, 'R/16t R/16t R/16t L/16t L/16t L/16t'),
    about: 'Three strokes per hand (RRR LLL), played as a bounce or with the fingers. Keep the third stroke as loud as the first.' },

  // ---- I. C. Double stroke open ----
  { n: 6, id: 'double-stroke-open-roll', name: 'Double stroke open roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60,
    pat: x(4, 'R~/16 L~/16'),
    about: 'Two strokes per hand (RR LL), each one clear and separate. The slash through the stem means "play twice".' },
  { n: 7, id: 'five-stroke-roll', name: 'Five stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 70,
    pat: 'R~/16 L~/16 R>/8 L~/16 R~/16 L>/8',
    about: 'Two diddles and an accent: RR LL R. Matches your roll chart: written as an eighth-note roll, primary strokes R L R.' },
  { n: 8, id: 'six-stroke-roll', name: 'Six stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60,
    pat: x(2, 'R>/16 L~/16 R~/16 L>/16'),
    about: 'An accented single, two diddles, then an accent: R LL RR L. A favourite for fills because it starts and ends on an accent.' },
  { n: 9, id: 'seven-stroke-roll', name: 'Seven stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60,
    pat: 'R~/16 L~/16 R~/16 L>/16 L~/16 R~/16 L~/16 R>/16',
    about: 'Three diddles, then an accent: RR LL RR L. Your roll chart lists it as non-alternating, so both lead hands are shown.' },
  { n: 10, id: 'nine-stroke-roll', name: 'Nine stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60, mirror: true,
    pat: 'R~/16 L~/16 R~/16 L~/16 R>/4',
    about: 'Four diddles, then an accent: RR LL RR LL R. Written as a quarter-note roll in your chart.' },
  { n: 11, id: 'ten-stroke-roll', name: 'Ten stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60,
    pat: 'R~/16 L~/16 R~/16 L~/16 R>/8 L>/8',
    about: 'Four diddles, then two accents: RR LL RR LL R L.' },
  { n: 12, id: 'eleven-stroke-roll', name: 'Eleven stroke roll', cat: 'Double stroke rolls', meter: [3, 8], bpm: 60,
    pat: 'R~/16 L~/16 R~/16 L~/16 R~/16 L>/16',
    about: 'Five diddles, then an accent: RR LL RR LL RR L. Rhythm follows your roll chart (six primary strokes in sixteenths).' },
  { n: 13, id: 'thirteen-stroke-roll', name: 'Thirteen stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60, mirror: true,
    pat: 'R~/16 L~/16 R~/16 L~/16 R~/16 L~/16 R>/8',
    about: 'Six diddles, then an accent. Written as a dotted-quarter roll in your chart.' },
  { n: 14, id: 'fifteen-stroke-roll', name: 'Fifteen stroke roll', cat: 'Double stroke rolls', meter: [2, 4], bpm: 60,
    pat: 'R~/16 L~/16 R~/16 L~/16 R~/16 L~/16 R~/16 L>/16',
    about: 'Seven diddles, then an accent.' },
  { n: 15, id: 'seventeen-stroke-roll', name: 'Seventeen stroke roll', cat: 'Double stroke rolls', meter: [3, 4], bpm: 60, mirror: true,
    pat: x(4, 'R~/16 L~/16') + ' R>/4',
    about: 'Eight diddles, then an accent. Written as a half-note roll in your chart.' },

  // ---- II. Diddle rudiments ----
  { n: 16, id: 'single-paradiddle', name: 'Single paradiddle', cat: 'Paradiddles', meter: [2, 4], bpm: 80,
    pat: 'R>/16 L/16 R/16 R/16 L>/16 R/16 L/16 L/16',
    about: 'Two singles and a diddle: R L R R, L R L L. The lead hand switches every group, which makes it the basis of countless grooves and fills.' },
  { n: 17, id: 'double-paradiddle', name: 'Double paradiddle', cat: 'Paradiddles', meter: [2, 4], bpm: 70,
    pat: 'R>/16t L/16t R/16t L/16t R/16t R/16t L>/16t R/16t L/16t R/16t L/16t L/16t',
    about: 'Four singles and a diddle: R L R L R R. Six notes per group, so it sits naturally in triplets and 6/8.' },
  { n: 18, id: 'triple-paradiddle', name: 'Triple paradiddle', cat: 'Paradiddles', meter: [4, 4], bpm: 70,
    pat: 'R>/16 L/16 R/16 L/16 R/16 L/16 R/16 R/16 L>/16 R/16 L/16 R/16 L/16 R/16 L/16 L/16',
    about: 'Six singles and a diddle: R L R L R L R R.' },
  { n: 19, id: 'paradiddle-diddle', name: 'Single paradiddle-diddle', cat: 'Paradiddles', meter: [2, 4], bpm: 70,
    pat: x(2, 'R>/16t L/16t R/16t R/16t L/16t L/16t'),
    about: 'Two singles and two diddles: R L R R L L. It doesn\'t alternate, so the right hand always leads. Great around the kit.' },

  // ---- III. Flam rudiments ----
  { n: 20, id: 'flam', name: 'Flam', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: 'fR/4 fL/4',
    about: 'A quiet grace note just before a full stroke in the other hand (lR, rL). It should sound like one thick note, not two.' },
  { n: 21, id: 'flam-accent', name: 'Flam accent', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: 'fR>/8t L/8t R/8t fL>/8t R/8t L/8t',
    about: 'Groups of flam, tap, tap in triplets: lR L R, rL R L.' },
  { n: 22, id: 'flam-tap', name: 'Flam tap', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: x(2, 'fR>/16 R/16 fL>/16 L/16'),
    about: 'Alternating diddles with a flam on the first note of each: lR R rL L.' },
  { n: 23, id: 'flamacue', name: 'Flamacue', cat: 'Flams', meter: [2, 4], bpm: 60, mirror: true,
    pat: 'fR/16 L>/16 R/16 L/16 fR/4',
    about: 'Four notes plus a downbeat. The first note and the downbeat are flams; the accent falls on the second note, which feels backwards at first.' },
  { n: 24, id: 'flam-paradiddle', name: 'Flam paradiddle', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: 'fR>/16 L/16 R/16 R/16 fL>/16 R/16 L/16 L/16',
    about: 'Also called the flamadiddle: a paradiddle with a flam on the first note.' },
  { n: 25, id: 'single-flammed-mill', name: 'Single flammed mill', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: 'fR>/16 R/16 L/16 R/16 fL>/16 L/16 R/16 L/16',
    about: 'An inverted paradiddle (R R L R) with a flam on the first note.' },
  { n: 26, id: 'flam-paradiddle-diddle', name: 'Flam paradiddle-diddle', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: 'fR>/16t L/16t R/16t R/16t L/16t L/16t fL>/16t R/16t L/16t L/16t R/16t R/16t',
    about: 'A paradiddle-diddle with a flam on the first note.' },
  { n: 27, id: 'pataflafla', name: 'Pataflafla', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: x(2, 'fR/16 L/16 R/16 fL/16'),
    about: 'Four notes with flams on the first and last: lR L R rL. Back-to-back flams test how quickly each hand resets.' },
  { n: 28, id: 'swiss-army-triplet', name: 'Swiss Army triplet', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: x(2, 'fR/8t R/8t L/8t'),
    about: 'A right flam, then a right and a left: lR R L. Sounds like a flam accent but uses different sticking.' },
  { n: 29, id: 'inverted-flam-tap', name: 'Inverted flam tap', cat: 'Flams', meter: [2, 4], bpm: 60,
    pat: x(2, 'fR/16 L/16 fL/16 R/16'),
    about: 'Like a flam tap shifted by one sixteenth: the flam lands on the second note of each diddle (lR L rL R).' },
  { n: 30, id: 'flam-drag', name: 'Flam drag', cat: 'Flams', meter: [6, 8], bpm: 60,
    pat: 'fR>/8 L/16 L/16 R/8 fL>/8 R/16 R/16 L/8',
    about: 'Groups of flam, drag, tap: lR LL R. Here the drag is written as two sixteenths. Some books write it as grace notes.' },

  // ---- IV. Drag rudiments ----
  { n: 31, id: 'drag', name: 'Drag', cat: 'Drags', meter: [2, 4], bpm: 60,
    pat: 'dR>/4 dL>/4',
    about: 'Two quick grace notes (a diddle) before an accented stroke: llR. Your rudiment chart calls the short versions "ruffs".' },
  { n: 32, id: 'single-drag-tap', name: 'Single drag tap', cat: 'Drags', meter: [2, 4], bpm: 60,
    pat: 'dR/8 L>/8 dL/8 R>/8',
    about: 'Two alternating notes: a drag, then an accent on the other hand.' },
  { n: 33, id: 'double-drag-tap', name: 'Double drag tap', cat: 'Drags', meter: [2, 4], bpm: 60,
    pat: 'dR/8t dR/8t L>/8t dL/8t dL/8t R>/8t',
    about: 'A single drag tap with another drag in front: llR llR L.' },
  { n: 34, id: 'lesson-25', name: 'Lesson 25', cat: 'Drags', meter: [2, 4], bpm: 60,
    pat: 'dR/16 L/16 R>/8 dL/16 R/16 L>/8',
    about: 'Three notes: a drag, a tap, then an accent (llR L R). Named after its place in an old drum method.' },
  { n: 35, id: 'single-dragadiddle', name: 'Single dragadiddle', cat: 'Drags', meter: [2, 4], bpm: 60,
    pat: 'R>~/16 L/16 R/16 R/16 L>~/16 R/16 L/16 L/16',
    about: 'A paradiddle whose first note is a drag, played here as a diddle (RR L R R).' },
  { n: 36, id: 'drag-paradiddle-1', name: 'Drag paradiddle no. 1', cat: 'Drags', meter: [6, 8], bpm: 60,
    pat: 'R>/8 dR/16 L/16 R/16 R/16 L>/8 dL/16 R/16 L/16 L/16',
    about: 'An accent, then a paradiddle with a drag on its first note: R llR L R R.' },
  { n: 37, id: 'drag-paradiddle-2', name: 'Drag paradiddle no. 2', cat: 'Drags', meter: [2, 4], bpm: 60, mirror: true,
    pat: 'R>/8 dR>/8 dR/16 L/16 R/16 R/16',
    about: 'Two accents, then a paradiddle. Drags sit on the second accent and on the paradiddle\'s first note.' },
  { n: 38, id: 'single-ratamacue', name: 'Single ratamacue', cat: 'Drags', meter: [2, 4], bpm: 60,
    pat: 'dR/16t L/16t R/16t L>/8 dL/16t R/16t L/16t R>/8',
    about: 'Four notes: a drag on the first, an accent on the last (llR L R L).' },
  { n: 39, id: 'double-ratamacue', name: 'Double ratamacue', cat: 'Drags', meter: [3, 8], bpm: 60, mirror: true,
    pat: 'dR/8 dR/16t L/16t R/16t L>/8',
    about: 'A single ratamacue with one more drag in front.' },
  { n: 40, id: 'triple-ratamacue', name: 'Triple ratamacue', cat: 'Drags', meter: [2, 4], bpm: 60, mirror: true,
    pat: 'dR/8 dR/8 dR/16t L/16t R/16t L>/8',
    about: 'A single ratamacue with two more drags in front.' }
];

/** The full pattern text, including the mirrored left-lead bar if any. */
export function fullPattern(r) {
  if (!r.mirror) return r.pat;
  const swapped = r.pat.replace(/([fd]?)([RL])/g, (m, g, h) => g + (h === 'R' ? 'L' : 'R'));
  return r.pat + ' | ' + swapped;
}
export const barsOf = r => (r.mirror ? 2 : 1);
