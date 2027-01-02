# Decisions log

Plain-language reasons behind the Toolkit's design, newest first.
When something changes, add an entry rather than editing an old one.

## January 2027: Lessons from a fast rock song with a chart

Ram's test: a five-minute metal song at 125 BPM with double bass, and a 156-bar drum chart of it by someone else. The chart
is a PDF with the music as text, so its note heads could be compared one by one with what the Scanner read.

**A crash and a hi-hat at the same moment are written as one cymbal.** This song's loose, washy hi-hat was written as both at once
97 times, often with a snare too: that takes three hands. In the 23 hand-annotated songs of MDB Drums
(https://github.com/CarlSouthall/MDBDrums) none of 151 crashes comes with a hi-hat. In the Groove MIDI Dataset
(https://magenta.tensorflow.org/datasets/groove), 98 of 5,877 do. So the likelier of the two is kept (`oneCymbal` in `transcribe-core.js`).

**The Scanner looks at how a cymbal symbol is used, not only where it's written.** This chart has its hi-hat on the line where
most books put a crash, so every groove was played on crashes. Nobody does that in steady 8ths for a whole song. If hardly any
bar keeps time on the usual lines, the lowest symbol that runs steadily above them is now taken for the hi-hat, the next for the ride. A few
of this chart's hi-hat symbols are really crashes (one on beat 3, by itself); one symbol still has one meaning per chart.

**The Scanner can read a snare and a tom hit together.** It had missed the floor tom in all 24 of those chords: the invented music it learned
from never had one, so it took a head right under the snare for a smudge. `engrave.py` now draws them, and quick 32nd triplets too.
We trained 25 minutes further and mixed 70% of the result with 30% of the old version, because the new one alone did a bit worse
on classic fonts. When a bar doesn't add up, leaving out a clearly visible note now costs more, so an overlooked "3" no longer
loses a note of the triplet. This chart went from 25 missed note heads of 2,788 to none (it's the chart we improved on, so a new one will do worse).
Of the funk book's 142 bars, 135 have every note right (136 before), and 126 every accent as well (128 before).

**An app update no longer throws away the stem splitter.** The service worker deleted every older store, including the one with the 181 MB
splitter model, so the first split after each update downloaded it again.

**Looked at and left alone: beat 1.** The tempo detector puts the beats where it's loudest. Here that was the snare, so the bar lines came
half a beat off. Counting kicks and crashes can spot this, but on 275 performances from the Groove MIDI Dataset the rule would also
have moved about 7% of the songs that were right. Lining up a chart already fixes it, and so does "Beat 1 is here".

**A chart isn't the truth.** In four bars it has double bass where the recording has no low sound at all, and in the main groove it leaves out a
kick that's in every bar. We checked both against the lowest frequencies of the untouched recording.

**Not tested:** Firefox, a real phone, by ear.

## January 2027: Adding a song from the Scanner

**"Use it in a song" can make the song.** Before, a scan could only go to a song that was already in the library, so
Ram had to leave the page. Now the list has "+ New song…", and that's what it starts on if no song has this chart or its name.
It asks for a title and either the recording or a tempo, because the bars need one of them to know where to go.

**With a recording, one button does everything:** it adds the song, listens to the drums, finds the tempo and the chart's
first bar, and puts the drum part in. That's safe without asking again, since a new song has nothing to replace. If the
chart isn't found in the recording, the song is still added and the chart waits for a bar number.
"Find where it fits" listens by itself too, so an older song no longer has to be transcribed first.

**A tempo you typed says nothing about where the beats fall,** so the chart is then tried in 32nd steps instead of
beats, and the remainder is measured from the hits. Tested on three metal transcriptions with a typed tempo: bar 1 was within 3 ms.

**Shared code:** `songs/create.js` makes songs and `songs/hear.js` runs the transcriber, for both the library and the Scanner.

**Not tested:** Firefox, a real phone.

## January 2027: Spoken sticking taken out again

After trying it, Ram found the voice far more distracting than helpful, so it's gone: the checkbox, the code and the sound files. The entry below
stays as a record. If the idea ever comes back, everything is in pull request 22
(https://github.com/rammus-777/TD-17-toolkit/pull/22).

## January 2027: Spoken sticking in Rudiments

**A voice says each stroke:** "right", "left", "right flam", "left drag", and "buzz", "malf", "backstick" or "sweep" where a
rudiment has those. A flam or drag is named after the hand that plays the main stroke, so lR is a "right flam"
(https://www.masterclass.com/articles/how-to-play-flam-rudiments). The second half of a diddle is just that hand again.

**Sound files instead of the browser's own voice.** A browser voice can't be told exactly when to
speak, so it would trail behind. The words were made once with a free speech model and are played by the same
clock as the drums. The vowel lands on the stroke, because that's where we feel the beat of a word.

**When it gets too fast, it says less.** Each word exists in several lengths, down to 0.12 seconds. That's enough for 16ths up to
125 BPM. A flam needs 0.24 seconds. Without that time you only hear the hand, and when that doesn't fit either, the strokes
between the counts are left out. The screen says so. Talking over itself, or falling behind, would be worse.

**Checked:** the words against the sticking of all 92 rudiments, the timing in the browser, and whether a speech
recognizer understands the clips. Firefox was only tested without live sound. **Not tested:** by ear, a real phone.

## January 2027: Repeats and written instructions in the Scanner

Tested on a two-page PDF of a rock song with its recording. It's copyrighted, so neither is in this repository.

**The Scanner keeps the printed bars and works out the playing order.** 71 printed bars turn out to be 128 played
ones. The signs (repeats, endings, segno, coda …) are stored with the bar they're on, and `road.js` works out the route.
So if you correct one sign, the route follows, and your note corrections stay. Editing a bar that
comes back changes it every time it's played. There's a switch for that, since bands do vary repeats.

**Signs are found by measuring, not by the trained model.** The model knew repeat signs, but missed most
line-end ones in this style, and it had never seen ending brackets. Dots beside a thick line, and a bracket that
runs from bar line to bar line, are simple shapes, so `marks.js` looks for those directly. A bracket only counts if
a repeat sign closes it, because long beams looked like brackets on the funk book pages.

**Written instructions come from the PDF's own text.** A PDF made by a music program contains its words as text, so
there's no need to recognize letters. A photo has no such text: there, you add instructions by hand. The words are
also wiped from the picture before the notes are read, because the "o" in "open" looked like an open hi-hat mark.

**A sound the Toolkit doesn't have is never swapped silently.** This chart says "Play on Hi Hat Stand". The Scanner
names what's missing, plays a stand-in (something that rings like metal: the ride bell), says that's only a guess,
and asks what you want. Adding a new sound for each odd instruction was the other option. Ram didn't want that
by default: books can ask for anything, so knowing what to do with the unknown matters more.

**After a D.S., the repeats are taken again, unless you switch it off.** Common practice is said to be the opposite
(https://musescore.org/en/node/331858). But in this recording the band takes them: 99% of the written kicks and snares are
then in place, against 90% without. One song isn't a rule, so it's a switch.

**"Find where it fits" lays the chart over the transcription** (`align.js`). It tries every starting beat, the song's tempo
as it is, doubled and halved, and the repeats both ways. This song had been detected at 80 BPM, and the chart shows
it's about 158. Matches scored 0.96 for this song and 0.61 for the funk chart (on the full mix, without splitting the drums). Against ten
other songs this chart never got above 0.38, so below 0.5 the app says it couldn't find it.

**Checked:** every sign and instruction on this PDF against the page by eye, the funk pages (still 136 of 142 bars right), 178 made-up
lines in all fonts (same scores as before), and the whole path in the real app at desktop and phone width.
**Known mistakes:** one cross-shaped note in bar 1 is missed (the bar is listed for checking). The x above the
ledger line is assumed to be a ride, because it's played steadily and the recording agrees. On guitar tabs an ending is sometimes found where there is none.
**Not tested:** by ear, Firefox, a real phone.

## January 2027: Transcription hears some of the new sounds

The Acoustic kit brought sounds the transcriber had never heard of. For each, we first measured whether it
can be told apart from what the app already hears, always on instruments the model hadn't met.
Numbers and method: `tools/train/README.md`.

**Half-open hi-hat: yes, for every song.** The drum models write nearly every half-open hit as an open
one. A small extra model now looks at each hi-hat hit again (`secondlook.js`) and may rename it. It sees
the song's average hi-hat hit next to it, because one pair's half-open can ring like
another pair's open. On a rock song whose chart prints "half open" and "closed" sections, it renamed 132
of 363 hits in the half-open ones, and 4 of 156 in the closed ones. So expect it to miss many, and seldom
to invent one. In hand-annotated recordings it renamed 86 of 216 "open" hits. Those
annotations have no word for half-open, so we can't say how many of these are mistakes.

**It can only rename.** We could have retrained the drum models with a 14th sound. Earlier attempts at retraining
cost ghost notes and fast metal strokes, so those models stay as they are. Which hits are found, and
when, is the same as before (checked on a metal, a funk, a rock and a Latin song).

**Muted congas, tumba and cuica: yes, if you tick them.** Like all Latin percussion here, they're
experimental. Muted strokes and cuica come from a second version of the percussion model. It's only
downloaded when needed. The tumba needs no model: it's the lowest of three groups of pitches. Muted
strokes are always written on the high conga, because a muted skin has too little pitch to
tell which drum it was.

**Crashed ride: no.** On recorded kits the model hadn't met, it took up to a fifth of ordinary crashes for a
crashed ride, and found 4 in 10 of the real ones at best. Crashes are far more common, so most
"crashed rides" would have been wrong. They're still written as a crash or ride.

**Tom cross-stick: no.** It was right 9 to 46% of the time. The click of the stick on the rim is nearly the same as
on a snare. It's still written as a side stick or something close to it.

Both can be set by hand in Editing mode, for a whole loop or song at once.

## January 2027: Techniques/Exercises

**An exercise is a technique with a label.** Both have a name, notes, variants, a drum grid and a speed
ladder, so they use the same editor and the same saved list, and an exercise carries `kind: 'exercise'`.
The practice log, backups and the song finder read that list, so they work for exercises
too. Anything saved before this has no label and counts as a technique.

**The type can be changed in the editor,** so something saved as a technique can become an exercise.
It keeps its id, and with it its logged sessions.

**The address stays `#techniques`,** so old links and bookmarks still work.

**Your own are listed A to Z.** The suggested ones keep their order, because it was chosen.

## January 2027: The recorded Acoustic kit

The other kits are generated in code. That's small and always works, but cymbals, hi-hats and ghost notes
are what code fakes worst. So there's now a kit made of recordings, next to the generated ones.

**Where it comes from.** Virtuosity Drums, a jazz kit played with sticks, released under CC0, so it can be
shared in a public app (https://github.com/sfzinstruments/virtuosity_drums). Its congas and cuica
come from VSCO 2 Pro, a paid library by the same makers. Their own CC0 license covers the whole
download, with no exception for those files.

**123 hits out of about 5,000 files.** The full library is 1.1 GB and ours is 3.6 MB. Six strengths for the
snare, because the difference between a ghost note and an accent matters most there, and three
or four for the rest. Every strength but the flat ride's has at least two takes, played in turn. The closed
hi-hat has four. `tools/build_acoustic.py` makes the whole selection, so it can be changed.

**Tone from the recording, loudness from the app.** A note picks the recording that was played about
as hard. How loud it sounds then follows the same rule as in the other kits. On the real kit, ghost
notes are softer than that. Keeping one rule means the exercise doesn't change when you change kits.

**The balance was set by measuring.** In the room, the ride was 20 dB softer than the snare. The other kits
mix it much louder. We went for the middle. Nobody had listened to it when it was published.

**Downloaded when you first choose it,** then kept for offline use, also after updates. Until it's there,
or if it can't be downloaded, Rock's sounds fill in.

**What the library doesn't have.** There's no mid tom, so that's the high tom played 4 semitones lower. China
and splash stay generated. It has one muted conga (165 Hz when open), tuned up to match our high and low
congas (293 and 260 Hz). That's 8 and 10 semitones, a lot for a recording, so those two may sound
thin. The tumba is as recorded.

**Three new sounds in every kit.** Generated kits got their own versions.

- *Half-open hi-hat:* written with an "ø" above, the sign Elaine Gould's notation handbook is said to suggest
  (https://forums.steinberg.net/t/hi-hat-half-open/1015292). MIDI has no note for it, so it's saved as open.
- *Ride, crashed:* in the Acoustic kit that's a flat ride. We found no standard sign; the circled x on the
  ride's line is ours. MIDI note 59 is the ride's edge on the TD-17
  (https://support.roland.com/hc/en-us/articles/360005173411-TD-17-Default-MIDI-Note-Map).
- *Tom cross-stick:* one sound for all toms, recorded on the low one. An x in the middle tom's place,
  also our choice. In MIDI it's saved as side stick.

The transcriber doesn't listen for any of the new sounds. They're for playing and for editing by hand.

## January 2027: Tempo changes set by hand

A song or scanned chart can now jump to another tempo at any bar: "150 BPM from bar 33 on", or for a few
bars only. It's in the same form as the meter changes, and you set the changes yourself.

**Why not automatically?** "Follow the band" copes with a band that drifts, because there each beat is nearly
as long as the one before. It looks for tempos within about 15% of ONE tempo for the whole song, and a beat that's suddenly
much shorter counts against it. That's what keeps it from being fooled by fills and triplets, and it's also why it
can't follow a jump from 120 to 150. Set by hand, a jump is exact. A later version could suggest changes and fill
in the same list.

**A change belongs to a bar number,** like a meter change, and for the same reasons.

**When a change starts can be corrected.** Bar 33 should start where the first tempo says, but bands take a breath before a new
section, and a tempo that's 0.1 BPM off adds up. So a change can be moved to the playhead or in steps of 10 ms,
and the beat just before it is stretched to fill the difference. "Fit it to the drum hits" does this for
you: it tries every tempo within 2% of yours and picks the one where the hits sit most neatly on the 16ths.

**Notes stay where they were heard.** Everything before the change stays exactly as it was, your edits included. After it,
the notes are snapped again on the new beats. A part that came from a scanned chart is the other way around:
its beats are printed, so those stay and the notes move in time.

**You set it, or the app follows the band, not both.** Setting a tempo change switches "Follow the band" off for that song.

**The clock now knows a song's tempos in advance.** Notes are scheduled a moment before they sound. A clock that only
finds out about a jump when it happens would place the first notes after it at the old tempo. The same
method replaces the constant small corrections that "Follow the band" used.

**In a scanned chart, the tempo in the bottom bar scales the whole chart.** 10% slower at the start is 10% slower everywhere. The changes stay with
their printed bars if you change the repeats.

**How it was tested.** On made-up drum parts with human-like timing that jump at bar 33 (120 to 132, 150 and 180, 200 to 100, 90 to 135, two of them with
a pause or an early start): with one tempo 59 to 66% of the notes were written in the right place, and with the change set and
fitted 99 to 100%, also when the tempo was first tapped 1.2% wrong and started 20 ms late. In the browser every click landed on a
beat of the recording, across the jump, in loops over it, at 80% speed and after a count-in. Ten transcribed songs without changes come out exactly as before.

**Not tested:** a real recording with a sudden tempo change, by ear, on a phone, in Firefox, or the MIDI file in Ableton.

## January 2027: Meter changes within a song

A song can now change meter at any bar: "7/8 from bar 12 on", or for a few bars only.
You set the changes. The app doesn't guess them from the recording.

**One place knows where the bar lines are.** The notation, the grid, the click, the loops, the
waveform and the technique finder each used to divide by the length of a bar. Now they
all ask `core/meters.js`. A song that never changes meter takes the same path and comes out exactly as before
(checked on ten transcribed songs).

**A change belongs to a bar number.** Charts and tabs number their bars, so that's what you'd copy from.
If you correct an early change, the later ones keep their bar numbers and move along with the bar
lines.

**The notes don't move, only the bar lines.** After a 7/8 bar, though, every beat falls half a beat to
the side. A beat that was divided in 16ths or triplets is then a different stretch of time, so
those beats are divided again from where the notes were heard. Beats that stay in place
keep everything, your edits included. Undo takes the whole change back.

**7/8 is now cut correctly.** Beats were always counted in whole quarter notes, so in a 7/8 song every
second bar started in the middle of one, and some bars didn't add up (14 of the 60 we checked). Beats now start at the bar line, and
the last one in the bar is half as long. Old 7/8 transcriptions are corrected when you open them.

**How odd bars are beamed and clicked.** 7/8 is beamed 2+2+3 and 5/8 as 2+3. That's our default, and the
music may group them differently. The click counts quarter notes in x/4, 8ths in 5/8 or 7/8, and
dotted quarters in 6/8. In x/16 it counts 8ths too, because clicking every 16th is a buzz at 200 BPM. A
count-in uses the meter of the bar you start in.

**Scanned charts follow printed time signatures.** They used to get the most common meter throughout.

**The MIDI file includes the changes.** The recording rarely starts on a bar line, so the first meter is
given twice: at the start and at bar 1. That way a music program can line up its bars with the song's.

**How it was tested.** Besides made-up cases (400 random lists of meters, where every written bar has to add
up), one song of the metal album was given the meters printed in its guitar tab, with the repeats
written out: 170 bars in 7/8, 3/4, 6/4 and 4/4. The bars end where the drums end, and 73 of the
201 crashes land on a bar line, against 36 with 4/4 throughout.

**Also fixed:** with the click on, a song without a count-in started with an extra click a fraction of a second early.

**Not tested:** by ear, on a phone, in Firefox, or the MIDI file in Ableton.

## January 2027: Fast metal drums, and PDFs in the Scanner

Tested on a commercial metal album with its guitar tabs (not in this repository, and
not used for training), plus metal drum parts made up for the purpose. The tabs have no drum part, so
they can't say whether a drum hit is right. They do give each song's exact tempo.
For right and wrong hits, the made-up parts were played with a recorded
metal kit (MuldjordKit, CC BY 4.0), mixed with guitars, and split by the app's own splitter.

**Fast hits were heard, then thrown away.** The transcriber's network gives each drum a
"how sure am I" curve. In a 200 BPM blast its bumps come so close together that they never
fall back to zero, and the old rule compared each bump with its surroundings. Now a bump
also counts if the curve dips on both sides of it (`fastPeaks` in `transcribe-core.js`), and a weaker
bump counts in the middle of a run of sure ones. On the split made-up parts, kicks found went from 64%
to 92%, snares from 74% to 80% and toms from 19% to 67%. The stricter old rule is kept for toms in songs
with Latin percussion, where congas would otherwise turn into toms.

**Tempo at half or two thirds of the real speed.** The tempo finder prefers about
120 BPM, so it called a 200 BPM song 100. Once the drums are written out there's a better clue: if many
hits fall between the 16ths, the real tempo is faster (`rightSpeed` in `tempomap.js`). This only
touches a tempo the app found by itself, never one you typed or took from a database.
All ten songs of the album, at 155 to 250 BPM, now come out at the tempo printed on their tabs.
It only doubles up to 260 BPM. If it ever gets a song wrong, the ÷2 and ×2 buttons put it right.

**A song played to a click keeps one tempo.** Following the band beat by beat slipped on fast,
complex songs. If one fixed tempo fits the whole song about as well as it fits each
10-second piece, it's used as it is.

**Simpler rhythms at fast tempos.** About half the beats of the fast songs were written in 32nds or
triplets, just because people don't play like machines. See "Why fast songs need more care" in
`drumscore.js`. About 8 in 10 beats are now plain 16ths.

**No notes where there are no drums.** One song ends with 90 seconds without drums, and got 270 notes
there: a split drums stem still holds a whisper of the other instruments. Hits more than 35 dB under the song's
middle hit are now left out if the hits around them are just as faint (`audible` in `transcribe-core.js`). Without
that second condition, soft ghost notes and hi-hats on the funk song were lost.

**PDFs open in the Scanner.** They're turned into pictures in the browser with Mozilla's PDF.js, then
read like photos. It's 2.3 MB, so it's only downloaded when you first choose a PDF.

**Guitar tabs are not drum music.** Tab lines fooled the staff finder. Anything with six lines is now skipped,
and the Scanner says so. Guitar notes on normal staves are still read as if they were drums,
because nothing on the page says which instrument it is.

**Training on made-up blasts was tried, and not used.** Two versions of the drum model were trained further on
made-up metal played by two sampled kits. On test clips with a third kit, gravity blasts at 213 and
226 BPM went from scores of 0.58 and 0.34 to about 0.76 (1 is perfect). On the real songs, though, both versions
added doubtful hits: the first wrote snares on clicky kicks, and the second wrote 170 to 300
extra cymbals on each of four songs, most without the jump in high pitches a real crash makes. The first also lost a third
of the ghost notes on the funk chart. Made-up clips alone aren't enough to judge by. It probably takes real
metal recordings with a known drum part.

**Still weak:** gravity blasts above about 200 BPM (the network itself misses most of the snare),
toms in busy fills, and china against crash. A song has one meter in the app, so
bar lines drift off in songs that keep changing meter, though the beats stay right.

## January 2027: Finding techniques in songs

The Toolkit now looks through a transcribed song or a scanned chart for blast
beats, double bass, gallops, rolls, rudiments, polyrhythms and your own
techniques, and the practice screens show which of your songs contain them.

**It reads the notes, not the sound.** Everything is worked out from the
drum part (`modules/finder/detect.js`), so the same rules serve recordings and
charts, and correcting a note corrects the answer.

**Three levels of certainty.** Notes don't show hands or feet. A bomb blast
is defined by which drums sound together, so the notes settle it ("Clear"). A gravity
blast is about how the stick moves. What the notes can show is one hand
playing more strokes than a hand normally can while the other is on a cymbal
("Likely"). A paradiddle sounds the same as single strokes with the same accents
("Could be"), unless a chart prints the sticking. Swivel, heel-toe and slide
can't be told apart at all, so the app only says which passages suit them.

**Speed is measured in strokes per second.** Tempo detection is often off by
a factor of two, and then 16ths look like 8ths. Strokes per second don't change.

**Where the limits come from.** Blasts are usually called that from 16ths at
180 BPM (https://en.wikipedia.org/wiki/Blast_beat). Slower ones are shown, and
called slow. The fastest single strokes on record are 1,334 a minute with two hands, about 11 a
second each (https://www.guinnessworldrecords.com/world-records/632413-most-single-stroke-roll-drumbeats-in-a-minute-using-drumsticks),
so a one-handed stream faster than that is called a likely gravity blast. The limits for
double bass (7.5 a second, 8 in a row) and rolls (10 a second) are our own choice.

**It taps along.** Real feet aren't even: on a fast recording the gaps between
kicks swing between 70 and 120 milliseconds. Comparing each gap with the one
before broke those passages into pieces. The finder now does what you'd do: it taps a steady
beat along with the notes, nudges it to follow the band, and checks which taps
have a note. A passage ends when too many taps are empty or too many notes fall between taps.

**When it can't tell, it says so.** "Blast beat, type unclear" means a fast stream
on kick and snare that doesn't settle into one pattern. "Double bass with gaps" means 16ths with
holes, which may be the pattern or notes the transcriber missed. Short, uneven
bursts are "Likely" at best.

**How it was tested.** Three ways:

- *Made-up parts* from the app's own patterns at 160 to 240 BPM, with 8% of the
  notes removed and the timing roughened. It found 83 to 99% of most blasts
  (gravity blasts 73 to 82%) and 97 to 99% of straight 16ths on the kick, at the right speed.
  Gallops (91% at 160, 31% at 240) and triplets (97% at 160, 30% at 240) fall off at high
  speed.
- *Ten songs from a metal album*, transcribed by the app. The blasts and double
  bass came out at the tempo printed in each song's guitar tab, which the finder
  never sees. In fast, busy passages, between 3 and 16% of the time had no technique named
  (26% in one song), mostly fills. Nobody has written down what the drummer played, so we can't
  say how many finds are right. No gravity blasts were found. In the fastest song (250 BPM) the
  longest blasts were checked against the drum stem: there's almost no sound between the
  kick and snare strokes, so those really are traditional blasts and not gravity blasts
  with missing notes.
- *False alarms:* 814 minutes of human drumming without metal (Groove MIDI
  Dataset, Google Magenta, CC BY 4.0). It reported a blast four times, 7 seconds in all,
  and double bass once. Nobody has checked those recordings for real blasts, so
  even these may be right.

**Weak spots.** Very fast playing is where the transcriber loses the most notes. A gravity
blast above about 210 BPM can lose so many snare strokes that it looks like a
traditional blast, so blasts that fast are only "Likely" and mention both. At the wrong tempo
(half speed) short bursts of triplets and 16ths can be mixed up. Flams and drags aren't
transcribed from recordings, so they're only found in charts.

## January 2027: The Scanner

**Everything runs in the browser.** Photos never leave your device, and it
works on the phone. The original plan was a Python helper on the PC, but a
small reader (3 MB) is fast enough without one. It's downloaded the first time
you scan, and kept for offline use after that.

**Three steps, and only the middle one is learned.** Plain code finds and
straightens the staves. A small neural network says what's printed where.
Plain code then works out the rhythm. The last step knows something the
network doesn't: a 4/4 bar must add up to four beats. So when the network
can't decide between an 8th and a 16th, the sums decide.

**It learned from invented music.** `tools/scanner/engrave.py` draws random
drum bars in 12 open music fonts, 5 of them handwritten jazz styles, and
roughs them up like phone photos. That gives unlimited practice with perfect
answers, and no copyrighted page is needed. Real book pages were only used to
test it.

**Your photo stays on screen above the result.** No scanner is always right,
so checking has to be easy. Bars that don't add up, and bars that were hard to
read, are listed as buttons. A bar can look clear and still be wrong, so the
list isn't a guarantee.

**Every book has its own key.** The scanner guesses which line or space is
which drum, and shows each symbol next to its guess. Change one and the whole
chart follows.

**How well it reads.** On a four-page funk chart in a handwritten font, 137 of
142 bars had every note right (99% of all notes), and 128 had every accent and
flam right too. That's a bit flattering: the practice music was adjusted
to cover what the first version got wrong on those pages. On made-up lines it
had never seen, which are harder than most books, handwritten and standard
fonts scored about the same: 92% and 94% of notes had every drum right, and 95%
of both had the right length. A page of snare lessons in a standard font read
with only two doubtful bars. Dense triplet pages like those in "Syncopation"
improved, but still go wrong often.

**What it doesn't do yet:** handwriting, one- and two-line staves
(as in many percussion books), PDFs, and following repeat signs.

## January 2027: A drum kit and congas in the same song

One song on the album we test with has both. The drum model had never heard a
conga and wrote it as a snare, and "No drum kit" is no help there.

**A second version of the drum model** was trained a little further on drums with
percussion on top, where the right answer is only the kit. In test clips it
writes 60% fewer snare hits that nobody played, and misses about 9% of the real
ones it used to find. On the album's other songs, which seem to have no kit,
false snares fell from 41 to 211 a minute to 3 to 139.

**It's used only when percussion is ticked.** It's more cautious with soft notes: on
a funk song it found 253 of 472 ghost notes, against 411 with the first version.
Ordinary songs therefore keep the first version and don't change at all. The
price is another 1.8 MB to download, only when it's needed.

**Still tick "No drum kit" when there isn't one.** That removes every false snare.

## January 2027: The beat on live Latin recordings

We tried "Follow the band" on eight mambo songs played without a click. We
measured how neatly the hits sit on the 16ths (1 = exactly, 0 = at random).
A fixed tempo scored 0.02 to 0.19. Following the band scored 0.77 to 0.92 on
seven songs, and the bass, which the tracker never hears, lined up too.

**The eighth song started from a wrong tempo**, 2/3 of the real one, so
nothing lined up (0.09). Latin patterns are full of notes three 8ths apart,
and those make a convincing beat of their own. Now, only when nothing fits,
the app also tries 3/2, 4/3, 3/4 and 2/3 of the tempo (that song: 0.77). Songs
in triplets would look neat at a wrong tempo too, so a new tempo must also
make the music repeat every bar. The 23 MDB songs come out exactly as before.

**Percussion counts as a guide to the beat**, so songs without a drum kit can
be followed too. On a song with both, using all the hits was neater than using
the kit alone (0.89 against 0.80).

**Not checked:** nobody has compared these beats with a musician's ear. A
neat fit can't tell a beat from the 8th between beats, or where bar 1 starts.

## January 2027: Following the band, and hearing ghost notes

We compared a transcription with the published chart of a funk song, bar by
bar. (The chart and the recording are copyrighted, so neither is in this
repository, and no model was trained on them.) The kicks and backbeats were
almost perfect, yet only 1 note in 6 was in the right place on the page.

**The beat now follows the band.** The song moved between 104 and 111 BPM,
so one fixed tempo was almost 5 beats out by bar 75. `core/tempomap.js`
finds every beat from the drum hits. It tries all ways of placing the beats
and keeps the one where beats, 8ths and 16ths land on the most hits without
the tempo jumping around. On this song every bar line came out within 0.03
of a beat. It's only used when a fixed tempo really drifts away: none of the
23 steady songs of MDB Drums switched over, so those work as before.

**Ghost notes come from repetition.** The model felt them, but too faintly
to trust in any single bar: it found 98 of 472. Grooves repeat, so
`ghosts.js` averages what it felt across similar bars. That finds 401. The
price is that it writes the groove's ghost notes even in a bar where one was
left out (about 1 in 8 of the added notes was wrong), so they can be
switched off with one tap. It's skipped for ride-led and triplet songs, because in
jazz the soft notes are different in every bar. One swing song in the test
set still got about 60 wrong ones.

**The result:** the right drum in the right place on the page went from 17%
to 90% (F-measure). The settings were chosen on this one song, so expect
less on others.

**Not mistakes, probably:** the app hears rimshots on some backbeats and a
closing hi-hat after open ones. The chart doesn't write them, but they may
well be on the recording.

## January 2027: Trying the Latin listener on a real album

We tested on a mambo album. It has no answer key, so we
estimated one from the sound: congas and bongos ring at a steady pitch, so a
jump in just that pitch is almost certainly that drum. The music itself is
not in this repository, and no model was trained on it.

**"No drum kit in this song."** The drum model has never heard a conga, so
it wrote 41 to 216 snare hits a minute on these songs. Skipping it is the
honest fix, and makes it faster too.

**Bongos are looked for above the congas.** They often hit together, the
conga is louder, and its pitch was being taken for a low bongo.

**We retrained on stems, and didn't use the result.** A model trained on
percussion that had been through the stem splitter scored the same within
about one point, so the published model stayed.

**Crowded bars now widen and scroll** instead of being cut off.

**Still open then: the beat** (since solved, see above). The app assumed one tempo per song. This band
plays without a click, and a fixed grid slips by 1.4 to 4.6 beats within
each song, so notes land in the wrong place on the page even when heard
correctly.

## December 2026: Listening for Latin percussion, second try

**You tick which Latin instruments a song has.** The listener learned from
computer-assembled music, because we found no free annotated recordings of
the real thing, and it imagines instruments that aren't there. Reporting
only the ticked ones, and listening a bit more sensitively for those, took
its score from 0.63 to 0.71 on test music.

**High or low conga is decided by comparing, not by pitch alone.** One
player's low conga can be tuned like another's high one, so the first
version took every low conga for a high one. Now the app sorts all the
conga hits in a song by pitch; if they form two clear groups, those are the
two drums. Same for bongos and timbales.

## December 2026: Hearing 13 drums, and Latin percussion sounds

**Two models are better than one.** ADTOF only knows five broad sounds.
No ready-made model with more drums was small enough for a phone, so we
trained ADTOF further on E-GMD, 24 hours of a Roland TD-17 with exact MIDI,
then on MDB Drums, 23 real recordings annotated by hand. The new model is
good at WHICH drum; the original is still steadier on WHEN, especially for
cymbals. So both run and their answers are mixed, 60/40. On real drums the
right drum at the right time went from 68% to 86% (F-measure); on TD-17
recordings from 67% to 91%. Full results and the training scripts are in
`tools/train/`.

**One drum per family at a time.** Open, closed and pedal hi-hat can't
sound at once, so only the likeliest is kept; same for the snare family,
the toms, and ride/ride bell. Otherwise one hit often appeared twice.
The cost: two toms hit together come out as one.

**Ghost notes use two clues,** the model's guess at hardness and the plain
loudness, because together they beat either alone. Ghosts are only marked
on the snare and hand drums; on hi-hat it cluttered the page.

**Latin percussion can be played and written, but not heard yet.** We
trained a listener for it on computer-assembled music, because we found no
free annotated recordings of the real thing. It failed a simple test: it
missed every clave and took low congas for high ones. So it's switched off
(`LATIN_READY` in `drumedit.js`) and its model isn't published. When it is
on, it will be a tick box per song, because it imagines percussion in songs
that have none.

**Percussion sounds are recordings** (FluidR3 GM, MIT license), unlike the
synthesized kits: slaps and scrapes are too hard to fake. 0.4 MB in all.

**Percussion gets its own staff with a key,** and a short code under each
note. There's no single standard for placing all these instruments, so the
page explains itself rather than assuming one. The line choices are ours.

**Side stick is now a plain x on the snare's space, rimshot a slashed
notehead,** the usual percussion key. (Side stick was a circled x, which
the rudiments use for a backstick.)

**MIDI:** percussion uses the General MIDI notes. The timbale shell has
none, so it's saved as side stick (37).

## December 2026: Sounds section and custom kits

**A kit is a recipe, with two adjustments per sound.** Every kit is fully
modular: any sound can come from any built-in kit or from a file. Beyond
swapping there's only pitch and volume. Those fix most "almost right"
sounds; EQ, compression and layering belong in a DAW, and the result can
be loaded here as a file. Only differences from the starting kit are
stored, so a kit is small, never lacks a sound, and keeps up when built-in
sounds improve.

**Built-in kits can be hidden, not changed or deleted.** "Customize" makes
a copy, so there's always an original to go back to.

**Pitch on built-in sounds changes the synthesis**, not a recording: every
frequency is multiplied, so a lower snare keeps its length. On your own
files it's playback speed, as in a simple sampler, so lower is also longer.

**One file = a .zip** with `kit.json` and WAV files. Any computer can open
it, and most free sample packs are .zips too, so one importer does both.
File names suggest which file is which drum; you check before it's made.

**Files are trimmed and levelled when loaded.** Silence before the hit
would make a drum late against the click, and packs are recorded at very
different levels.

**Ableton's packs can't be read directly.** .alp files install only
through Live, and Live's own AIFF files can be encrypted (codec "able").
Decoders exist, but getting around that protection isn't something the
Toolkit should do. Exporting from Live as WAV works.
Sources: https://help.ableton.com/hc/en-us/articles/115001930644 and
https://ffmpeg.org/pipermail/ffmpeg-devel/2019-September/250568.html

## December 2026: MusicBrainz ranks album versions first; Spotify sign-in removed

**Why lookups showed live versions.** In MusicBrainz every performance is
its own recording (studio take, each concert, each radio session), and
for many songs the live ones outnumber the album one. Each recording lists
the releases it's on, with their type (Album, Single, EP, plus Live or
Compilation) and status (official or bootleg). The lookup now asks for 50
results and ranks them: studio album versions first, then singles/EPs,
compilations, live and unofficial ones, oldest first within each, with a
label on each result and a switch for plain "oldest first". For each
recording, the album shown is its best release of that kind.

**"Fill details from Spotify" removed.** It needed a Spotify developer app
and sign-in for details MusicBrainz gives with no setup, so it wasn't
worth it. What stays from Spotify needs no setup: the link's cover art and
title (oEmbed), the player, and the Open/Find buttons. (The removed code
used Authorization Code with PKCE and no scopes, and the single-track
endpoint; it's in the git history, commit "Songs: details from Spotify",
if ever wanted.)

## December 2026: Drum transcription and Editing mode

**ADTOF, converted ourselves.** ADTOF is the state of the art for open
drum transcription (five classes: kick, snare, toms, hi-hat, cymbals).
Its PyTorch port's weights are read directly (no PyTorch needed) and
written out as ONNX by `tools/build_adtof_onnx.py`, with a plain numpy
copy of the network to check against. Two subtleties, both checked
against the port's own test transcription (136/136 notes): its pooling
pads with zeros (ONNX Runtime's optimiser would quietly turn a Pad+MaxPool
into −∞ padding, so the edge columns are handled with a Max instead), and
its spectrogram uses a symmetric Hann window and centred frames.

**Two model files.** The convolution layers only see a few 10 ms frames
around each moment, so they run on 10-second pieces (exactly the same
result, much less memory on a phone). The bidirectional GRU layers need the
whole song at once; running the whole model in pieces changed the
transcription (checked: 133/136), so it isn't done.

**Snapped per beat, keeping where each hit was heard.** Each beat chooses
16ths, triplets, 16th triplets or 32nds by best fit with a small bias to
the simpler ones. Every note keeps its heard position, so changing a
beat's feel re-snaps it properly, and a later change of the song's BPM or
beat 1 re-snaps the whole transcription. Loudness relative to each sound's
median gives accents and ghost notes; tom hits are split into high, mid
and floor by their strongest low band.

**Durations.** For drums, written length is the gap to the next hit, so
"wrong durations" are really misplaced notes or a wrong feel: fixed by
moving notes and changing feels. Cymbals (and the open hi-hat) are the
exception: they can be choked, so they get a "ring" length (drag the end
of the line in the grid, or pick it), which playback obeys and the
notation marks as "choke"; not set = let it ring.

**Editing mode is a grid, the notation stays the view.** A drum-machine
style grid (rows = sounds, columns = steps, each beat split by its feel)
is the quickest way to select, add and move hits on a phone or computer.
Selection by tap, by dragging a box, by tapping notes in the notation,
or "all of one sound" in the song / loop / visible bars covers the "it
mislabelled this hit throughout the song" case in one step. "Change to"
lists every sound, and they play in the current kit, so new sounds were
added to all four kits (three toms, open/pedal hi-hat, ride bell, side
stick, splash, china). Every edit is undoable (100 steps).

**Plays on the shared clock** (`scorelayer.js`), so it follows the song at
any speed and through loops; cymbal chokes are per-hit gain cut-offs.

**MIDI**: type 0, General MIDI drum notes matching the TD-17's default note
map, tempo and time signature included, time 0 = start of the recording.

## December 2026: Song details from Spotify, BPM in the details

**MusicBrainz turns many browser lookups away** (503: about one request
per second per internet address, shared on mobile data, plus overload at
peak times). Lookups now retry a few times, further apart each time, and
point to the MusicBrainz website as a fallback, but Spotify is the main
source now (but see the next entry above: MusicBrainz again).

**Spotify in two levels.** (1) Its public link preview ("oEmbed") gives
title and cover art with no setup, as soon as a link is pasted. (2) Full
details (artist, album, year, length) come from the Web API's single-track
endpoint, which needs a signed-in app. Since February 2026 Spotify's
Development Mode requires the app owner to have Premium, allows one app
and a handful of users: fine for a personal tool. The user creates the
app once and pastes its Client ID.

**Sign-in uses Authorization Code with PKCE and no scopes.** No secret in
the page (it's public on GitHub), nothing about the account can be read,
tokens stay in this browser only (not in backups), refresh happens
silently, and "Disconnect" forgets them. The return from Spotify lands on
the page's address with ?code=…; main.js finishes the sign-in before
showing any screen, then tidies the address.

**BPM is also a details field** (with where it came from: entered, tapped
or detected), so a known tempo can be typed without opening the player.

## December 2026: Song library and Stem lab

**Audio lives in IndexedDB, song details in the normal data.** Songs'
details (title, BPM, sections, links, notes) are small and belong in the
backup file. Audio and stems are tens of MB each, so they go into the
browser's database for binary data (`core/media.js`) and stay on the
device. Stems are stored as 16-bit samples: half the space of the
browser's 32-bit format, no audible difference. The app asks the browser
to keep this storage ("persist") so it isn't cleared when space runs low.

**Stem separation runs in the browser, in a worker.** Demucs v4 (Meta's
HTDemucs, MIT) through ONNX Runtime Web, using the graphics chip (WebGPU)
where available and the processor otherwise. The demucs-web library
handles cutting the song into overlapping pieces and blending them back.
It runs in a Web Worker so the page stays usable. The ~181 MB model is
downloaded from Hugging Face once and kept in the browser's cache; its
address is one constant (`MODEL_URL`), and a `modelUrl` setting can point
elsewhere (a self-hosted copy, or a test model). Multi-threading would
need server headers GitHub Pages can't send, so the processor path is
single-threaded: slow on a phone, which the screen says plainly. The
future Hub can do this much faster on the computer.

**One time-stretcher for all stems.** Signalsmith Stretch (MIT) changes
speed without changing pitch. All stems go through one multi-channel
stretcher so they can never drift apart; a channel splitter then gives
each stem its own volume. Mute/solo/drumless only change volumes, so they
are instant.

**The click is locked to the song through the shared clock.** With BPM
and first beat known, each moment of the song has a beat number. Play
tells the transport "at this audio time we're at beat X, at BPM × speed"
(`transport.align`, with an exact-tempo option so 141.7 × 0.85 isn't
rounded). Loops that are a whole number of beats only renumber the beats
(`transport.relabel`), so clicks never stutter at the repeat; other loops
re-align at each repeat. The bar's tempo +/− changes the song's speed,
and stopping the bar stops the song: one clock, one set of controls.
Tested: zero beat difference after play, speed changes, seeking and
through loop repeats.

**Tempo detection is our own** (`core/bpm.js`): onset strength from
spectral flux, autocorrelation with a gentle preference for ~120 BPM, a
check of related tempos (½, ⅔, 3⁄2, 2×), then a fine search of tempo and
phase on the beat grid. Kick energy picks beat 1. It uses the drums stem
when there is one. Half/double mistakes happen (as in all such tools), so
÷2 / ×2, tapping and nudging are right there, and the click makes a wrong
answer obvious. Spotify stopped giving apps tempo data in 2024.

**Spotify: embed plus links.** The official embed plays full songs only on
a desktop browser logged in to Premium, and only previews on phones;
apps can't get Spotify's audio for stems or speed changes at all. So
Spotify is for listening; the Stem lab uses your own audio files.

**Details from MusicBrainz** (free, open, no key): the source is linked on
the song, and anything you type yourself is marked as yours.

**Big runtime files aren't in the offline bundle.** ONNX Runtime's ~30 MB
WebAssembly file is only fetched on the first split (then kept by the
service worker), so installing the app stays light.

## December 2026: Hosting on GitHub Pages, offline support

**GitHub Pages, from the repository's main branch.** Free, https (needed
for installing, offline support and, later, MIDI), and no build step:
the files in the repository are the site.

**Network first, stored copy as backup.** The service worker fetches the
newest files when online (so updates just appear) and falls back to its
stored copy offline or when the network takes over 3 seconds. A
"cache first" strategy would load a touch faster but needs an update
prompt; with a small app the simpler rule wins.

**The file list is written by a Python script** (`tools/update_sw.py`), so
nobody has to keep it in sync by hand, and it's a small, readable example
of Python doing a chore.

**PNG icons added** (192, 512 and a "maskable" one with padding) because
Android needs them to offer installing; the SVG stays for browser tabs.

## December 2026: Sound settings panel

"More" is now "Sound settings". "Volume" used to turn down everything,
click included; it's now "Kit volume" and only affects the drum sounds
(a separate kitBus next to the clickBus), so the two sliders are truly
independent. The tempo slider shows its value in BPM. On narrow phones
the button wraps onto two lines so the tempo controls keep their size.

## December 2026: Smoother foot diagram, drum kits

**The foot diagram blends between poses instead of jumping.**
Each pose is now a few numbers (board angle, where the ball of the foot
sits along the board, heel tilt, hover height, beater position). Each foot
gets a timeline of keyframes (its notes plus a lift or rebound in
between), and every screen frame blends the two nearest ones, so the foot
arrives at each pose exactly on its note. Blending "position along the
board" rather than screen coordinates keeps the foot from passing through
the board mid-move. The side view now shows both feet, so you can follow
each one instead of one picture flipping between them.

**Pose descriptions are a fixed list with a highlight.**
Changing text made the steps below it jump; now every description is
always there and only the highlight moves.

**One drum kit for the whole app, like the click sound.**
Metal (default), Rock, 808 and Basic. Set in the bottom bar's More panel
or next to Play in Techniques; both change the same setting. A per-
technique kit would mean hidden choices to keep track of. Switching while
playing swaps the sounds without restarting. Rudiments keep the practice
snare sound.

**Kits are synthesised, not samples.** No sample files to license or
download, and it works offline. The 808 is rebuilt the way the machine
made its sounds (sine kick with a pitch drop, two tones plus noise for
the snare, six square waves for the metal). Later, with the kit
connected over MIDI on the computer, the Toolkit can play grooves through
the TD-17's own kits instead.

## December 2026: Foot techniques

**A foot diagram instead of more text.**
Foot technique is about position and motion, which notation can't show.
Variants can now carry `foot: { view, poses }` and `steps`; feet.js draws
the pedals from above (for the swivel, where the heel swings around the
ball of the foot) or from the side (heel-up, heel-toe, slide). The pose
follows the note being played, and when stopped the diagram previews the
motion slowly. Poses cycle per foot, so RLRL swivel shows right-in,
left-in, right-out, left-out.

**Setup goes in a fold-out above the variants**, since it applies to all
of them and is read once rather than every session.

**The kick-note gap is shown in milliseconds.**
On the TD-17 one kick pad hears both beaters, and its Mask Time ignores a
hit that comes too soon after the last one. Showing the gap at the
current tempo makes it easy to check against that setting when fast
doubles seem to disappear.

## December 2026: Techniques and Rhythm Lab

**Kit patterns are written as grids, not in the rudiment language.**
A rudiment is one line of strokes; a groove is several instruments at
once. `core/kit.js` reads one text line per instrument ("x" hit, "X"
accent, "g" ghost, "." rest), which is also exactly what the tap-to-fill
editor produces, so suggested and custom techniques share one format.

**Speed ladders instead of a single target.**
Fast techniques like blast beats improve in steps. Each variant has rungs
(e.g. 100 → 220 by 10). A rung counts as cleared only from a session
logged Clean or Effortless, the same rule as the progress chart.

**Sources are listed per technique and per variant**, with search links
(YouTube, web) built from the variant name so "find more" never depends
on a link going stale.

**The Rhythm Lab's B layer replaces the click.**
In A:B, B is the beat and follows the tempo in the bottom bar (one B
note per quarter note); A is spread evenly over the same span. Playing
the normal click on top would add a third layer, so the metronome click
is muted while the Lab plays and comes back when it stops. Each layer
picks its own sound from the click sounds.

**The counting grid uses the least common multiple.**
3:2 is counted in 6, 5:4 in 20. That's the standard way to learn a
polyrhythm by counting; above about 20 slices it's easier to feel than
count, which is why the circle view is there too.

**Shared practice pieces moved into `core/practice.js`.**
Rudiments, Techniques and the Rhythm Lab all need "play with count-in"
and "log this session"; one copy means one place to fix.

## December 2026: Click sounds

**Seven click sounds, one global choice.**
Electronic beep, metronome tick (with a bell on beat 1, like a wind-up
metronome), wood block, clave, cowbell, hi-hat and side stick. All
synthesized, so no files to load. Each keeps the same three levels
(beat 1, beat, subdivision) so the bar is always easy to follow.

**Loudness matched by measurement.**
Each sound's level was measured and scaled so switching doesn't jump in
volume. Click volume still sets the overall level.

## December 2026: Vic Firth hybrid rudiments

**All 52 hybrids, transcribed from Vic Firth's notation images.**
The lessons show notation only as pictures, so each was read by eye and
written in the pattern language. Entries that need checking carry a
`check` note, shown in red on the screen and marked "?" in the list.

**New notation features they needed.**
Quintuplets (`q`), backsticks (`b`, circled-X notehead), sweeps (`s`,
triangle notehead) and the malf (`m`, grace note after the stroke).
Backstick and sweep get their own sounds (a woody click, a swish).

**"Lead with left" for every rudiment.**
Many lessons show a second sticking row for the left hand. Rather than
storing both, the Toolkit swaps R and L on request.

## December 2026: Buzz roll sound and a limiter

**Buzz strokes are one continuous sound, not many bursts.**
The first version stacked up to eight separate noise bursts per buzz
stroke. They overlapped and summed past full volume, which clipped
(the harsh sound you heard). Now each buzz stroke is a soft stick
attack plus one stretch of filtered noise whose volume wobbles 25-35
times a second, like bounces settling, and lasts until the next stroke.

**A limiter on the master output.**
Anything that piles up (fast rolls, flams on accents, the click on top)
is turned down smoothly instead of distorting. Measured after the change:
no clipped samples on any rudiment up to 200 BPM.

## December 2026: Light version, first build

**Browser-only first, the Hub later.**
Everything in this version works in Firefox on Windows 11 and on the
Galaxy S24, with no server. The Python Hub (sync, stem separation,
scanner) comes later and plugs into the same modules.

**One clock for everything (`transport.js`).**
The metronome and the rudiment player schedule sounds on the same audio
clock, so they can't drift apart, and the tempo in the bottom bar is the
tempo everything plays at. This is how DAWs like Ableton work too.

**Schedule ahead, don't "play now".**
JavaScript timers can fire tens of milliseconds late. Instead, a timer
wakes every 25 ms and books the next 120 ms of notes at exact times on
the audio clock. Timing stays sample-accurate even if the page is busy.

**Tempo is stored in quarter notes, shown in the meter's beat.**
6/8 shows a dotted-quarter tempo (as books print it); 3/8, 5/8 and 7/8
show eighth notes. Internally everything is quarter notes, so the
practice log can compare tempos across meters.

**A text pattern language (`notation.js`).**
`R>/16 L/16 R/16 R/16` is a paradiddle. It's short enough to type and
check by eye, and the scanner will turn photos into this same text. All
future sections (techniques, songs) reuse it, so they get notation,
playback and (later) MIDI scoring for free.

**Notes vs strokes.**
What's written (a diddled 16th) and what you play (two strokes) are kept
separate. Playback uses strokes. Later, MIDI scoring will compare your
hits to strokes, so a 5-stroke roll really is checked for five hits.

**Roll rhythms follow your W5PR-Drums roll chart.**
PAS defines stroke patterns but not one fixed rhythm. Matching the book
you practice from avoids two conflicting versions of the same roll.

**Buzz strokes are shown with three slashes.**
Some books use a "z" on the stem instead. Three slashes is the most
common notation and VexFlow supports it directly.

**Synth drum sounds.**
No sample files means a small app that works offline. When the kit
connection arrives, exercises could also play on the TD-17's own sounds.

**Notation on white "paper" in dark mode too.**
Sheet music is printed black on white in your books, and VexFlow draws
black; a white card reads like the page you compare it with.

**Data in localStorage, with backups that can be undone.**
Simple and available everywhere. Importing a backup keeps the previous
data so it can be restored, following your rule: save a copy before
anything is replaced. Audio files (Stem lab) will need IndexedDB later.

**"Clean" means rated Clean or Effortless.**
The progress line only uses those sessions, so the chart shows the
fastest tempo you could play well, not the fastest you attempted.
