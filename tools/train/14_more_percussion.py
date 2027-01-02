"""
14_more_percussion.py - practice clips with muted congas, a tumba and a cuica
=============================================================================
Carries on from 6_latin_data.py (same idea: recorded single hits, arranged in rhythms, over
drum recordings). Congas now come from several players, with four strokes: slap, open
high, open low and muted, sometimes with a third, lower drum. Needs 13_freesound.py first.
    python 14_more_percussion.py lfin 601 300 final         and seeds 602, 603, 604
    python 14_more_percussion.py ltr 301 230 train          for the fair test: some players held back
    python 14_more_percussion.py ptest 100 60 test_gm       test clips with sounds never used for training
"""
import os;os.environ['OMP_NUM_THREADS']='1'
import sys,glob,re,pickle,numpy as np,soundfile as sf;import importlib
L=importlib.import_module('6_latin_data');globals().update({k:v for k,v in vars(L).items() if not k.startswith('__')})
MUTE,CHI,CLO,TUM=16,17,18,19
P=pickle.load(open('sf/perc.pkl','rb'))
def rd(f):
    a,r=sf.read(f,dtype='float32',always_2d=True);a=a.mean(1);return resample_poly(a,44100,r).astype(np.float32) if r!=44100 else a
def trim(a,n=66150):
    m=abs(a).max();st=int(np.argmax(abs(a)>m*.06));a=a[max(0,st-20):][:n].copy()/m;e=min(400,len(a));a[-e:]*=np.linspace(1,0,e);return a.astype(np.float32)
def G(*p):return [trim(rd(f)) for q in p for f in sorted(glob.glob(q)) if 'Repeated' not in f]
def gm(b,n):return [trim(a) for (s,k,v),a in P.items() if s==b and k==n and v>=50]
def slices(user):
    # cut recorded cuica playing into single squeaks; high or low by its pitch
    H,Lo=[],[]
    for f in sorted(glob.glob(f'freesound/{user}__cuica*')):
        a=rd(f);e=np.sqrt(np.convolve(a*a,np.ones(441)/441,'same'))[::441];e/=e.max();d=np.maximum(0,np.log(e[4:]+.02)-np.log(e[:-4]+.02));i=0;on=[]
        while i<len(d):
            if d[i]>.9 and e[min(len(e)-1,i+6)]>.15:
                k=i+int(np.argmax(d[i:i+6]));on.append(k+2);i+=10
            else:i+=1
        for k,o in enumerate(on):
            b=a[max(0,o*441-300):(on[k+1]*441-300 if k+1<len(on) else o*441+22050)][:30000]
            if len(b)<2500:continue
            F=abs(np.fft.rfft(b[:8192]*np.hanning(min(8192,len(b))),16384));fr=np.fft.rfftfreq(16384,1/44100);q=(fr>180)&(fr<1200);pk=fr[q][np.argmax(F[q])]
            if F[q].max()**2*6<(F**2).sum()*.12:continue
            (H if pk>540 else Lo if pk<480 else []).append(trim(b))
    return H,Lo
C='VCSL/Membranophones/Struck Membranophones/Conga/';V='vd/Samples/perc/';W='freesound/'
def congas(mode):
    # player -> stroke -> hits ; 'hi'/'lo' open tones
    o={}
    vs=dict(hi=G(C+'Quinto_HitN*')+G(C+'Conga_HitN*'),lo=G(C+'Tumba_HitN*',V+'close/tumba/*rr[1-4]*'),mute=G(V+'close/conga/Conga_17*rr[1-5]*',V+'oh/conga/Conga_17*rr[1-5]*',C+'*HitFM*'))
    rj=dict(hi=G(W+'ramjac__QuintoO[1-4]*',W+'ramjac__QuintoO[LR]1*',W+'ramjac__QuintoRO*'),slap=G(W+'ramjac__QuintoS*'),mute=G(W+'ramjac__QuintoM[12]*',W+'ramjac__QuintoC[1-3]*'))
    ss=dict(hi=G(W+'Sassaby__Quinto*Tone*'),lo=G(W+'Sassaby__Con*Tone*',W+'Sassaby__White*one*'),slap=G(W+'Sassaby__*lap*'))
    mr=dict(hi=G(W+'MrRent*Quinto_Open*'),lo=G(W+'MrRent*Conga_Open*',W+'MrRent*Tumb*'),slap=G(W+'MrRent*Muted*'))
    g=lambda b:dict(hi=gm(b,63),lo=gm(b,64),slap=gm(b,62))
    if mode=='train':return dict(vs=vs,ss=ss,fl=g('fluid'))          # ramjac, MrRent, gu, tim kept for testing
    if mode=='final':return dict(vs=vs,ss=ss,fl=g('fluid'),rj=rj,mr=mr)
    if mode=='test_gm':return dict(gu=g('gu'),tim=dict(g('tim'),mute=G(W+'Trebuchet*Muted*')))
    return dict(rj=rj,mr=mr)
