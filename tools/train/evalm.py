"""
evalm.py - running a model and printing score tables
"""
import numpy as np,torch
from feat import peaks,match
from model import *
GI=[[i for i,g in enumerate(GROUP) if g==k] for k in range(5)];GN=['KD','SD','TT','HH','CY']
def run(m,f):
    m.eval()
    with torch.no_grad():
        o,v,old=m(torch.tensor(f.astype(np.float32))[None]);return torch.sigmoid(o)[0].numpy(),v[0].numpy(),torch.sigmoid(old)[0].numpy()
def score(items,th=None):
    """items: [(act T x C, refs {c:[times]})] -> per class best threshold & F (or F at th)"""
    C=items[0][0].shape[1];R=[]
    for c in range(C):
        best=None
        for h in ([th[c]] if th is not None else np.arange(.06,.6,.04)):
            m=r=e=0
            for a,ref in items:
                E=peaks(a[:,c],h)[0]/100;m+=len(match(ref[c],E));r+=len(ref[c]);e+=len(E)
            F=2*m/max(1,r+e)
            if best is None or F>best[0]:best=(F,h,m,r,e)
        R.append(best)
    return R
def show(R,names):
    for n,(F,h,m,r,e) in zip(names,R):print(f'  {n:10s} F {F:.3f} P {m/max(1,e):.3f} R {m/max(1,r):.3f} n {r} th {h:.2f}')
    m,r,e=[sum(x[i] for x in R) for i in(2,3,4)];print(f'  ALL F {2*m/(r+e):.3f}',flush=True)
def fineref(ev):return [sorted(t for t,k,_ in ev if k==c) for c in range(13)]
def groupref(ev):return [sorted(t for t,k,_ in ev if k>=0 and GROUP[k]==c) for c in range(5)]
def gmax(a):return np.stack([a[:,g].max(1) for g in GI],1)
