"""
build_acoustic.py - make the recorded acoustic kit in sounds/acoustic/
======================================================================

The Acoustic kit (and the tumba, muted congas and cuica in Latin percussion) are
recordings from "Virtuosity Drums" by Versilian Studios and Karoryfer Lecolds,
released under CC0, which lets anyone reuse and share them:

    https://github.com/sfzinstruments/virtuosity_drums

The full library is 1.1 GB. This script picks 123 hits from it, mixes the
microphones, trims each hit, and packs them into one small file per drum.

You only need this if you want to change the sounds. To run it:

    pip install numpy scipy soundfile
    git clone https://github.com/sfzinstruments/virtuosity_drums
    python tools/build_acoustic.py virtuosity_drums

WHY ONE FILE PER DRUM
123 tiny files would mean 123 downloads. So all the snare hits sit one after another
in snare.ogg, and hits.json says where each one starts, like a table of contents.

WHY OGG OPUS
It's compressed, like MP3, and made for the web. The same hits would be roughly ten
times bigger uncompressed. MP3 adds a little silence at the start of a file,
which would make every drum late.
"""

import json
import re
import sys
from pathlib import Path

import numpy as np                          # arithmetic on long lists of numbers (audio is one)
import soundfile as sf                      # reads and writes audio files
from scipy.signal import resample_poly, sosfilt      # changing sample rate, and filters

RATE = 48000                                # samples per second (Opus always uses this)
SOUNDS = Path(__file__).resolve().parent.parent / "sounds"
GAP = 0.05                                  # silence between two hits in a file, in seconds
LEAD = 0.0015                               # how much we keep before the hit itself
QUALITY = 0.77                              # soundfile's setting: 0 = biggest file, 1 = smallest. 0.77 is about 128 kbit/s

# ---------------------------------------------------------------------------
# WHICH HITS
# ---------------------------------------------------------------------------
# Every drum was recorded from soft to hard, because a soft hit isn't just quieter:
# it sounds different. Here we say how many strengths to keep, and how many
# takes of each. Different takes are played in turn, so fast notes don't
# sound like a machine gun.
#
#   files      where the recordings are; {vl} is the strength, {rr} the take
#   at         the strengths we keep, from 0 (silent) to 1 (as hard as recorded)
#   takes      how many takes of each
#   ring       longest it may ring, in seconds (the end is faded out)
#   ladder     True: this drum was recorded as one long soft-to-hard ladder with a single
#              take per step, so neighboring steps serve as the different takes
KIT = {
    "kick":         dict(files="kick/{mic}_kick_snon_vl{vl}_rr{rr}", at=[.2, .45, .7, .95], takes=2, ring=1.2),
    "snare":        dict(files="snare/{mic}_snare_center_vl{vl}", at=[.12, .25, .42, .62, .8, 1], takes=2, ring=1.0, ladder=True),
    "rimshot":      dict(files="snare/{mic}_snare_rimshot_vl{vl}", at=[.3, .55, .8, 1], takes=2, ring=1.1, ladder=True),
    "sideStick":    dict(files="snare/{mic}_snare_crossstick_vl{vl}", at=[.3, .55, .8, 1], takes=2, ring=0.6, ladder=True),
    "tomHigh":      dict(files="htom/{mic}_htom_center_vl{vl}", at=[.25, .5, .75, 1], takes=2, ring=1.6, ladder=True),
    "tomFloor":     dict(files="ltom/{mic}_ltom_center_vl{vl}", at=[.25, .5, .75, 1], takes=2, ring=2.2, ladder=True),
    "tomCrossStick": dict(files="ltom/{mic}_ltom_crossstick_vl{vl}", at=[.3, .55, .8, 1], takes=2, ring=0.9, ladder=True),
    "hihat":        dict(files="hh/{mic}_hh_closed_vl{vl}_rr{rr}", at=[.2, .45, .7, .95], takes=4, ring=0.6),
    "hihatHalf":    dict(files="hh/{mic}_hh_half_vl{vl}_rr{rr}", at=[.2, .45, .7, .95], takes=2, ring=1.6),
    "hihatOpen":    dict(files="hh/{mic}_hh_open_vl{vl}_rr{rr}", at=[.2, .45, .7, .95], takes=2, ring=3.5),
    "hhfoot":       dict(files="hh/{mic}_hh_pedal_vl{vl}_rr{rr}", at=[.25, .55, .85], takes=2, ring=0.6),
    "crash":        dict(files="crash/{mic}_crash_crash_vl{vl}_rr{rr}", at=[.25, .55, .85], takes=2, ring=5),
    "ride":         dict(files="ride/{mic}_ride_ride_vl{vl}_rr{rr}", at=[.25, .55, .85], takes=3, ring=3),
    "rideBell":     dict(files="ride/{mic}_ride_bell_vl{vl}_rr{rr}", at=[.25, .55, .85], takes=2, ring=3),
    "rideCrash":    dict(files="flatride/{mic}_flatride_crash_vl{vl}", at=[.25, .5, .75, 1], takes=1, ring=5),
}
# The makers' own default mix: kick microphone + snare microphone + the two overheads.
# All of them recorded the same hit at the same moment, so they can simply be added up.
KIT_MICS = ["kickmic", "snaremic", "oh"]

