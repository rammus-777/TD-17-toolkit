# Drummer's Toolkit — light version

A drum practice app that runs entirely in the browser: Firefox or Chrome,
on a computer or a phone. Your data stays in the browser you use (save a
backup file to move it).

**Open it:** https://rammus-777.github.io/TD-17-toolkit/

It can be installed like an app (Firefox on Android: menu → "Add app to
Home screen"; on Windows, Edge or Chrome offer "Install") and works
offline once it has been opened once.

## What's in this version

- **Metronome bar** at the bottom of every screen: play/stop, tempo,
  tap tempo, meter (2/4 to 12/8), clicks per beat, accent, volumes.
  The space bar starts and stops it.
- **Rudiments**: all 40 PAS rudiments, plus Vic Firth's 52 hybrid
  rudiments, as snare notation with sticking.
  Plays at any tempo with a count-in, joins a running metronome at the
  next bar line, highlights the note being played, can say the sticking out
  loud ("right", "left flam" ...), and has a speed
  trainer that adds a few BPM every so many repeats.
- **Techniques/Exercises**: blast beats (traditional, skank, hammer, bomb, gravity),
  double bass basics, and foot techniques (heel-up, swivel, heel-toe,
  slide) with a foot-position diagram that moves with the playback.
  All as kit notation, each with a speed ladder, sources and "find more"
  searches. Add your own techniques and exercises with a
  tap-to-fill drum grid; the list keeps the two apart.
- **Drum kits** for grooves: Metal, Rock, Acoustic (recordings of a real jazz
  kit, about 4 MB, downloaded when you first choose it), 808 or Basic, chosen once for
  the whole app (bottom bar → Sound settings, or next to Play in Techniques/Exercises).
- **Rhythm Lab**: polyrhythms (3:2, 4:3, 5:4, 7:4 … or any pair from 2 to
  9) as two click layers with their own sounds, a circle that shows where
  you are in the cycle, and a counting grid.
- **Songs**: your song library. Each song has details and BPM (looked up
  on MusicBrainz, album versions first, with the source linked), cover art
  from its Spotify link, status, Spotify (full playback on
  a computer when logged in to Premium; "Open in Spotify" on the phone),
  links and "find more" searches, sheet music and other files, notes and
  a journal of your practice sessions.
- **Stem lab** (a song's Practice tab): add the song's audio file and play
  along with a waveform, speed 50–125 % without pitch change, loops that
  snap to beats, named sections, and a click locked to the song (BPM by
  typing, tapping or detecting it from the audio). Split the song into
  drums, bass, vocals and other with Demucs, right in the browser, then
  mute, solo or go drumless, and save stems or your mix as WAV files.
- **Drum transcription** (on a song's Practice tab): writes out the drum
  part from the Drums stem (or the whole song) as notation snapped to the
  song's beats, plays it along with the song in your kit, and exports
  MIDI. It tells apart 14 drums (open, half-open, closed and pedal hi-hat, ride,
  ride bell, crash, three toms, snare, rimshot, side stick, kick) and
  marks accents and ghost notes. It can also listen for the Latin percussion
  you say a song has (experimental): congas (with muted strokes and a tumba), bongos, timbales, claves,
  cuica and more, on their own staff, with 28 sounds to play and write by hand. **Editing mode** fixes mistakes: select notes
  one by one, by dragging, or "every snare in the song/loop", then change them to any drum sound,
  accent/ghost them, move them, set how long cymbals ring, change a
  beat's feel (16ths, triplets, 16th triplets, 32nds), with undo. The
  **Meter, tempo** button changes the meter or the tempo from any bar on, or for a few bars.
- **Technique finder** (under the drum part of a song or scanned chart): points
  out blast beats, double bass, gallops, rolls, rudiments, polyrhythms and your
  own techniques, with how sure it is, how fast they go and a button to loop
  each passage. The Songs list can show only songs with one technique, and
  Techniques, Rudiments and the Rhythm Lab list the songs that use what
  you're practicing.
- **Sounds**: manage your drum kits. Choose which ones the kit menus list,
  copy a kit and swap, tune or level single sounds, use your own sound
  files, load a whole sample pack from one .zip, and save a kit as one file.
- **Practice Log**: rate each session (Rough → Effortless). A chart shows
  your best clean tempo over time for each rudiment.
- **Backup**: save everything as one file and load it on another device.
  Loading keeps a copy of the old data so it can be undone.

- **Scanner**: photos or PDFs of printed drum music become notation you can play,
  loop, correct, save as MIDI or copy to a song. Your photo is shown right
  above the result, and bars that don't add up are listed for checking. Reads
  standard and handwritten-style (jazz) music fonts on five-line staves.
  Follows repeat signs, 1st/2nd endings, D.S. and coda, and (in PDFs) written
  instructions such as "half open hi hat". If the page names a sound the
  Toolkit doesn't have, it says so and asks what to play instead. Can find where
  a chart starts in a song you've transcribed, and check its tempo.

## How the code is organised

```
index.html                 the page: header, the view area, the metronome bar
css/app.css                the look
js/main.js                 starts everything and switches between sections
js/core/                   shared machinery every section uses
  audio.js                 sound engine: synth drums and the click
  transport.js             the one clock: tempo, play/stop, scheduling
  tempomap.js              the beats of a song whose tempo drifts
  meters.js                the bar lines and tempos of a song whose meter or tempo changes
  metronome.js             the click layer and the bottom bar
  notation.js              the pattern language, strokes, the pattern player
  render.js                draws patterns as notation (uses VexFlow)
  kits.js                  your own kits: recipes, sound files, .zip import/export
  oneshot.js               one sound file → one clean drum hit (also reads AIFF)
  recorded.js              the Acoustic kit and other recordings with several strengths
  spoken.js                the voice that says the sticking of a rudiment
  zip.js                   reading and writing .zip files
  storage.js               saving, loading, backups
  kit.js                   drum-kit grids (hi-hat, snare, kick …) → notes and strokes
  poly.js                  the polyrhythm layer
  practice.js              shared play button and practice-log panel
js/modules/                one folder per section of the app
  home/ rudiments/ techniques/ rhythm/ songs/ finder/ scanner/ sounds/ log/ data/
  rudiments/data.js        the 40 PAS rudiments
  rudiments/hybrids.js     the 52 Vic Firth hybrids
vendor/vexflow-bravura.js  notation library (MIT licence, bundled for offline use)
```

Each section is a module with the same shape:
`{ id, title, mount(element, app), unmount() }`. Adding a section
(Songs, Stem lab …) means adding a folder and one line in
`main.js`.

## Running it on your own computer

Browsers won't run this kind of app straight from a double-clicked file.
It needs a tiny local web server. With Python installed:

```
cd drummers-toolkit
py -m http.server 8000
```

Then open http://localhost:8000 in Firefox. (On Windows the Python command is `py`; elsewhere it's `python`.) (A good first Python
command: it serves the folder you're in over the web.)

See DECISIONS.md for why things are built the way they are.

## Third-party code

- VexFlow (notation), ONNX Runtime Web and demucs-web (stem separation),
  Signalsmith Stretch (speed without pitch change): all MIT licensed, in
  `vendor/` with their licences. The Demucs model (~181 MB, MIT) is
  downloaded from Hugging Face the first time you split a song.
- PDF.js (Mozilla), Apache 2.0, in `vendor/pdfjs/`: opens PDFs in the Scanner.
- ADTOF drum transcription model (Zehren, Alunno & Bientinesi; PyTorch
  port by X. Riley), CC BY-NC-SA 4.0 (non-commercial): `models/`, rebuilt
  by `tools/build_adtof_onnx.py`.
- The Toolkit's own drum and Latin percussion models, trained from ADTOF
  with E-GMD (Google Magenta, CC BY 4.0) and MDB Drums (CC BY-NC-SA 4.0):
  CC BY-NC-SA 4.0. How, and how well they do: `tools/train/README.md`.
  Recordings by others that they learned from are credited in `models/LICENSE.txt`.
- Percussion recordings from FluidR3 GM (Frank Wen), MIT licensed:
  `sounds/percussion/`.
- The Acoustic kit, tumba, muted congas and cuica: Virtuosity Drums by Versilian
  Studios and Karoryfer Lecolds, played by Austin McMahon, CC0 (public domain):
  https://github.com/sfzinstruments/virtuosity_drums. `sounds/acoustic/` and the
  .ogg files in `sounds/percussion/`, made by `tools/build_acoustic.py`.
- The spoken sticking words in `sounds/voice/` were made with the Kokoro-82M text-to-speech
  model (Apache 2.0) by `tools/build_voice.py`:
  https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX

## Hosting and updates

The app is hosted by GitHub Pages straight from this repository's `main`
branch: whatever is in the repository is what the site serves.

`sw.js` (the service worker) keeps a copy of the app's files for offline
use. After changing any app file, run

    python tools/update_sw.py

so it lists the right files and gets a new version name; browsers then
pick up the update on the next visit.
