"""
hat_bank.py - collect single drum and cymbal hits for the half-open hi-hat training
===================================================================================
WHY: E-GMD's answers only say "open" or "closed" hi-hat, and it has one drum module.
To learn what "half-open" sounds like, the model needs hi-hats played at every opening
by people who wrote down which was which. Sample libraries have exactly that.
First clone these into this folder (all free to use):
    github.com/sfzinstruments/virtuosity_drums (CC0) as vd
    github.com/sfzinstruments/karoryfer.big-rusty-drums, .unruly-drums, .swirly-drums (CC0)
    github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii (royalty-free)
    github.com/studiorack/salamander-drumkit (CC BY-SA; only for TESTING, never trained on)
Makes hat_bank.pkl: kit -> sound -> hits from soft to loud, from two microphones each.
"""
import glob,re,sys,pickle,numpy as np,soundfile as sf
from scipy.signal import resample_poly
from concurrent.futures import ProcessPoolExecutor
R=''
V=R+'vd/Samples/';B=R+'karoryfer.big-rusty-drums/Samples/';U=R+'karoryfer.unruly-drums/Samples/';G=R+'karoryfer.gogodze-phu-vol-ii/Samples/';W=R+'karoryfer.swirly-drums/Samples/';S=R+'salamander-drumkit/'
# pattern for the overhead microphone, and how to turn its path into the close one (None: only one)
def vd(close,*p):return [(V+'oh/'+q+'*',lambda f,c=close:f.replace('/oh/',f'/{c}/').replace('/oh_',f'/{c}_')) for q in p]
def b(close,*p):return [(B+q+'/oh/*',lambda f,c=close:f.replace('/oh/',f'/{c}/')) for q in p]
def u(d,oh,close,*p):return [(U+d+'/'+oh+'/**/*'+q+'*',lambda f:f.replace(f'/{oh}/',f'/{close}/')) for q in p]
def g(*p):return [(G+'oh_mic/'+q+'_*',lambda f:f.replace('/oh_mic/','/front_mic/')) for q in p]
def one(d,*p):return [(d+q,None) for q in p]
M={'vd':dict(kick=vd('kickmic','kick/oh_kick_snoff'),snare=vd('snaremic','snare/oh_snare_center'),sideStick=vd('snaremic','snare/oh_snare_crossstick'),rimshot=vd('snaremic','snare/oh_snare_rimshot'),hihat=vd('snaremic','hh/oh_hh_closed'),hat34=vd('snaremic','hh/oh_hh_34'),hihatHalf=vd('snaremic','hh/oh_hh_half'),hihatOpen=vd('snaremic','hh/oh_hh_open'),hhfoot=vd('snaremic','hh/oh_hh_pedal'),tomHigh=vd('snaremic','htom/oh_htom_center'),tomFloor=vd('kickmic','ltom/oh_ltom_center'),crash=vd('snaremic','crash/oh_crash_crash'),ride=vd('snaremic','flatride/oh_flatride_ride','ride/oh_ride_ride'),rideBell=vd('snaremic','ride/oh_ride_bell'),rideCrash=vd('snaremic','flatride/oh_flatride_crash'),tomCrossStick=vd('kickmic','ltom/oh_ltom_crossstick')),
'rusty':dict(kick=b('oh','kick_24/kick'),snare=b('top','snare_14/center'),sideStick=b('top','snare_14/sidestick'),rimshot=b('top','snare_14/rimshot'),hihat=b('cl','hihat_14/tc','hihat_14/cl','hihat_14/tc_s','hihat_14/cl_s'),hat34=b('cl','hihat_14/lc','hihat_14/lc_s'),hihatHalf=b('cl','hihat_14/qo','hihat_14/ho','hihat_14/qo_s'),hihatOpen=b('cl','hihat_14/open'),hhfoot=b('cl','hihat_14/chik'),tomHigh=b('cl','tom_14/center'),tomMid=b('cl','tom_15/center'),tomFloor=b('cl','tom_18/center'),crash=b('cl','crash_17/cr','crash_sizzle_17/cr'),ride=b('cl','ride_22/rd','ride_sizzle_19/rd'),rideBell=b('cl','ride_22/bl','ride_sizzle_19/bl'),rideCrash=b('cl','ride_22/ed','ride_sizzle_19/ed'),tomCrossStick=b('top','snare_14/tsidestick')),
'unruly':dict(kick=u('k20','oh','in','kick_clean'),snare=u('s14','ohl','top','center')+u('s13','ohl','top','s13_center'),sideStick=u('s14','ohl','top','sstick')+u('s13','ohl','top','sstick'),rimshot=u('s14','ohl','top','rimshot')+u('s13','ohl','top','rimshot'),hihat=u('h14','ohl','cl','hh_tight','hh_closed'),hat34=u('h14','ohl','cl','hh_loose'),hihatHalf=u('h14','ohl','cl','hh_quarter','hh_half'),hihatOpen=u('h14','ohl','cl','hh_open'),hhfoot=u('h14','ohl','cl','footchik'),tomHigh=u('s13','ohl','top','tom_clean'),tomMid=u('s14','ohl','top','tom_clean'),tomFloor=u('s22','ohl','top','tom_clean'),crash=u('c16','oh','cl','cr_edge','cr_bow'),ride=u('r20','oh','cl','ride_bow'),rideBell=u('r20','oh','cl','ride_bell'),rideCrash=u('r20','oh','cl','ride_edge'),tomCrossStick=u('s22','ohl','top','sstick')),
'gogo':dict(kick=g('ks'),snare=g('sc'),rimshot=[],sideStick=g('ss'),hihat=g('hc'),hat34=g('hl'),hihatHalf=g('hh'),hihatOpen=g('ho'),hhfoot=g('hf'),tomHigh=g('th'),tomMid=g('tm'),tomFloor=g('tl')),
'swirly':dict(hihat=one(W,'hat_tight/*','hat_closed/*'),hihatHalf=one(W,'hat_quarter/*','hat_half/*'),hihatOpen=one(W,'hat_open/*'),hhfoot=one(W,'hat_foot/*'),ride=one(W,'ride/*')),
'sal':dict(kick=one(S,'**/kick_OH*'),snare=one(S,'**/snare_OH*'),sideStick=one(S,'**/snareStick*'),hihat=one(S,'**/hihatClosed*'),hihatHalf=one(S,'**/hihatSemiOpen[234567]*'),hat34=one(S,'**/hihatSemiOpen1_*'),hihatOpen=one(S,'**/hihatOpen*'),hhfoot=one(S,'**/hihatFoot*'),tomHigh=one(S,'**/hiTom*'),tomFloor=one(S,'**/loTom*'),crash=one(S,'**/crash[123]*'),ride=one(S,'**/ride1_*','**/ride2_*'),rideBell=one(S,'**/ride?Bell*'),rideCrash=one(S,'**/ride2Crash*'))}
LEN=dict(kick=.8,snare=.8,sideStick=.6,rimshot=.8,hihat=.7,hat34=1.,hhfoot=.6,tomHigh=1.4,tomMid=1.6,tomFloor=1.8,tomCrossStick=1.)
def rd(f):
    a,r=sf.read(f,dtype='float32',always_2d=True);a=a.mean(1)
    return resample_poly(a,44100,r).astype(np.float32) if r!=44100 else a