PERCUSSION = {
    # Tumba: four strengths, named by loudness range. Muted conga: two strengths.
    "tumba":     dict(files=["tumba/Tumba_24_HitN_1_40", "tumba/Tumba_24_HitN_41_70", "tumba/Tumba_24_HitN_71_100", "tumba/Tumba_24_HitN_101_127"],
                      at=[.2, .45, .7, .95], takes=2, ring=0.9, mics=["close", "oh"]),
    "congaMute": dict(files=["conga/Conga_17_HitHM1_1_70", "conga/Conga_17_HitHM1_71_127"], at=[.35, .85], takes=3, ring=0.6, mics=["close", "oh"]),
    # The cuica was recorded at one strength, with one pair of microphones.
    "cuicaMute": dict(files=["cuica/Long_p7_Main_vl1"], at=[1], takes=4, ring=0.5, mics=["oh"]),
    "cuicaOpen": dict(files=["cuica/Long_p2_Main_vl1"], at=[1], takes=4, ring=1.2, mics=["oh"]),
}


# ---------------------------------------------------------------------------
# WORKING ON ONE HIT
# ---------------------------------------------------------------------------

def read(path):
    """A sound file as a table with two columns: left and right."""
    audio, rate = sf.read(path, always_2d=True)
    if rate != RATE:                        # some percussion is at 44,100: convert
        audio = resample_poly(audio, RATE // 300, rate // 300)
    return audio if audio.shape[1] == 2 else np.repeat(audio, 2, axis=1)     # mono: same on both sides


def mix(paths):
    """Add up the microphones of one hit."""
    parts = [read(p) for p in paths]
    out = np.zeros((max(len(p) for p in parts), 2))
    for p in parts:
        out[: len(p)] += p
    return out


# Our ears hear low notes as quieter than they measure. This pair of filters (called
# "K-weighting", from the broadcast standard ITU-R BS.1770) corrects for that.
K_FILTER = np.array([
    [1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, 0.73248077421585],
    [1.0, -2.0, 1.0, 1, -1.99004745483398, 0.99007225036621]])


def loudness(audio, window=0.05):
    """How loud the loudest 50 milliseconds are, roughly as an ear would judge it."""
    power = (sosfilt(K_FILTER, audio, axis=0) ** 2).mean(axis=1)
    n = min(len(power), int(window * RATE))
    total = np.cumsum(np.r_[0, power])      # running total, a fast way to average every window
    return float(np.sqrt((total[n:] - total[:-n]).max() / n))


def trim(audio, ring):
    """Start exactly at the hit, and fade out when it has died away (or after `ring` seconds)."""
    level = np.abs(audio).max(axis=1)
    # The hi-hat pedal squeaks softly before the cymbals meet, so look for 10% of the peak, not the first sound.
    start = max(0, int(np.argmax(level > level.max() * 0.10)) - int(LEAD * RATE))
    audio = audio[start:]
    smooth = np.sqrt(np.convolve((audio ** 2).mean(axis=1), np.ones(960) / 960, "same"))     # loudness over 20 ms
    alive = np.where(smooth > smooth.max() * 0.0025)[0][-1]                                  # -52 dB
    length = min(len(audio), alive + 960, int(ring * RATE))
    audio = audio[:length].copy()
    # If it was still ringing, take the last 40% for the fade, so that it sounds like dying away.
    # An S-shaped curve has no corner where the fade begins.
    fade = int(length * (0.4 if length >= int(ring * RATE) else 0.15))
    audio[-fade:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade)))[:, None]
    lead = int(LEAD * RATE)
    audio[:lead] *= np.linspace(0, 1, lead)[:, None]
    return audio


