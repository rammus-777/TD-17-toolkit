/* =====================================================================
   render.js — draws patterns as real drum notation
   ---------------------------------------------------------------------
   Uses VexFlow (vendor/vexflow-bravura.js, MIT licence), an open-source
   music engraving library. It's bundled with the app rather than loaded
   from the internet, so notation still works offline once the Toolkit is
   installed.

   CONVENTIONS USED (standard snare notation, as in your books)
   - Snare on the third space of a five-line staff, stems up.
   - Sticking letters under each note; flams show the grace hand in
     lower case ("lR"), drags show two ("llR").
   - A single slash through the stem = diddle (two strokes).
     Three slashes = buzz stroke.
   - Repeat signs around the pattern, because the Toolkit loops it.

   Returns the SVG element of every note, so the player can highlight
   the note being played.
   ===================================================================== */

const VF = () => window.Vex?.Flow;

/** How notes are grouped under one beam: one beat, as drummers read it. */
function beamGroup(meter) {
  const [n, d] = meter;
  // 6/8, 9/8, 12/8: groups of three eighths. Odd meters like 5/8 and
  // 7/8: one beam across the bar, as most drum books write them.
  if (d === 8) return (n % 3 === 0) ? 1.5 : n * 0.5;
  return 1;
}

/**
 * The same for a song or chart: where each beam ends, in quarter notes from the start of the bar.
 * An odd bar here is mostly 16ths, and 14 of them under one beam can't be read. So
 * those bars are beamed in quarter notes, and the odd note joins the last group: 7/8 is
 * 2+2+3, 5/8 is 2+3. That's the usual choice when nothing says otherwise. The music itself may
 * group them differently, such as 3+2+2.
 */
function songGroup(meter, at) {
  const [n, d] = meter, len = n * 4 / d;
  if (d >= 8 && n % 3 === 0) return Math.floor(at / (d === 8 ? 1.5 : 0.75) + 1e-6);
  const g = Math.floor(at + 1e-6);
  return len % 1 ? Math.min(g, Math.max(0, Math.floor(len) - 1)) : g;
}

/**
 * pattern.bars, if given, lists the bars one by one: [{ start, len, meter }]. They can then have
 * different meters, and a new time signature is drawn wherever it changes. Without it, every bar
 * has the meter `meter`. A bar with `bpm` gets a tempo mark: ♩ = 150.
 * opts (all optional):
 *   repeat   false = no repeat signs (a transcription isn't a loop)
 *   firstBar the bar number of the first bar, shown above each line
 *   perLine  bars per line (default: as many as fit, min 300 px each)
 *   grow     true = if a bar has more notes than fit, draw everything wider
 *            (the page then scrolls sideways) instead of cutting it off
 */
