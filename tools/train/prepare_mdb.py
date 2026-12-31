"""
prepare_mdb.py - the MDB recordings, plus ADTOF's own opinion of each
=====================================================================
Prints how well plain ADTOF does, the "before" score.
"""
import glob,os,collections,numpy as np,onnxruntime as ort,pickle
from feat import *
M='../../models/';S=[ort.InferenceSession(M+f'adtof-{p}.onnx') for p in('cnn','rnn')]
def adtof(f):
    q=S[0].run(None,{'spec':f[None]})[0];return S[1].run(None,{'seq0':q})[0][0],q[:,0]
TH=[.22,.24,.32,.22,.30];C=['KD','SD','TT','HH','CY']
if __name__=='__main__':
    R='MDB Drums/';D={};tot=collections.defaultdict(lambda:[0,0,0])
    for mode in('drum_only','full_mix'):
        tot=np.zeros((5,3))
        for p in sorted(glob.glob(R+f'audio/{mode}/*.wav')):
            n=os.path.basename(p).split('_')[1]
            a=glob.glob(R+f'annotations/subclass/MusicDelta_{n}_*')[0];lab=[(float(l.split()[0]),l.split()[1]) for l in open(a) if l.strip()]
            cl=[(float(l.split()[0]),l.split()[1]) for l in open(a.replace('subclass','class')) if l.strip()]
            f=features(load(p));act,_=adtof(f);D[mode,n]=dict(f=f,act=act,sub=lab,cl=cl)
            for c in range(5):
                ref=sorted(t for t,k in cl if k==C[c]);e=peaks(act[:,c],TH[c])[0]/100;m=match(ref,e);tot[c]+=[len(m),len(ref),len(e)]
        print(mode)
        for c in range(5):m,r,e=tot[c];print(C[c],f'P {m/e:.3f} R {m/r:.3f} F {2*m/(r+e):.3f} n {int(r)}')
        m,r,e=tot.sum(0);print('ALL',f'P {m/e:.3f} R {m/r:.3f} F {2*m/(r+e):.3f}')
    pickle.dump(D,open('mdb.pkl','wb'))

    # The same recordings with some of the band leaking in.
    O={}
    for p in sorted(glob.glob(R+'audio/drum_only/*.wav')):
        n=os.path.basename(p).split('_')[1];d=load(p);f=load(glob.glob(R+f'audio/full_mix/MusicDelta_{n}_*')[0]);m=min(len(d),len(f))
        for a in(.15,.45):O[a,n]=features(d[:m]+a*f[:m]).astype(np.float16)
    pickle.dump(O,open('mids.pkl','wb'))
