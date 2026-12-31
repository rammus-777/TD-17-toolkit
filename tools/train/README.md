# How the Toolkit's drum listeners were trained

The app hears drums with small neural networks (in `models/`):

| Files | Hears | Made by |
|---|---|---|
| `adtof-*.onnx` | 5 broad sounds | the ADTOF authors; converted by `tools/build_adtof_onnx.py` |
| `drums-*.onnx` | 13 drums, and how hard each was hit | the scripts here |
| `latin-*.onnx` | 16 Latin percussion sounds (not good enough yet, so not in the app) | the scripts here |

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
7. `export_onnx.py`: make the files for the browser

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

Still weak on real drums: which tom it was, the ride bell, and pedal hi-hat.
Splash and china aren't separate sounds in the training data, so they come out
as crash.

Latin percussion, on computer-assembled music with instruments it had never
heard: right sound 0.64, right instrument (ignoring which drum of a pair) 0.78.
**It has not been tested on real Latin recordings.** On drum kits with no Latin
percussion it imagines about 13 hits a minute. And on one simple clip (claves,
congas and cowbell, nothing else) it missed every clave and most cowbells, and
took every low conga for a high one. So it's switched off in the app
(`LATIN_READY` in `js/modules/songs/drumedit.js`).
