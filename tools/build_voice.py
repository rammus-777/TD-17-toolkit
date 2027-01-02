"""
build_voice.py - make the spoken sticking words in sounds/voice/
================================================================

The Rudiments screen can say each stroke out loud: "right", "left", "right flam" ...
This script makes those words with Kokoro, a small text-to-speech model that runs on
your own computer (Apache 2.0 license, so its output can be used in this app):

    https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX

You only need this to change the voice or add a word. To run it (ffmpeg must be installed):

    pip install numpy onnxruntime soundfile
    (download onnx/model_fp16.onnx, tokenizer.json and voices/af_heart.bin from the page
     above into one folder, keeping the subfolders)
    python tools/build_voice.py that_folder

WHY RECORDED WORDS, AND NOT THE BROWSER'S OWN VOICE
Browsers can read text aloud, but you can't tell them exactly WHEN: the word starts
somewhere between a tenth and half a second later. Sound files are played by
the same clock as the drums, so a word lands on its stroke.

WHY EVERY WORD COMES IN SEVERAL LENGTHS
At a slow tempo "right" can take its time. In fast 16ths there's only about 0.15 seconds for it.
So each word is squeezed to a few lengths, and the app picks the longest one that
fits before the next stroke.

WHY WE MEASURE THE VOWEL
Say "right" on a beat, and the "r" comes a little before the beat: what we feel as the
moment of the word is where the vowel starts. So we look for that spot and
the app starts the word that much early.
"""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np                  # arithmetic on long lists of numbers (audio is one)
import onnxruntime                  # runs the speech model
import soundfile as sf              # reads and writes audio files

OUT = Path(__file__).resolve().parent.parent / "sounds" / "voice"
VOICE = "af_heart"                  # the voice its makers rate highest
MODEL_RATE = 24000                  # samples per second the model makes
RATE = 48000                        # samples per second in our files (Opus always uses this)
SPEED = 1.3                         # how briskly the model speaks: clipped words suit a drum exercise
GAP = 0.05                          # silence between two versions in a file, in seconds
MAX_LEAD = 0.07                     # the app only looks 0.1 s ahead, so a word can't start much earlier than this
LOUDNESS = 0.16                     # every clip gets the same average level (RMS), so none stands out

# The sounds of each word in the phonetic alphabet, which is what the model reads.
HANDS = {"right": "ɹˈIt", "left": "lˈɛft"}
# What can follow the hand. The names of the files use the same words.
KINDS = {"flam": "flˈæm", "drag": "dɹˈæɡ", "buzz": "bˈʌz", "malf": "mˈælf", "backstick": "bˈækstˌɪk", "sweep": "swˈip"}

# The lengths we make, in seconds, from relaxed to hurried.
WORD_LENGTHS = [0.32, 0.22, 0.15, 0.12]
PHRASE_LENGTHS = [0.56, 0.38, 0.24]
BACKSTICK_LENGTHS = PHRASE_LENGTHS[:2]   # three syllables in 0.24 s can't be understood


def speak(session, letters, style, phonemes):
    """Ask the model for one word. Returns the sound with the silence cut off both ends."""
    ids = [letters[c] for c in phonemes + "."]
    sound = session.run(None, {
        "input_ids": np.array([[0] + ids + [0]]),           # 0 marks the start and the end
        "style": style[len(ids)],                            # the voice, in the version for this text length
        "speed": np.array([SPEED], np.float32),
    })[0].ravel()
    loud = np.where(np.abs(sound) > 0.03 * np.abs(sound).max())[0]
    return sound[loud[0]:loud[-1]]


def squeeze(sound, seconds):
    """Make a sound last exactly this long without changing its pitch (ffmpeg's rubberband does the work)."""
    tempo = len(sound) / MODEL_RATE / seconds
    done = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(MODEL_RATE), "-ac", "1", "-i", "-",
         "-af", f"apad=pad_dur=0.2,rubberband=tempo={tempo}:transients=crisp,aresample={RATE}", "-f", "f32le", "-"],
        input=sound.astype(np.float32).tobytes(), capture_output=True, check=True)
    out = np.frombuffer(done.stdout, np.float32)[:int(seconds * RATE)].copy()
    out *= LOUDNESS / np.sqrt(np.mean(out ** 2))
    fade = int(0.008 * RATE)                                # a very short fade, so the end doesn't click
    out[-fade:] *= np.linspace(1, 0, fade)
    return np.tanh(out)                                     # rounds off the few peaks that stick out


def vowel_start(sound):
    """Seconds until the vowel of the first word (the hand).

    "R" and "L" are already fairly loud, so loudness alone doesn't show where the vowel starts. But
    they're dark sounds: a vowel is the first thing with plenty of energy between 600 and 3000 Hz.
    So we keep only those pitches, and look for the moment they reach 60% of their top."""
    spectrum = np.fft.rfft(sound)                           # splits the sound into its pitches ...
    pitch = np.fft.rfftfreq(len(sound), 1 / RATE)
    spectrum[(pitch < 600) | (pitch > 3000)] = 0            # ... removes the ones we don't want ...
    middle = np.fft.irfft(spectrum, len(sound))             # ... and puts it back together
    step = int(0.005 * RATE)
    level = np.array([np.sqrt(np.mean(middle[i:i + 2 * step] ** 2)) for i in range(0, len(middle) - 2 * step, step)])
    first = level[:len(level) // 2]                         # the hand comes first, so its vowel is in the first half
    return min(MAX_LEAD, float(np.argmax(first > 0.6 * first.max()) * step / RATE))


def main():
    folder = Path(sys.argv[1])
    letters = json.loads((folder / "tokenizer.json").read_text(encoding="utf-8"))["model"]["vocab"]
    session = onnxruntime.InferenceSession(str(folder / "onnx" / "model_fp16.onnx"))
    style = np.fromfile(folder / "voices" / f"{VOICE}.bin", np.float32).reshape(-1, 1, 256)
    OUT.mkdir(parents=True, exist_ok=True)

    # Every word we need: the two hands alone, and each hand with each kind of stroke.
    words = [(hand, sounds, WORD_LENGTHS) for hand, sounds in HANDS.items()]
    words += [(f"{hand}-{kind}", f"{sounds} {more}", BACKSTICK_LENGTHS if kind == "backstick" else PHRASE_LENGTHS)
              for hand, sounds in HANDS.items() for kind, more in KINDS.items()]

    table = {}
    for name, phonemes, lengths in words:
        spoken = speak(session, letters, style, phonemes)
        pieces, rows, at = [], [], 0.0
        for seconds in lengths:
            clip = squeeze(spoken, seconds)
            # One row per version: where it starts in the file, how long it is, when its vowel comes.
            rows.append([round(at, 4), round(len(clip) / RATE, 4), round(vowel_start(clip), 4)])
            pieces += [clip, np.zeros(int(GAP * RATE), np.float32)]
            at += len(clip) / RATE + GAP
        sf.write(OUT / f"{name}.ogg", np.concatenate(pieces), RATE, format="OGG", subtype="OPUS")
        table[name] = rows
        print(f"{name:16} model {len(spoken) / MODEL_RATE:.2f} s   vowel at {[r[2] for r in rows]}")
    (OUT / "hits.json").write_text(json.dumps(table, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