# ---------------------------------------------------------------------------
# PUTTING A DRUM TOGETHER
# ---------------------------------------------------------------------------

def choose_kit(lib, d):
    """[(strength, [microphone files of take 1, take 2 …])] for a drum of the kit."""
    def files(vl, rr=None):
        return [lib / "Samples" / mic / (d["files"].format(mic=mic, vl=vl, rr=rr) + ".flac") for mic in KIT_MICS]
    steps = 1
    while files(steps + 1, 1)[-1].exists():
        steps += 1                          # how many strengths the library has
    if d.get("ladder"):
        # Two neighbors aren't always in order, so sort the whole ladder by how loud it really is.
        ladder = sorted((mix(files(v)) for v in range(1, steps + 1)), key=loudness)
        chosen = []
        for at in d["at"]:
            top = max(d["takes"], round(at * steps))
            chosen.append((at, ladder[top - d["takes"]:top]))
        return chosen
    return [(at, [mix(files(vl, rr)) for rr in range(1, d["takes"] + 1)]) for vl, at in enumerate(d["at"], 1)]


def choose_percussion(lib, d):
    out = []
    for name, at in zip(d["files"], d["at"]):
        takes = []
        for rr in range(1, d["takes"] + 1):
            paths = [lib / "Samples" / "perc" / mic / f"{name}_rr{rr}{dict(close='_Close', oh='_Overhead')[mic] if 'cuica' not in name else ''}.wav" for mic in d["mics"]]
            takes.append(mix(paths))
        out.append((at, takes))
    return out


def pack(name, chosen, ring, folder):
    """Write one drum's file. Returns its entry for hits.json."""
    gap = np.zeros((int(GAP * RATE), 2))
    pieces, hits, at_sample = [gap], [], len(gap)
    top = np.mean([loudness(a) for a in chosen[-1][1]])     # this drum's natural loudness when hit hard
    for strength, takes in chosen:
        for audio in takes:
            audio = trim(audio, ring)
            # Store every hit at full size (soft ones too), because compression works best that way.
            # `gain` turns it back down, so that every hit of this drum is equally loud. How
            # loud it's played is then up to the app, and only the TONE comes from the recording.
            audio = audio / np.abs(audio).max() * 0.9
            hits.append([strength, round(at_sample / RATE, 5), round(len(audio) / RATE, 3), round(0.1 / loudness(audio), 4)])
            pieces += [audio, gap]
            at_sample += len(audio) + len(gap)
    audio = np.concatenate(pieces)
    with sf.SoundFile(folder / f"{name}.ogg", "w", RATE, 2, format="OGG", subtype="OPUS", compression_level=QUALITY) as f:
        for i in range(0, len(audio), RATE):                # one second at a time
            f.write(audio[i:i + RATE])
    kb = (folder / f"{name}.ogg").stat().st_size / 1024
    print(f"{name:14} {len(hits):2} hits  {len(audio) / RATE:5.1f} s  {kb:5.0f} KB  natural loudness {20 * np.log10(top):6.1f} dB")
    return dict(natural=round(20 * np.log10(top), 1), hits=hits)


def write_table(path, table):
    # One hit per line keeps the file readable, and changes easy to spot.
    text = json.dumps(table, indent=1)
    text = re.sub(r"\[\s+([-\d.,\s]+?)\s+\]", lambda m: "[" + re.sub(r"\s+", " ", m.group(1)) + "]", text)
    path.write_text(text + "\n", encoding="utf-8")


def main():
    lib = Path(sys.argv[1])
    (SOUNDS / "acoustic").mkdir(parents=True, exist_ok=True)
    write_table(SOUNDS / "acoustic" / "hits.json", {k: pack(k, choose_kit(lib, d), d["ring"], SOUNDS / "acoustic") for k, d in KIT.items()})
    write_table(SOUNDS / "percussion" / "hits.json", {k: pack(k, choose_percussion(lib, d), d["ring"], SOUNDS / "percussion") for k, d in PERCUSSION.items()})


if __name__ == "__main__":
    main()
