"""
2_prepare.py - recordings and their MIDI -> training material
=============================================================
For each recording: its 84-band picture, and the list of hits from its MIDI file
(time, which drum, how hard). MAP turns the TD-17's MIDI notes into our drums;
-1 means "a sound we don't use". Writes egmd/train.pkl.
"""
import csv, os, pickle
os.environ['OMP_NUM_THREADS'] = '1'      # one thread each: we start four copies instead
from multiprocessing import Pool
import mido, numpy as np
from feat import features, load
# TD-17 note -> drum number (the order of CL in model.py)
MAP = {36:0,35:0, 38:1, 37:2, 42:3,22:3, 46:4,26:4, 44:5, 48:6,50:6, 45:7,47:7, 43:8,58:8,
       49:9,55:9,57:9,52:9, 51:10,59:10, 53:11, 40:12}

def one(x):
    name = lambda f: 'egmd/w/' + f.replace('/', '__')
    t, ev = 0, []
    for msg in mido.MidiFile(name(x['midi_filename'])):
        t += msg.time                    # MIDI stores the gap since the last event
        if msg.type == 'note_on' and msg.velocity > 0:
            ev.append((t, MAP.get(msg.note, -1), msg.velocity))
    f = features(load(name(x['audio_filename']))).astype(np.float16)
    return dict(split=x['split'], kit=x['kit_name'], style=x['style'], f=f, ev=ev, name=x['audio_filename'])

if __name__ == '__main__':
    with Pool(4) as p:
        out = list(p.imap_unordered(one, pickle.load(open('egmd/ok.pkl', 'rb')), chunksize=8))
    pickle.dump(out, open('egmd/train.pkl', 'wb'), protocol=5)
