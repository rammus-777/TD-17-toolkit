"""
5_evaluate.py - the fair test
=============================
Every recording is scored by a model that never trained on it, with thresholds
chosen on the other recordings too. "fine" = the right drum at the right time;
"5grp" = only kick / snare / toms / hi-hat / cymbals.
"""
import pickle,numpy as np,torch,random,os,sys
torch.set_num_threads(2)
from data import mdb;from evalm import *;from decode import *
import onnxruntime as ort
M=mdb();cv=pickle.load(open('cv.pkl','rb'));names=sorted({n for _,n in M});random.Random(3).shuffle(names);G=np.array(GROUP)
mids=pickle.load(open('mids.pkl','rb'))
from prepare_mdb import adtof
if not os.path.exists('adt.pkl'):
    pickle.dump({k:adtof(mids[k].astype(np.float32))[0] for k in mids},open('adt.pkl','wb'))
AD=pickle.load(open('adt.pkl','rb'));AD.update({k:M[k]['act'] for k in M})
def blend(a,b,w):
    a=a.astype(np.float32);n=min(len(a),len(b));a,b=a[:n],b[:n];g=gmax(a);return a*(((1-w)*g+w*b)/np.maximum(g,1e-3))[:,G]
REFS={n:M['drum_only',n]['ev'] for n in names}
def go(kind,w,show_=False,sets=None):
    act={n:blend(cv[kind,n],AD[kind,n],w) for n in names if (kind,n) in cv};D={};ths=[]
    for f in range(3):
        te=[n for n in names[f::3] if n in act];th=tune([(act[n],REFS[n]) for n in act if n not in te]);ths.append(th)
        for n in te:D[n]=decode(act[n],th)
    R=fscore([(D[n],REFS[n]) for n in D]);R5=fscore([(D[n],REFS[n]) for n in D],GROUP);f=lambda R:(lambda T:2*T[0]/(T[1]+T[2]))(sum(R.values()))
    print(kind,'w',w,'fine',round(f(R),3),'5grp',round(f(R5),3),ths if show_ else '',flush=True)
    if show_:table(R,CL);table(R5,GN)
    return act
from feat import load,match
def micro(R):T=sum(R.values());return round(2*T[0]/(T[1]+T[2]),4)
W=.4;A={(k,n):blend(cv[k,n],AD[k,n],W) for k in('drum_only',.15,.45) for n in names}
base=[.44,.22,.32,.4,.24,.3]
for bell in(1,.75,.5):
  for ss in(1,.75):
    w=np.ones(13);w[11]=bell;w[2]=ss
    print('bell',bell,'sidestick',ss,[micro(fscore([(decode(A[k,n],base,w),REFS[n]) for n in names])) for k in('drum_only',.15,.45)])
def tune2(items,w):
    th=list(base)
    for i,s in enumerate(SETS):
        b=(-1,)
        for h in np.arange(.12,.62,.04):
            t=[9]*6;t[i]=h;f=micro(fscore([(decode(a,t,w),[x for x in r if x[1] in s]) for a,r in items]));b=max(b,(f,round(float(h),2)))
        th[i]=b[1]
    return th
w=np.ones(13);w[11]=.5
print('thresholds from all kinds',tune2([(A[k,n],REFS[n]) for k in A for k,n in [k]],w))
# nested: thresholds from other folds, all kinds
for k in('drum_only',.15,.45):
    D=[]
    for f in range(3):
        te=names[f::3];th=tune2([(A[q,n],REFS[n]) for q in('drum_only',.15,.45) for n in names if n not in te],w);D+=[(decode(A[k,n],th,w),REFS[n]) for n in te]
    print(k,'nested',micro(fscore(D)),micro(fscore(D,GROUP)));
    if k=='drum_only':table(fscore(D),CL);table(fscore(D,GROUP),GN)