export function renderPattern(container, pattern, meter, opts = {}) {
  const repeat = opts.repeat !== false;
  const Flow = VF();
  container.innerHTML = '';
  if (!Flow) { container.textContent = 'Notation library didn\'t load.'; return []; }

  const { notes, length } = pattern;
  const barLen = meter[0] * 4 / meter[1];
  const list = pattern.bars || Array.from({ length: Math.max(1, Math.round(length / barLen)) }, (_, b) => ({ start: b * barLen, len: barLen, meter }));
  const bars = list.length;
  const width = Math.max(300, opts.width || container.clientWidth || 600);

  // Lay out bars: all on one line when there's room, otherwise one per line.
  const perLine = opts.perLine || (width >= 300 * bars + 60 ? bars : Math.max(1, Math.floor((width - 60) / 300)));
  const lineH = 175, top = 38;
  const lines = Math.ceil(bars / perLine);
  const renderer = new Flow.Renderer(container, Flow.Renderer.Backends.SVG);
  renderer.resize(width, lines * lineH + 6);
  const ctx = renderer.getContext();

  let short = 0;      // how many px wider the whole line must be for the most crowded bar to fit
  const vfNotes = []; // index = note index in the pattern
  for (let b = 0; b < bars; b++) {
    const line = Math.floor(b / perLine), col = b % perLine;
    const first = col === 0;
    const extra = first ? 70 : 0; // clef and time signature take room
    const usable = width - 10;
    // Bars share the line equally, or, if their lengths differ, by length: a 7/4 bar needs more room than a 2/4 one.
    const row = list.slice(line * perLine, (line + 1) * perLine), mixed = row.some(r => r.len !== row[0].len);
    const share = mixed ? list[b].len / row.reduce((s, r) => s + r.len, 0) : 1 / perLine;
    const before = mixed ? row.slice(0, col).reduce((s, r) => s + r.len, 0) / row.reduce((s, r) => s + r.len, 0) : col / perLine;
    const w = (usable - 70) * share + extra;
    const x = 5 + (col === 0 ? 0 : 70 + (usable - 70) * before);
    const { start, len } = list[b], sig = list[b].meter.join('/');
    const stave = new Flow.Stave(x, top + line * lineH, w);
    if (first) stave.addClef('percussion');
    if (b === 0 || sig !== list[b - 1].meter.join('/')) stave.addTimeSignature(sig);
    if (repeat && b === 0) stave.setBegBarType(Flow.Barline.type.REPEAT_BEGIN);
    if (repeat && b === bars - 1) stave.setEndBarType(Flow.Barline.type.REPEAT_END);
    if (opts.firstBar != null && first) stave.setMeasure(opts.firstBar + b);
    // (High enough to clear the beams, and to the right of the bar number.)
    if (list[b].bpm) { stave.setTempo({ duration: 'q', bpm: Math.round(list[b].bpm) }, -44); stave.getModifiers().at(-1).setShiftX(first ? 14 : 8); }
    stave.setContext(ctx).draw();

    const inBar = notes.filter(n => n.beat >= start - 1e-6 && n.beat < start + len - 1e-6);
    const sn = inBar.map(n => makeNote(Flow, n));
    sn.forEach((s, k) => { vfNotes[inBar[k].i] = s; });

    // Tuplets: runs of triplet notes three at a time, quintuplets five at a time.
    const tuplets = [];
    for (let k = 0; k < inBar.length;) {
      const size = inBar[k].tuplet;
      if (size) {
        const grp = []; let j = k;
        while (j < inBar.length && inBar[j].tuplet === size && grp.length < size) grp.push(sn[j++]);
        if (grp.length === size) tuplets.push(new Flow.Tuplet(grp, { num_notes: size, notes_occupied: size === 3 ? 2 : 4, ratioed: false }));
        k = j;
      } else k++;
    }
    // Beams: notes shorter than a quarter, grouped by beat.
    const g = beamGroup(meter), beams = [];
    let cur = [], curGroup = null;
    inBar.forEach((n, k) => {
      const grp = pattern.bars ? songGroup(list[b].meter, n.beat - start) : Math.floor((n.beat - start) / g + 1e-6);
      const beamable = !n.rest && n.dur < 1 - 1e-6;
      if (!beamable || grp !== curGroup) { if (cur.length > 1) beams.push(new Flow.Beam(cur)); cur = []; }
      curGroup = grp;
      if (beamable && Number(n.code) >= 8) cur.push(sn[k]);
    });
    if (cur.length > 1) beams.push(new Flow.Beam(cur));

    const voice = new Flow.Voice({ num_beats: list[b].meter[0], beat_value: list[b].meter[1] }).setMode(Flow.Voice.Mode.SOFT);
    voice.addTickables(sn);
    new Flow.Formatter().joinVoices([voice]).formatToStave([voice], stave);
    voice.draw(ctx, stave);
    beams.forEach(bm => bm.setContext(ctx).draw());
    tuplets.forEach(t => t.setContext(ctx).draw());
    if (sn.length) short = Math.max(short, (sn[sn.length - 1].getAbsoluteX() + 24 - (x + w)) / share);
  }
  // Only the drawing library knows how much room the notes need, so draw
  // once, look, and draw again wider if a bar ran over. (Once more at most.)
  if (opts.grow && short > 0 && !opts.width) return renderPattern(container, pattern, meter, { ...opts, width: width + Math.ceil(short) });
  // SVG element for each note, for highlighting during playback.
  return vfNotes.map(n => (n && n.getSVGElement ? n.getSVGElement() : null));
}