def cuicas(mode):
    o=dict(vd=(G(V+'oh/cuica/Long_p7*'),G(V+'oh/cuica/Long_p2*')),fl=(gm('fluid',78),gm('fluid',79)))
    if mode=='final':o['rs']=slices('reinsamba')
    if mode=='test_gm':return dict(gu=(gm('gu',78),gm('gu',79)),tim=(gm('tim',78),gm('tim',79)),sh=(G(W+'Seid*Cuica_High*'),G(W+'Seid*Cuica_Low*')))
    if mode=='test_rj':return dict(rs=slices('reinsamba'))
    return o
def setup(mode):
    B=L.bank(('gu',) if mode.startswith('test') else ('vcsl','fluid'));CG,CU=congas(mode),cuicas(mode)
    for s in B:
        for c in(0,1,2):B[s].pop(c,None)
    return B,CG,CU
FAM2=[[0,1,2,MUTE,TUM],[CHI,CLO]]+L.FAM[1:]
TUMBAO=[(0,MUTE),(2,MUTE),(4,0),(6,MUTE),(8,MUTE),(10,MUTE),(12,1),(14,1)]
SAMBA=[(0,CLO),(3,CHI),(4,CHI),(6,CLO),(8,CLO),(10,CHI),(11,CHI),(14,CLO)]
def clip2(rng,S,back,dur=10.):
    B,CG,CU=S;fs=44100;n=int(dur*fs);x,ev=None,None
    # everything else comes from the earlier generator, without congas
    L.FAM[:]=[f for f in FAM2[2:]];p=np.array([.15,.16,.15,.08,.12,.07,.1,.08,.04,.05])
    x=np.zeros(n+66150*2,np.float32);ev=[];bpm=rng.uniform(75,215);st=60/bpm/4 if bpm<140 else 60/bpm/2;k0=int(rng.integers(32));t0=rng.uniform(0,st)
    r=rng.random();fams=[0] if r<.25 else [1] if r<.38 else [0,1] if r<.5 else [0] if r<.8 else []
    fams+=[int(q)+2 for q in rng.choice(10,rng.integers(0,4),replace=False,p=p/p.sum())]
    sh=lambda a,ps:np.interp(np.arange(int(len(a)/ps))*ps,np.arange(len(a)),a).astype(np.float32);one=lambda v:v[rng.integers(len(v))];any_=lambda D,k:one([v[k] for v in D.values() if v.get(k)])
    for fi in fams:
        g=10**(rng.uniform(-14,0)/20);H={}
        if fi==0:
            pl=CG[rng.choice(list(CG))];base=2**(rng.uniform(-3,3)/12);hi=pl.get('hi') or any_(CG,'hi');lo=pl.get('lo');gap=2**(rng.uniform(2.,6)/12)
            H[1]=[sh(one(hi),base) for _ in range(3)]
            H[2]=[sh(one(lo),base*2**(rng.uniform(-.5,.5)/12)) for _ in range(3)] if lo and rng.random()<.6 else [sh(one(hi),base/gap) for _ in range(3)]
            bp=2**(rng.uniform(-2,4)/12);H[0]=[sh(one(pl.get('slap') or any_(CG,'slap')),bp) for _ in range(3)];mp=2**(rng.uniform(-1,7)/12);ms=pl.get('mute') if pl.get('mute') and rng.random()<.8 else any_(CG,'mute');H[MUTE]=[sh(one(ms),mp) for _ in range(3)]
            g2=10**(rng.uniform(-9,0)/20);H[MUTE]=[a*g2 for a in H[MUTE]];H[0]=[a*10**(rng.uniform(-4,2)/20) for a in H[0]]
            use=[c for c,q in((0,.7),(1,.9),(2,.8),(MUTE,.7)) if rng.random()<q] or [1]
            if rng.random()<.3 and 2 in use:use.append(TUM);H[TUM]=[sh(a,1/2**(rng.uniform(2.5,6)/12)) for a in (H[2][:1]*3)]
            play=TUMBAO
        elif fi==1:
            h,l=CU[rng.choice(list(CU))];ps=2**(rng.uniform(-3,3)/12);H={CHI:[sh(one(h),ps*2**(rng.uniform(-1,1)/12)) for _ in range(3)],CLO:[sh(one(l),ps*2**(rng.uniform(-1,1)/12)) for _ in range(3)]};use=[CHI,CLO] if rng.random()<.85 else [int(rng.choice([CHI,CLO]))];play=SAMBA
        else:
            cs=FAM2[fi];src=[s for s in B if all(c in B[s] for c in cs)]
            if not src:continue
            s=rng.choice(src);ps=2**(rng.uniform(-3,3)/12);H={c:[sh(one(B[s][c]),ps)] for c in cs};use=cs;q=L.PART.get(cs[0]);play=[(i,c) for c,ii in q.items() for i in ii] if q else [(i,cs[0]) for i in L.CLAVE[rng.integers(4)]]
        if rng.random()<.35 and fi!=1:H={c:[a*np.exp(-np.arange(len(a))/fs*rng.uniform(2,12)).astype(np.float32) for a in v] for c,v in H.items()}
        if rng.random()<.55:
            D={};[D.__setitem__(i,c) for i,c in (play if max(i for i,_ in play)>15 else play+[(i+16,c) for i,c in play]) if c in use and rng.random()<.93];
            if fi==0 and TUM in use:
                for i in rng.choice(32,4,replace=False):D[int(i)]=TUM
            for i in rng.integers(0,32,rng.integers(0,6)):D[int(i)]=int(rng.choice(use))
            k,t=k0,t0
        else:D={int(i):int(rng.choice(use)) for i in np.where(rng.random(32)<rng.choice([.25,.4,.6,.9]))[0]};k,t=int(rng.integers(32)),rng.uniform(0,st)
        acc=rng.uniform(.3,1,32);last=None
        while t<dur-.05:
            i=k%32
            if i in D:
                c=D[i];a=one(H[c])*g*acc[i]*rng.uniform(.8,1.1);tt=max(0,t+rng.normal(0,.006));p0=int(tt*fs)
                if fi==1 and len(a)>int(st*fs*1.1):a=a[:int(st*fs*1.1)].copy();a[-600:]*=np.linspace(1,0,min(600,len(a)))   # one hand: a new squeak ends the last
                x[p0:p0+len(a)]+=a;ev.append((tt,int(c),float(acc[i])))
            k+=1;t+=st
    x=x[:n]
    if rng.random()<.5:
        l=int(fs*rng.uniform(.1,.5));ir=rng.normal(size=l)*np.exp(-np.arange(l)/l*6);ir/=np.sqrt((ir**2).sum());x=x+fftconvolve(x,ir)[:n].astype(np.float32)*rng.uniform(.05,.35)
    if rng.random()<.6 or not fams:
        f=back[rng.integers(len(back))];i=sf.info(f);s=int(rng.integers(0,max(1,i.frames-n)));b,_=sf.read(f,start=s,frames=n,dtype='float32',always_2d=True);b=b.mean(1);x[:len(b)]+=b/(abs(b).max()+1e-5)*10**(rng.uniform(-14,2)/20)
    if rng.random()<.5:x+=L.tone(rng,n)*10**(rng.uniform(-26,-8)/20)
    x*=10**(rng.uniform(-14,0)/20)/(abs(x).max()+1e-5);return x,ev
if __name__=='__main__':
    out,seed,N,mode=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4];rng=np.random.default_rng(seed);S=setup(mode)
    ok=pickle.load(open('egmd/ok.pkl','rb'));bad={'Compact Lite (w/ Tambourine HH)','Dark Hybrid','More Cowbell (Pop-Rock)','JingleStacks (2nd Hi-Hat)','Custom1','Custom2','Custom3'}
    bk=['egmd/w/'+x['audio_filename'].replace('/','__') for x in ok if x['split']==('test' if mode.startswith('test') else 'train') and x['kit_name'] not in bad];O=[]
    if seed%100==0:print(mode,{k:{s:len(v) for s,v in d.items()} for k,d in S[1].items()},{k:(len(a),len(b)) for k,(a,b) in S[2].items()})
    for i in range(N):
        x,ev=clip2(rng,S,bk);O.append((features(x).astype(np.float16),ev))
    pickle.dump(O,open(f'{out}_{seed}.pkl','wb'),protocol=5)
