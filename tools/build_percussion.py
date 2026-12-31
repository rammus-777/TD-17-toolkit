"""
build_percussion.py - make the Latin percussion sounds in sounds/percussion/
============================================================================

The Toolkit's congas, bongos, timbales and so on are recordings from the
FluidR3 General MIDI sound bank (Frank Wen, MIT license). A sound bank is one
big file holding hundreds of instruments; this script plays each percussion
sound we want, once, and saves it as its own small FLAC file.

You only need this if you want to change the sounds. To run it:

    pip install numpy soundfile tinysoundfont
    python tools/build_percussion.py path/to/FluidR3_GM.sf2

(On Debian or Ubuntu the sound bank is in the package "fluid-soundfont-gm".)
"""

import sys
from pathlib import Path

import numpy as np              # arithmetic on long lists of numbers (audio is one)
import soundfile as sf          # writes audio files
import tinysoundfont            # plays notes from a sound bank

RATE = 44100                    # samples per second, the same as a CD
OUT = Path(__file__).resolve().parent.parent / "sounds" / "percussion"

# Our name -> the General MIDI drum note. General MIDI is the standard that
# says "note 63 on the drum channel is an open high conga".
SOUNDS = {
    "congaSlap": 62, "congaHigh": 63, "congaLow": 64,
    "bongoHigh": 60, "bongoLow": 61, "timbaleHigh": 65, "timbaleLow": 66,
    "cowbell": 56, "agogoHigh": 67, "agogoLow": 68, "cabasa": 69, "maracas": 70,
    "guiroShort": 73, "guiroLong": 74, "claves": 75,
    "woodblockHigh": 76, "woodblockLow": 77, "tambourine": 54, "vibraslap": 58,
    "triangleMute": 80, "triangle": 81, "shaker": 82,
}


def play(synth, bank, note):
    """One hit of a sound, as a list of samples between -1 and 1."""
    synth.program_select(9, bank, 128, 0, True)      # channel 9 = drums, bank 128 = drum kits
    synth.noteon(9, note, 120)                       # 120 = a firm hit (the most is 127)
    raw = bytes(synth.generate(int(1.5 * RATE)))
    audio = np.frombuffer(raw, np.float32).reshape(-1, 2).mean(axis=1).copy()   # stereo -> mono
    synth.sounds_off(9)
    synth.generate(RATE // 10)                       # let the sound bank go quiet
    return audio


def trim(audio):
    """Cut the silence off both ends, so the hit starts exactly on time."""
    start = max(0, int(np.argmax(np.abs(audio) > np.abs(audio).max() * 0.03)) - 20)
    audio = audio[start:]
    loud = np.sqrt(np.convolve(audio ** 2, np.ones(441) / 441, "same"))   # loudness over 10 ms
    end = np.where(loud > loud.max() * 0.004)[0][-1] + 441                # -48 dB: inaudible after this
    audio = audio[: min(end, int(1.4 * RATE))]
    fade = min(len(audio) // 3, 2205)                # fade the end out, so it doesn't click
    audio[-fade:] *= np.linspace(1, 0, fade)
    return audio / (np.abs(audio).max() * 1.05)      # same peak level for every sound


def main():
    synth = tinysoundfont.Synth(samplerate=RATE, gain=0)
    bank = synth.sfload(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for name, note in SOUNDS.items():
        audio = trim(play(synth, bank, note))
        sf.write(OUT / f"{name}.flac", audio, RATE, subtype="PCM_16")
        print(f"{name}: {len(audio) / RATE:.2f} s")


if __name__ == "__main__":
    main()