function makeNote(Flow, n) {
  const dur = n.code + (n.dotted ? 'd' : '') + (n.rest ? 'r' : '');
  // Notehead: normal, circled X for a backstick, triangle for a sweep.
  // Kit patterns (kit.js) bring their own list of keys: one per drum hit
  // at that moment, drawn as a chord on one stem.
  const key = n.rest ? 'b/4' : n.backstick ? 'c/5/cx' : n.sweep ? 'c/5/t2' : 'c/5';
  const keys = !n.rest && n.keys ? n.keys : [key];
  const note = new Flow.StaveNote({ keys, duration: dur, stem_direction: Flow.Stem.UP, clef: 'percussion' });
  if (n.dotted) Flow.Dot.buildAndAttach([note], { all: true });
  if (n.rest) return note;

  if (n.grace === 'f' || n.grace === 'd') {
    const count = n.grace === 'd' ? 2 : 1;
    const gn = Array.from({ length: count }, () => new Flow.GraceNote({ keys: ['c/5'], duration: count === 2 ? '16' : '8', slash: count === 1, stem_direction: Flow.Stem.UP }));
    const group = new Flow.GraceNoteGroup(gn, true);
    if (count === 2) group.beamNotes();
    note.addModifier(group, 0);
  }
  if (n.accent) note.addModifier(new Flow.Articulation('a>').setPosition(Flow.Modifier.Position.ABOVE), 0);
  // Some charts accent each drum of a chord on its own: the top one above, the bottom one below.
  if (n.accentLow) note.addModifier(new Flow.Articulation('a>').setPosition(Flow.Modifier.Position.BELOW), 0);
  // Transcriptions: ghost notes in brackets, "o" over an open hi-hat, and
  // "choke" over a cymbal that's stopped rather than left to ring.
  if (n.ghost) Flow.Parenthesis.buildAndAttach([note]);
  const above = t => new Flow.Annotation(t).setVerticalJustification(Flow.Annotation.VerticalJustify.TOP).setFont('Arial', 10, 'normal');
  if (n.open) note.addModifier(above('o'), 0);
  else if (n.half) note.addModifier(above('ø'), 0);       // half-open hi-hat: the open circle with a line through it
  if (n.choke) note.addModifier(above('choke'), 0);
  // Percussion staff: each note's short code underneath (one line per drum).
  for (const t of n.labels || []) note.addModifier(new Flow.Annotation(t).setVerticalJustification(Flow.Annotation.VerticalJustify.BOTTOM).setFont('Arial', 10, 'bold'), 0);
  if (n.diddle) note.addModifier(new Flow.Tremolo(1), 0);
  if (n.buzz) note.addModifier(new Flow.Tremolo(3), 0);
  if (n.roll) note.addModifier(new Flow.Tremolo(n.roll), 0);       // from a scanned chart: as many slashes as printed

  // Sticking text: grace hand in lower case before the note ("lR"), or
  // after it for a malf ("Rl"), since the malf's grace note comes after.
  if (!n.hand) return note;            // kit grooves: sticking only where given
  const gh = n.hand === 'R' ? 'l' : 'r';
  const text = n.grace === 'm' ? n.hand + gh : (n.grace ? gh.repeat(n.grace === 'd' ? 2 : 1) : '') + n.hand;
  const stick = new Flow.Annotation(text)
    .setVerticalJustification(Flow.Annotation.VerticalJustify.BOTTOM)
    .setFont('Arial', 12, 'bold');
  note.addModifier(stick, 0);
  return note;
}
