"""
11_hihat_pedal.py - real TD-17 hi-hat strokes, sorted by how far the pedal was down
===================================================================================
E-GMD's MIDI files also hold the pedal's position (controller 4: about 0 is fully open,
about 90 and up is closed). A stroke counts as half-open if the pedal was in the middle
(28 to 68) when it was hit and still was 60 ms later. Strokes in between are left out.
Makes hat_td17.pkl.
"""
import mido,pickle,numpy as np,sys,collections;pass
from data import BADKITS,bestshift,REF
D=pickle.load(open('egmd/train.pkl','rb'));O=[];C=collections.Counter()
for d in D:
    if d['kit'] in BADKITS or len(d['ev'])<8:continue
    s=bestshift(d['f'],[e[0] for e in d['ev']])+REF
    if abs(s)>4:continue
    t=0;cc=None;tr=[];H=[]
    for g in mido.MidiFile('egmd/w/'+d['name'].replace('/','__').replace('.wav','.midi')):
        t+=g.time
        if g.type=='control_change' and g.control==4:cc=g.value;tr.append((t,cc))
        if g.type=='note_on' and g.velocity>0 and g.note in(42,22,46,26) and cc is not None:H.append((t,g.note,cc,g.velocity))
    tt=np.array([a for a,_ in tr]) if tr else np.zeros(0);R=[]
    for t,n,c,v in H:
        k=np.searchsorted(tt,t+.06);c2=tr[k-1][1] if k else c
        op=n in(46,26);L='hihat' if not op and min(c,c2)>=80 else 'hihatHalf' if op and 28<=c<=68 and 28<=c2<=68 else 'hihatOpen' if op and max(c,c2)<=14 else None
        if L and v>=25:R.append((t+s/100,L,c));C[L]+=1
    if R:O.append(dict(name=d['name'],kit=d['kit'],split=d['split'],f=d['f'].astype(np.float16),h=R))
print(len(O),C);pickle.dump(O,open('hat_td17.pkl','wb'))
