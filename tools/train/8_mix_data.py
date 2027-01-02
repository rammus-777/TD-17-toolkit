"""
8_mix_data.py - practice clips of a drum kit WITH Latin percussion on top
=========================================================================
WHY: the 13-drum model had never heard a conga, so it wrote one down as a snare.
Here it hears both at once, but the answers list only the drum kit. That's how it
learns what to ignore. Of 900 clips, 404 use TD-17 recordings (E-GMD), 368 use real
drums (MDB Drums), and 128 have percussion and no kit at all.
    python 8_mix_data.py 900          makes kitmix.pkl, in about a minute
"""
import sys,pickle,numpy as np,soundfile as sf,os
import latin_mix as gen4;from data import *;from feat import features
from multiprocessing import Pool
def work(a):
    w,N=a;rng=np.random.default_rng(900+w);B=gen4.bank(('vcsl','fluid'));gen4.KITP=0;n=343980;gen4.BANDS[:]=[np.zeros((2,n+10),np.float32)]
    E=[dict(name=d['name'],ev=d['ev']) for d in egmd({'train'})];M={k[1]:v['ev'] for k,v in mdb().items() if k[0]=='drum_only'};names=sorted(M);out=[]
    for i in range(N):
        while True:
            z,pe=gen4.clip(rng,B,None,dur=n/44100)
            if len(pe)>5:break
        x=z.mean(0);r=rng.random();src=None;ev=[]
        if r<.88:
            if r<.42:src=names[rng.integers(len(names))];p=f'MDB Drums/audio/drum_only/MusicDelta_{src}_Drum.wav';ke=M[src]
            else:d=E[rng.integers(len(E))];p='egmd/w/'+d['name'].replace('/','__');ke=d['ev']
            L=sf.info(p).frames;s=int(rng.integers(0,max(1,L-n)));s-=s%441;k=sf.read(p,start=s,frames=n,dtype='float32',always_2d=True)[0].mean(1)
            k=np.pad(k,(0,n-len(k)));rm=lambda v:np.sqrt((v**2).mean()+1e-9);x=k/rm(k)*rm(x)*10**(rng.uniform(-8,10)/20)+x
            ev=[(t-s/44100,c,v) for t,c,v in ke if s/44100<=t<(s+n)/44100-.05]
        x=x/(abs(x).max()+1e-6)*10**(rng.uniform(-8,0)/20);f=features(x).astype(np.float16);Y,V=targets(len(f),ev);out.append(dict(f=f,Y=Y,V=V if src is None else None,ev=ev,song=src))
    return out
if __name__=='__main__':
    os.environ['OMP_NUM_THREADS']='1'
    with Pool(4) as p:o=sum(p.map(work,[(w,int(sys.argv[1])//4) for w in range(4)]),[])
    pickle.dump(o,open('kitmix.pkl','wb'));print(len(o),sum(d['song'] is not None for d in o),sum(not d['ev'] for d in o))
