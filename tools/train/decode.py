"""
decode.py - likelihoods -> hits, and scoring (the same rules as transcribe-core.js)
"""
import numpy as np
from feat import peaks,match
SETS=[[0],[1,12,2],[3,4,5],[6,7,8],[9],[10,11]]
def decode(act,th,w=None):
    """act T x 13 -> list of (t,class). One drum per set at a time: the likeliest."""
    out=[];w=np.ones(act.shape[1]) if w is None else w
    for s,h in zip(SETS,th):
        a=act[:,s];c=np.minimum(1,a.max(1));p,_=peaks(c.astype(np.float32),h)
        for i in p:
            loc=a[max(0,i-1):i+2].max(0)*w[s];out.append((i/100,s[int(np.argmax(loc))]))
    return out
def fscore(items,merge=None):
    """items [(dec list, ref list)], refs (t,c,..). merge maps classes -> group"""
    from collections import defaultdict
    R=defaultdict(lambda:np.zeros(3))
    g=(lambda c:c) if merge is None else (lambda c:merge[c])
    for d,r in items:
        cs={g(c) for _,c in d}|{g(e[1]) for e in r if e[1]>=0}
        for c in cs:
            a=sorted(e[0] for e in r if e[1]>=0 and g(e[1])==c);b=sorted(t for t,k in d if g(k)==c);b=[x for i,x in enumerate(b) if i==0 or x-b[i-1]>.03]
            R[c]+=[len(match(a,b)),len(a),len(b)]
    return R
def tune(items_act,grid=np.arange(.08,.7,.04)):
    """per set threshold maximizing micro-F of right drum at right time; items [(act,ref)]"""
    th=[]
    for i,s in enumerate(SETS):
        best=(-1,.3)
        for h in grid:
            m=r=e=0
            for a,ref in items_act:
                t=[9]*len(SETS);t[i]=h;D=decode(a,t);rr=[x for x in ref if x[1] in s]
                for v in fscore([(D,rr)]).values():m+=v[0];r+=v[1];e+=v[2]
            f=2*m/max(1,r+e)
            if f>best[0]:best=(f,h)
        th.append(round(float(best[1]),2))
    return th
def table(R,names,order=None):
    T=np.zeros(3)
    for c in sorted(R):
        m,r,e=R[c];T+=R[c]
        print(f'  {names[c]:10s} F {2*m/max(1,r+e):.3f} P {m/max(1,e):.3f} R {m/max(1,r):.3f} n {int(r)}')
    print(f'  ALL F {2*T[0]/(T[1]+T[2]):.3f} P {T[0]/T[2]:.3f} R {T[0]/T[1]:.3f}')
