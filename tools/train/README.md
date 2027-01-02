# How the Toolkit's drum listeners were trained

The app hears drums with small neural networks (in `models/`):

| Files | Hears | Made by |
|---|---|---|
| `adtof-*.onnx` | 5 broad sounds | the ADTOF authors; converted by `tools/build_adtof_onnx.py` |
| `drums-*.onnx` | 13 drums, and how hard each was hit | the scripts here |
| `drums-perc-*.onnx` | the same 13 drums, in songs that also have percussion | the scripts here |
| `latin-*.onnx` | 16 Latin percussion sounds (experimental) | the scripts here |

You never need these scripts to use the app. They're kept so the models can be
rebuilt or improved. They're working scripts, denser than the rest of the
Toolkit's code; each one starts with a plain explanation.

## The idea in a few sentences

A model isn't given rules like "a conga is 290 Hz". It's shown thousands of
examples: a picture of the sound, and the right answer. Each time it guesses,
its numbers are nudged so the next guess is a little less wrong. After enough
examples it has worked out its own rules, which use the attack, the way the
sound fades, and the mix of frequencies together. So what it can hear depends
on what examples it was shown.

## The steps

Run in this folder, in order. Needs Python with numpy, scipy, torch, soundfile,
mido, onnx, onnxruntime (and tinysoundfont for the Latin part), about 25 GB of
disk, and about 3 hours on a 4-core computer. Get `ADTOF-pytorch`, `MDB Drums`
and (for Latin) `VCSL` from GitHub into this folder first.

1. `1_download.py`, `2_prepare.py`: TD-17 recordings with exact MIDI (E-GMD)
2. `prepare_mdb.py`: real drums annotated by hand (MDB Drums)
3. `3_train_drums.py`: learn the 13 drums from the TD-17 recordings
4. `4_train_real.py`: adapt to real drums
5. `5_evaluate.py`: the fair test
6. `sfr.py`, `6_latin_data.py`, `7_train_latin.py`: the Latin percussion listener
7. `latin_mix.py`, `8_mix_data.py`, `9_train_mixed.py`: teach the drum model to ignore percussion
8. `export_onnx.py`: make the files for the browser

## Results

Share of hits right (the "F-measure": it counts both missed and extra hits).
"Right drum" means the right one of the 13 at the right time, within 50 ms.

| | Before | Now |
|---|---|---|
| Real drums, right drum | 0.68 | 0.86 |
| Real drums, 5 broad groups | 0.85 | 0.90 |
| Real drums with some of the band leaking in, right drum | 0.67 | 0.83 |
| TD-17 recordings, right drum | 0.67 | 0.91 |

The real-drum rows are the 23 MDB recordings, each tested with a model that
hadn't trained on it. They come from one production series, so other songs may
do worse. Two choices (the 60/40 mix of the models, and trusting the ride bell
less) were made on these same recordings, so the scores are slightly generous.
"Before" counts ADTOF's five sounds the way the old app labeled them (every
cymbal a crash, every tom a mid tom).

With drums stems made by the app's own stem splitter from full mixes (16 of the
23 songs, mostly the shorter ones, again with models that hadn't trained on them):

| Same 16 songs, right drum | Before | Now |
|---|---|---|
| Drums stem split from the song | 0.80 | 0.86 |
| Clean drum recording | 0.80 | 0.90 |
| Whole song, not split | 0.77 | 0.82 |

Still weak on real drums: which tom it was, the ride bell, and pedal hi-hat.
Splash and china aren't separate sounds in the training data, so they come out
as crash.

## Latin percussion results

On computer-assembled band music, using a sound bank it had never heard:

| | First version | Now | Now, with the song's instruments ticked |
|---|---|---|---|
| Right sound | 0.52 | 0.63 | 0.71 |
| Right instrument (ignoring which drum of a pair) | 0.61 | 0.71 | 0.80 |

The first version is measured on 80 of the 160 test clips. The first two columns
use a threshold of 0.4, the last uses the app's 0.3. That threshold and the rules
for telling high from low were chosen on this same music; on the 40 clips held back
from choosing the high/low rules, the last column is 0.71 and 0.81.

The app's threshold has since moved to 0.2; see the next section. Weakest: triangle, guiro, low
bongo and agogo bells. On drum kits with no percussion it imagines about 39 hits a
minute if everything is ticked, mostly high bongo and cowbell, which is why the app
asks you to tick only what the song has.

What made the difference: practice clips where the instruments play their usual
salsa parts together (round 2 in `6_latin_data.py`), and choosing high or low by
comparing the hits within a song (`settlePairs` in `transcribe-core.js`).

### On a real album, and on split stems

Tested in January 2027 on eight songs by a live mambo band, split with the app's
own stem splitter. No one has written down the right answers, so these compare the
app with an estimate made from each drum's steady pitch (about 7,400 hits in seven
songs; the eighth was too unclear). Treat them as a guide, not a grade.

| Agreement with the estimate | Before | Now |
|---|---|---|
| High conga | 0.57 | 0.63 |
| Low conga | 0.51 | 0.53 |
| High bongo | 0.56 | 0.67 |
| Low bongo | 0.21 | 0.45 |
| All four | 0.47 | 0.58 |

With known answers (recorded percussion mixed into the same band's music, then
split; 80 clips): right sound 0.65 before, 0.67 now; right instrument 0.74, now
0.76. The change is the threshold (0.3 to 0.2) and looking for bongos only above
the congas' pitch. The threshold was chosen on these same tests; the bongo rule was
chosen on four songs and then held up on three others (low bongo 0.20 to 0.47).

A third round of training, on 560 clips put through the stem splitter, scored
within about 0.01 of the current model, so it isn't used.

## Drum kit and percussion together

The drum model had never heard a conga, so it wrote congas, bongos and timbales down as
snare hits. `drums-perc` is the same model trained for a few more minutes on drum
recordings with percussion laid on top, where the right answer is the kit alone.

Tested on 132 clips (TD-17 grooves it never trained on, percussion from a sound
bank it never heard, and the other instruments of a real band), put through
the app's stem splitter:

| | Before | Now |
|---|---|---|
| Snare hits written that nobody played | 936 | 371 |
| Real snare hits found, of 2,205 | 1,121 | 1,016 |
| All kit hits written that were right | 0.63 | 0.78 |
| All kit hits found | 0.41 | 0.40 |

Many of the missed hits are ghost notes, or kits mixed very quietly.

On a live mambo album, seven songs seem to have no drum kit, so any snare there is probably
a mistake: 41 to 211 a minute before, 3 to 139 now. On the song that does have a kit,
216 before and 194 now.

On the 23 MDB songs (no percussion added, each tested with a model that hadn't trained on
it) it scores about the same: right drum 0.87 both on clean drums, 0.76 before and 0.77
now on whole songs, and 0.86 before and 0.87 now on 16 split stems. But on a funk
song with a published chart it heard fewer ghost notes (253 of 472 against 411), so the
app uses it only when percussion is ticked.
