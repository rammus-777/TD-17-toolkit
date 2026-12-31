"""
feat.py - turning sound into numbers a model can read
=====================================================
features()  the 84-band picture of a recording, 100 columns a second
peaks()     a wobbly "how likely is a hit" curve -> the moments of the hits
match()     pair up true hits with found hits, at most 50 ms apart (the usual
            rule when scoring drum transcription)
features() and peaks() must do exactly what js/modules/songs/transcribe-core.js
does, or the models would hear something different in the app than in training.
"""
import numpy as np, soundfile as sf
RATE,NFFT,HOP,FPS=44100,2048,441,100
def bank():
    fr=20*2**(np.arange(200)/12);fr=fr[fr<=20000*(1+1e-12)];bf=np.arange(NFFT//2)*RATE/NFFT;bins=[]
    for f in fr:
        b=int(np.argmin(abs(bf-f)))
        if not bins or b>bins[-1]:bins.append(b)
    F=np.zeros((NFFT//2,len(bins)-2),np.float32)
    for i in range(len(bins)-2):
        l,c,r=bins[i:i+3]
        if r-l<2:F[l,i]=1
        else:
            F[l:c,i]=(np.arange(l,c)-l)/(c-l);F[c,i]=1;e=min(r,NFFT//2);F[c+1:e,i]=(r-np.arange(c+1,e))/(r-c)
        F[:,i]/=F[:,i].sum() or 1
    return F
FB=bank();WIN=np.hanning(NFFT).astype(np.float32)
def features(x):
    n=1+len(x)//HOP;p=np.pad(x.astype(np.float32),(NFFT//2,NFFT))
    out=np.zeros((n,FB.shape[1]),np.float32)
    for a in range(0,n,4000):
        idx=np.arange(a,min(n,a+4000))[:,None]*HOP+np.arange(NFFT)
        out[a:a+4000]=np.log10(1+np.abs(np.fft.rfft(p[idx]*WIN,axis=1))[:,:NFFT//2]@FB)
    return out
def load(p):
    x,r=sf.read(p,dtype='float32',always_2d=True);assert r==RATE,(p,r);return x.mean(1)
def peaks(act,th):
    n=len(act);P=np.pad(act,(10,1),'edge');cs=np.concatenate([[0],np.cumsum(P.astype(np.float64))])
    pr=np.maximum(0,act-(cs[12:12+n]-cs[:n])/12)
    Q=np.pad(pr,(2,1),'edge');m=np.max([Q[i:i+n] for i in range(4)],0)
    i=np.where((pr>=th)&(pr>=m)&(pr>0))[0]
    if len(i)==0:return i,pr
    g=np.split(i,np.where(np.diff(i)>2)[0]+1);return np.array([q[np.argmax(pr[q])] for q in g]),pr
def match(ref,est,tol=.05):
    # greedy one-to-one matching in time order -> list of (iref,iest)
    i=j=0;out=[]
    while i<len(ref) and j<len(est):
        d=est[j]-ref[i]
        if abs(d)<=tol:out.append((i,j));i+=1;j+=1
        elif d<0:j+=1
        else:i+=1
    return out