def job(z):
    k,s,f,c=z;a=rd(f);q=[a]
    if c:
        try:q.append(rd(c))
        except Exception:pass
    n=max(map(len,q));a=np.stack([np.pad(x,(0,n-len(x))) for x in q]);m=abs(a[0]).max()
    if m<2e-4:return None
    st=int(np.argmax(abs(a[0])>m*.08));a=a[:,max(0,st-40):][:,:int(LEN.get(s,3.)*44100)].copy();e=min(2000,a.shape[1]);a[:,-e:]*=np.linspace(1,0,e)
    l=[float(abs(x).max()+1e-9) for x in a]           # each microphone at the same peak, its loudness kept apart
    return k,s,l[0],np.stack([(x/y*32000).astype(np.int16) for x,y in zip(a,l)])
if __name__=='__main__':
    J=[]
    for k,d in M.items():
        for s,ps in d.items():
            n=0
            for p,c in ps:
                F=sorted(f for f in glob.glob(p,recursive=True) if re.search(r'(flac|wav)$',f));F=[F[i] for i in np.unique(np.linspace(0,len(F)-1,min(len(F),20 if len(ps)>1 else 28)).astype(int))] if F else []
                J+=[(k,s,f,c(f) if c else None) for f in F];n+=len(F)
            if ps and not n:print('NOTHING',k,s)
    O={}
    with ProcessPoolExecutor(4) as ex:
        for r in ex.map(job,J,chunksize=16):
            if r:O.setdefault(r[0],{}).setdefault(r[1],[]).append((r[2],r[3]))
    for k in O:
        for s in O[k]:O[k][s].sort(key=lambda z:z[0])
        print(k,{s:(len(v),v[0][1].shape[0]) for s,v in O[k].items()})
    pickle.dump(O,open('hat_bank.pkl','wb'))
