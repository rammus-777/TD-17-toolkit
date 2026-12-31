"""
data.py - serving the training material in random 4-second pieces
=================================================================
Sampler.one() also disguises each piece: shifts its pitch a little, changes its
tone and level, adds background noise. Without that the model would learn these
43 kits by heart instead of learning what a snare is.
bestshift() lines up each recording with its MIDI, which can be a few hundredths
of a second out. BADKITS have notes that play unexpected sounds (a tambourine on
the hi-hat, say), so they'd teach the wrong thing.
"""
import pickle,numpy as np,collections
NC=13;BADKITS={'Dark Hybrid','Compact Lite (w/ Tambourine HH)','JingleStacks (2nd Hi-Hat)','Deep Daft','Custom1','Custom2','Custom3'}
SUB=dict(KD=0,SD=1,SDB=1,SDG=1,SDF=1,SDD=1,SDNS=1,SST=2,CHH=3,OHH=4,PHH=5,HIT=6,MHT=7,HFT=8,LFT=8,CRC=9,CHC=9,SPC=9,RDC=10,RDB=11,TMB=-1)
def bestshift(f,ts):
    fl=np.maximum(0,np.diff(f.astype(np.float32),axis=0)).sum(1);i=np.array([int(round(t*100)) for t in ts])
    ok=[k for k in range(-9,10)];return ok[int(np.argmax([fl[np.clip(i+k,0,len(fl)-1)].mean() for k in ok]))]
def targets(n,ev):
    Y=np.zeros((n,NC),np.float16);V=np.zeros((n,NC),np.float16)
    for t,c,v in ev:
        k=int(round(t*100))
        if c<0 or k>=n:continue
        for o,w in((-1,.4),(0,1),(1,.4)):
            if 0<=k+o<n:Y[k+o,c]=max(Y[k+o,c],w)
        V[k,c]=max(V[k,c],v/127)
    return Y,V
def egmd(split):
    out=[]
    for d in pickle.load(open('egmd/train.pkl','rb')):
        if d['split'] not in split or d['kit'] in BADKITS or len(d['ev'])<8:continue
        s=bestshift(d['f'],[e[0] for e in d['ev']])+REF
        if abs(s)>4:continue
        ev=[(max(0,t+s/100),c,v) for t,c,v in d['ev']];Y,V=targets(len(d['f']),ev)
        out.append(dict(f=d['f'],Y=Y,V=V,ev=ev,kit=d['kit'],style=d['style'],name=d['name']))
    return out
def mdb():
    D=pickle.load(open('mdb.pkl','rb'));out={}
    for (m,n),d in D.items():
        ev=[(t,SUB[k.strip()],0) for t,k in d['sub']];Y,_=targets(len(d['f']),ev);out[m,n]=dict(f=d['f'].astype(np.float16),Y=Y,V=None,ev=ev,act=d['act'],cl=d['cl'],sub=d['sub'])
    return out
# where the flux peak falls in hand-annotated MDB, so E-GMD labels use the same convention
REF=2
def ref():
    M=mdb();return collections.Counter(bestshift(M[k]['f'],[e[0] for e in M[k]['ev']]) for k in M if k[0]=='drum_only')
class Sampler:
    def __init__(s,ds,T=400,seed=0,aug=True):
        s.ds=ds;s.T=T;s.r=np.random.default_rng(seed);s.aug=aug;s.by=[[(i,t) for i,d in enumerate(ds) for t,c,_ in d['ev'] if c==k] for k in range(NC)];s.cs=[k for k in range(NC) if len(s.by[k])>5]
    def one(s):
        r=s.r
        if r.random()<.6:
            L=s.by[r.choice(s.cs)];i,t=L[r.integers(len(L))];st=int(t*100)-r.integers(20,s.T-20)
        else:i=r.integers(len(s.ds));st=r.integers(0,max(1,len(s.ds[i]['f'])-s.T))
        d=s.ds[i];st=max(0,min(st,len(d['f'])-s.T));x=np.zeros((s.T,84),np.float32);y=np.zeros((s.T,NC),np.float32);v=y.copy()
        q=d['f'][st:st+s.T];x[:len(q)]=q;y[:len(q)]=d['Y'][st:st+s.T]
        if d['V'] is not None:v[:len(q)]=d['V'][st:st+s.T]
        if s.aug:
            m=10**x-1;sh=r.integers(-2,3);m=np.roll(m,sh,1)
            if sh>0:m[:,:sh]=m[:,sh:sh+1]
            elif sh<0:m[:,sh:]=m[:,sh-1:sh]
            eq=np.interp(np.arange(84),np.linspace(0,83,6),r.normal(0,5,6))+r.uniform(-14,12)
            m*=10**(eq/20)
            if r.random()<.5: # steady background + slowly moving "other instruments"
                g=np.interp(np.arange(84),np.linspace(0,83,8),r.uniform(-2.5,-.3,8));m+=10**g*r.gamma(2,.5,m.shape)*np.repeat(r.uniform(.3,1.5,(s.T//20+1,1)),20,0)[:s.T]
            x=np.log10(1+m).astype(np.float32)
        return x,y,v
    def batch(s,n):
        import torch
        b=[s.one() for _ in range(n)];return [torch.tensor(np.stack(z)) for z in zip(*b)]
