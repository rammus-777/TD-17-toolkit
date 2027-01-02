"""
latin_mix.py - percussion patterns, with or without a drum kit and a band
=========================================================================
The same idea as 6_latin_data.py (recorded single hits placed in clave, cascara
and random rhythms), with more choices. 8_mix_data.py uses it to lay percussion over
drum recordings. make() writes test clips over band music that you supply (none is
included here), ready to go through the app's stem splitter.
"""
# makes practice material for the Latin percussion listener: recorded single hits
# arranged in rhythms, over TD-17 drum recordings and simple piano/bass parts
import numpy as np,pickle,glob,sys,os,soundfile as sf,collections
os.environ['OMP_NUM_THREADS']='1'
from scipy.signal import resample_poly,fftconvolve
from feat import features
LC=['congaSlap','congaHigh','congaLow','bongoHigh','bongoLow','timbaleHigh','timbaleLow','cowbell','agogoHigh','agogoLow','claves','woodblock','guiro','shaker','tambourine','triangle']
GM={62:0,63:1,64:2,60:3,61:4,65:5,66:6,56:7,67:8,68:9,75:10,76:11,77:11,73:12,74:12,69:13,70:13,82:13,54:14,80:15,81:15}
FAM=[[0,1,2],[3,4],[5,6],[7],[8,9],[10],[11],[12],[13],[14],[15]]
def bank(srcs):
    B=collections.defaultdict(lambda:collections.defaultdict(list))   # source -> class -> hits
    P=pickle.load(open('sf/perc.pkl','rb'))
    for (s,n,v),a in P.items():
        if s in srcs and n in GM and v>=85:B[s][GM[n]].append(a/abs(a).max())
    if 'vcsl' in srcs:
        V='repos/vcsl/';I=V+'Idiophones/Struck Idiophones/';M=V+'Membranophones/Struck Membranophones/'
        for c,pats in {1:[M+'Conga/Quinto_HitN*',M+'Conga/Conga_HitN*'],2:[M+'Conga/Tumba_HitN*'],3:[M+'Bongos/BongoH_Hit*'],4:[M+'Bongos/BongoL_Hit*'],7:[I+'Cowbells/*Hit*',I+'Cowbells/*Normal*',I+'Cowbells/*Muted*'],8:[I+'Agogo Bells/*High*'],9:[I+'Agogo Bells/*Low*'],
            10:[I+'Claves/*.wav',I+'Claves/Legacy/*'],11:[I+'Woodblock/*'],12:[I+'Guiro/*Hit*',I+'Guiro/*Fast*',I+'Guiro/*Med*',I+'Guiro/Legacy/*short*',I+'Guiro/Legacy/*long*'],13:[I+'Cabasa/*',I+'Shaker*/*Shake*',I+'Shaker*/*Hit*',I+'Shaker*/*er*_rr*'],14:[I+'Tambourine 1/*Hit*',I+'Tambourine 2/*Hit*',I+'Tambourine */*Shake*'],15:[I+'Triangles/*Hit*',I+'Triangles/*hit*']}.items():
            for p in pats:
                for f in glob.glob(p):
                    a,r=sf.read(f,dtype='float32',always_2d=True);a=a.mean(1)
                    if r!=44100:a=resample_poly(a,44100,r).astype(np.float32)
                    m=abs(a).max()
                    if m<1e-3:continue
                    st=int(np.argmax(abs(a)>m*.05));a=a[max(0,st-20):][:66150]/m;a[-400:]*=np.linspace(1,0,min(400,len(a)));B['vcsl'][c].append(a)
    return {s:dict(b) for s,b in B.items()}
# common rhythms, as 16ths over two bars of 4 (index lists); everything else is random
CLAVE=[[0,6,12,20,24],[4,8,16,22,28],[0,6,14,20,24],[4,8,16,22,30]]
CASC=[0,4,6,10,12,16,18,20,24,28,30]
# what each instrument typically plays in a salsa section, on the same 32-step grid
E8=list(range(0,32,2));two=lambda b:b+[i+16 for i in b]
PART={0:{0:two([4]),1:two([12,14]),2:[28,30]},3:{3:[i for i in E8 if i%16!=12],4:two([12])},5:{5:[14,30],6:two([12])},7:{7:two([0,4,6,8,12,14])},8:{8:two([0,6,8]),9:two([4,12])},
      11:{11:CASC},12:{12:two([0,4,6,8,12,14])},13:{13:E8},14:{14:two([4,12])},15:{15:two([4,6,12])}}
def tone(rng,n,fs=44100):
    out=np.zeros(n,np.float32);t0=0
    root=rng.integers(36,48)
    while t0<n:
        d=int(rng.uniform(.12,.5)*fs);k=min(n-t0,int(d*rng.uniform(.6,2)))
        for note in ([root+rng.choice([0,5,7,12])]+[root+24+x for x in rng.choice([0,3,4,5,7,9,10,12,16],rng.integers(0,4),replace=False)]):
            f=440*2**((note-69)/12);t=np.arange(k)/fs;w=sum(rng.uniform(.1,1)/h*np.sin(2*np.pi*f*h*t+rng.uniform(0,6)) for h in range(1,9))
            out[t0:t0+k]+=(w*np.exp(-t*rng.uniform(2,9))*np.minimum(1,t*300)).astype(np.float32)
        t0+=d
    return out/ (abs(out).max()+1e-6)
