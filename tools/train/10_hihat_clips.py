"""
10_hihat_clips.py - practice clips for the "second look" at the hi-hat
======================================================================
Plays people's own grooves (E-GMD's MIDI files) with the recorded hits of hat_bank.py,
and keeps the answers. Closing the hi-hat stops the ringing, as it does on a real one.
    python 10_hihat_clips.py patterns                                     once, first
    python 10_hihat_clips.py tr 1 350 vd,rusty,unruly,gogo,swirly         and seeds 2, 3, 4
    python 10_hihat_clips.py sal 9 160 sal                                the test kit
"""
import os;os.environ['OMP_NUM_THREADS']='1'
import sys,pickle,numpy as np;
from scipy.signal import fftconvolve
from feat import features
N=['kick','snare','sideStick','hihat','hihatOpen','hhfoot','tomHigh','tomMid','tomFloor','crash','ride','rideBell','rimshot','hihatHalf','rideCrash','tomCrossStick','hat34'];I={n:i for i,n in enumerate(N)}
HAT={'hihat','hihatHalf','hihatOpen','hhfoot','hat34'};CYM={'crash','ride','rideBell','rideCrash'}
FS=44100;DUR=12.
def family(s):return 0 if s in HAT else 1 if s in CYM else 2
def clip(rng,B,P,kits,names=None):
    n=int(DUR*FS);x=np.zeros((2,n+4*FS),np.float32);ev=[]
    d=P[rng.integers(len(P))];E=sorted(d['ev']);t0=rng.uniform(0,max(.01,E[-1][0]-DUR));sp=rng.uniform(.85,1.2)
    E=[((t-t0)*sp,c,v) for t,c,v in E if t0<=t<t0+DUR/sp-.05 and c>=0]
    K=[rng.choice([k for k in kits if all(s in B[k] for s in need)]) for need in(('hihat',),('crash',),('snare',))] if rng.random()<.7 else None
    if K is None:
        k=rng.choice([k for k in kits if 'snare' in B[k]]);K=[k,k if 'crash' in B[k] else rng.choice([q for q in kits if 'crash' in B[q]]),k]
    gain={s:10**(rng.uniform(-5,5)/20) for s in N};close=[10**(rng.uniform(-18,2)/20) for _ in range(3)];ps={s:2**(rng.uniform(-2,2)/12) for s in N}
    for a,b in(('hihatHalf','hihat'),('hihatOpen','hihat'),('hat34','hihat'),('rideCrash','ride'),('rideBell','ride')):ps[a]=ps[b];gain[a]=gain[b]*10**(rng.uniform(-2,2)/20)
    halfy=rng.choice([0.,.15,.9],p=[.4,.4,.2]);op=rng.uniform(.2,.9);edge=rng.choice([.05,.9],p=[.85,.15]);rc=rng.uniform(.2,.8);tc=rng.choice([0,.3,.9],p=[.5,.3,.2]);side=rng.choice([0,.6],p=[.7,.3]);rim=rng.choice([0,.3]);addr=rng.random()<.3
    # the last two blocks of each sound: its level at which the player closes the hats
    hats=[]
    for t,c,v in E:
        s=N[c]
        if s=='hihat' and rng.random()<halfy:s='hihatHalf'
        elif s=='hihat' and rng.random()<.04:s='hat34'
        elif s=='hihat' and rng.random()<.05:s='hihatOpen'
        elif s=='hihatOpen':s='hihatOpen' if rng.random()<op else 'hihatHalf'
        elif s=='ride' and rng.random()<edge:s='rideCrash'
        elif s=='crash' and rng.random()<rc:s='rideCrash'
        elif s in('snare','rimshot') and rng.random()<side:s='sideStick' if rng.random()>tc else 'tomCrossStick'
        elif s=='snare' and rng.random()<rim:s='rimshot'
        elif s in('tomHigh','tomMid','tomFloor','sideStick') and rng.random()<tc:s='tomCrossStick'
        elif addr and s=='kick' and rng.random()<.25:s=rng.choice(['rideCrash','crash','ride','rideBell'])
        f=family(s);k=K[f]
        if s not in B[k]:
            q=[z for z in kits if s in B[z]]
            if not q:continue
            k=rng.choice(q)
        L=B[k][s];r=v/127;r=np.clip(r+rng.normal(0,.12),0,1)
        if s in('crash','rideCrash'):r=.3+.7*r
        l,a=L[int(round(r*(len(L)-1)))]
        a=a.astype(np.float32)/32000*l;a=a[0]+(a[1]*close[f] if len(a)>1 else 0);m=int(len(a)/ps[s]);a=np.interp(np.arange(m)*ps[s],np.arange(len(a)),a).astype(np.float32)*gain[s]*rng.uniform(.8,1.2)
        p=max(0,int((t)*FS)-40);ev.append((max(0,t),I[s],float(r),k));hats.append((p,f,s,a)) if f==0 else np.add(x[0,p:p+len(a)],a[:x.shape[1]-p],out=x[0,p:p+len(a)])
    # closing the hats stops their ringing; another stroke on open ones mostly adds to it
    for i,(p,f,s,a) in enumerate(hats):
        g=np.ones(len(a),np.float32)
        for q,_,z,_ in hats[i+1:]:
            o=q-p
            if o>=len(a):break
            if o<200:continue
            e=min(len(a),o+int(.03*FS));g[o:e]*=np.linspace(1,.0 if z in('hihat','hhfoot') else .6,e-o);g[e:]*=0. if z in('hihat','hhfoot') else .6
        x[0,p:p+len(a)]+=a*g
    x=x[0,:n]
    if rng.random()<.6:
        L=int(FS*rng.uniform(.1,.8));ir=rng.normal(size=L)*np.exp(-np.arange(L)/L*6);ir/=np.sqrt((ir**2).sum());x=x+fftconvolve(x,ir)[:n].astype(np.float32)*rng.uniform(.03,.3)
    if rng.random()<.4:x=np.tanh(x/(abs(x).max()+1e-6)*rng.uniform(1,3))   # squashed, as on a loud record
    x=x/(abs(x).max()+1e-6)*10**(rng.uniform(-10,0)/20);return x,ev
def patterns():
    return [d for d in pickle.load(open('egmd/train.pkl','rb')) if d['ev'] and len(d['ev'])>20 and d['ev'][-1][0]>6]
if __name__=='__main__' and sys.argv[1]=='patterns':
    seen={}
    for d in patterns():seen.setdefault(d['name'].rsplit('_',1)[0],dict(ev=d['ev'],split=d['split']))     # each groove once; it was recorded on many kits
    pickle.dump(list(seen.values()),open('hat_patterns.pkl','wb'))
elif __name__=='__main__':
    out,seed,cnt,kits=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4].split(',')
    B=pickle.load(open('hat_bank.pkl','rb'));B={k:B[k] for k in kits};P=pickle.load(open('hat_patterns.pkl','rb'));rng=np.random.default_rng(seed);O=[]
    for i in range(cnt):
        x,ev=clip(rng,B,P,kits);O.append(dict(f=features(x).astype(np.float16),ev=ev))
    pickle.dump(O,open(f'{out}_{seed}.pkl','wb'));print(out,seed,'done')