KITP=.25;BANDS=[];KITLOG=[]
def clip(rng,B,back,dur=10.,ens=None):
    ens=rng.random()<.6 if ens is None else ens
    fs=44100;n=int(dur*fs);x=np.zeros(n+66150*2,np.float32);ev=[]
    bpm=rng.uniform(75,215);st=60/bpm/4 if bpm<140 else 60/bpm/2
    k0=int(rng.integers(32));t0=rng.uniform(0,st)
    fams=[] if rng.random()<.12 else rng.choice(len(FAM),rng.integers(3,7) if ens else rng.integers(1,5),replace=False,p=np.array([.2,.13,.14,.12,.06,.1,.05,.08,.06,.03,.03]))
    quiet=[];heard=set()
    for fi in fams:
        src=list(B);rng.shuffle(src);src=next((s for s in src if all(c in B[s] or c==0 for c in FAM[fi])),None)
        if src is None:continue
        g=10**(rng.uniform(-14,0)/20);ps=2**(rng.uniform(-3,3)/12);cs=[c for c in FAM[fi] if c in B[src]];hits={}
        for c in cs:
            a=B[src][c][rng.integers(len(B[src][c]))];m=int(len(a)/ps);a=np.interp(np.arange(m)*ps,np.arange(len(a)),a).astype(np.float32)
            if rng.random()<.4:a=a*np.exp(-np.arange(m)/fs*rng.uniform(2,15)).astype(np.float32)
            hits[c]=a;heard.add(c)
            if c in(0,1,2):
                from scipy.signal import lfilter
                quiet.append(lfilter([.25],[1,-.75],a[:2600]*np.linspace(1,0,min(2600,len(a)))[:len(a[:2600])]).astype(np.float32))
        r=rng.random();pat=(CLAVE[rng.integers(4)] if FAM[fi][0]==10 and r<.8 else CASC if FAM[fi][0] in(5,7) and r<.3 else list(np.where(rng.random(32)<rng.choice([.25,.4,.6,1.]))[0]))
        acc=rng.uniform(.3,1,32);who=rng.integers(len(cs),size=32);k=int(rng.integers(32));t=rng.uniform(0,st)
        if ens:                          # everyone starts together, as a band does
            k,t=k0,t0;play=PART.get(cs[0] if cs else -1) or ({10:CLAVE[rng.integers(4)]} if cs==[10] else None)
            if play and rng.random()<.85:
                if cs==[7] and rng.random()<.3:play={7:CASC}
                pat=[]
                for c,ii in play.items():
                    if c in cs:
                        for i in ii:
                            if rng.random()<.93 and i not in pat:pat.append(i);who[i]=cs.index(c)
                if rng.random()<.5:pat+=[int(i) for i in rng.integers(0,32,rng.integers(1,6))]
        while t<dur-.05:
            i=k%32
            if i in pat:
                c=cs[who[i]];a=hits[c]*g*acc[i]*rng.uniform(.8,1.1);tt=max(0,t+rng.normal(0,.006));p=int(tt*fs);x[p:p+len(a)]+=a;ev.append((tt,int(c),float(acc[i])))
            k+=1;t+=st
    x=x[:n]
    # quiet heel-and-toe touches that fill a conga part; real, but not something anyone would write down
    for _ in range(int(rng.integers(0,25)) if any(c in (0,1,2) for c in heard) else 0):
        if quiet:
            a=quiet[rng.integers(len(quiet))]*10**(rng.uniform(-30,-16)/20);p=int(rng.uniform(0,dur-.1)*fs);a=a[:n-p];x[p:p+len(a)]+=a
    if rng.random()<.7: # room
        L=int(fs*rng.uniform(.1,.6));ir=rng.normal(size=L)*np.exp(-np.arange(L)/L*6);ir/=np.sqrt((ir**2).sum());x=x+fftconvolve(x,ir)[:n].astype(np.float32)*rng.uniform(.05,.45)
    if rng.random()<KITP:
        f=back[rng.integers(len(back))];i=sf.info(f);s=int(rng.integers(0,max(1,i.frames-n)));KITLOG.append((f,s/fs));b,_=sf.read(f,start=s,frames=n,dtype='float32',always_2d=True);b=b.mean(1);x[:len(b)]+=b/(abs(b).max()+1e-5)*10**(rng.uniform(-14,0)/20)
    # the band, without its drums, louder than the percussion as on a record
    b=BANDS[rng.integers(len(BANDS))];p=int(rng.integers(0,b.shape[1]-n));y=b[:,p:p+n]
    e=lambda v:np.sqrt((v**2).mean()+1e-9)
    pan=rng.uniform(.35,.65);z=np.stack([x*pan*2,x*(1-pan)*2])*(e(y)/e(x)*10**(rng.uniform(-16,-3)/20) if ev else .3)+y
    z/=abs(z).max()+1e-5;z*=10**(rng.uniform(-6,0)/20)
    return z.astype(np.float32),ev

def make(out,seed,N,srcs,split,bands,kitp=.25):
    # writes N clips as raw stereo floats plus their answer key
    global KITP;KITP=kitp;BANDS[:]=bands;os.makedirs(out,exist_ok=True)
    ok=pickle.load(open('egmd/ok.pkl','rb'));bad={'Compact Lite (w/ Tambourine HH)','Dark Hybrid','More Cowbell (Pop-Rock)','JingleStacks (2nd Hi-Hat)','Custom1','Custom2','Custom3'}
    back=['egmd/w/'+x['audio_filename'].replace('/','__') for x in ok if x['split']==split and x['kit_name'] not in bad]
    rng=np.random.default_rng(seed);B=bank(srcs);K=[];KL=[]
    for i in range(N):
        KITLOG.clear();z,ev=clip(rng,B,back,dur=343980/44100);KL.append(KITLOG[0] if KITLOG else None);z.tofile(f'{out}/{i:04d}.f32');K.append(ev)
    pickle.dump(K,open(f'{out}/key.pkl','wb'));pickle.dump(KL,open(f'{out}/kit.pkl','wb'))
