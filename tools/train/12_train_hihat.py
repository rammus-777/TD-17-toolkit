"""
12_train_hihat.py - learn to hear a half-open hi-hat
====================================================
The model sees 0.6 seconds around one hi-hat hit, and next to it the AVERAGE hi-hat hit of
the same song, so it can compare. It answers closed, half-open, open or foot.
    python 12_train_hihat.py vd 500 1 0      a fair test: trained without the kit "vd", then tested on it
    python 12_train_hihat.py - 500 1 0       no kit held back; also makes models/hats.onnx for the app
"""
import sys,pickle,numpy as np,torch,torch.nn as nn,torch.nn.functional as F;torch.set_num_threads(1)
A,Z=-4,56       # slices of 10 ms, from just before the hit to 0.55 s after it
SN=['kick','snare','sideStick','hihat','hihatOpen','hhfoot','tomHigh','tomMid','tomFloor','crash','ride','rideBell','rimshot','hihatHalf','rideCrash','tomCrossStick','hat34']
def patch(f,i):
    o=np.zeros((Z-A,84),np.float32);a,b=max(0,i+A),min(len(f),i+Z)
    if b>a:o[a-i-A:b-i-A]=f[a:b]
    return o
H=['hihat','hihatHalf','hihatOpen','hhfoot']
def songs_made(files,keep=lambda k:True):
    O=[]
    for p in files:
        for d in pickle.load(open(p,'rb')):
            hs=[(int(round(t*100)),H.index(SN[c]) if SN[c] in H else -1,k) for t,c,r,k in d['ev'] if SN[c] in('hihat','hihatHalf','hihatOpen','hhfoot','hat34') and r>.12]
            if hs:O.append(dict(f=d['f'],h=hs,kit=hs[0][2],src='made'))
    return O
def songs_td():
    return [dict(f=d['f'],h=[(int(round(t*100)),H.index(s),d['kit']) for t,s,c in d['h']],kit=d['kit'],src='td',split=d['split']) for d in pickle.load(open('hat_td17.pkl','rb')) if len(d['h'])>3]
def ctx(s):
    q=[i for i,l,_ in s['h'] if l!=3] or [i for i,_,_ in s['h']];q=q[::max(1,len(q)//60)];return np.mean([patch(s['f'],i) for i in q],0)
class Hat(nn.Module):
    def __init__(s,c=2,w=24):
        super().__init__();s.c=nn.Sequential(nn.Conv2d(c,w,5,stride=(2,2),padding=2),nn.BatchNorm2d(w),nn.ReLU(),nn.Conv2d(w,w*2,3,stride=2,padding=1),nn.BatchNorm2d(w*2),nn.ReLU(),nn.Conv2d(w*2,w*2,3,stride=2,padding=1),nn.BatchNorm2d(w*2),nn.ReLU());s.l=nn.Sequential(nn.Dropout(.3),nn.Linear(w*2*8*11,48),nn.ReLU(),nn.Dropout(.3),nn.Linear(48,4))
    def forward(s,x):return s.l(s.c((x-.4)*1.5).flatten(1))
def aug2(x,r):
    n=len(x);m=10**x-1;m*=10**((np.stack([np.interp(np.arange(84),np.linspace(0,83,6),r.normal(0,4,6)) for _ in range(n)])+r.uniform(-14,10,(n,1)))/20)[:,None,None].astype(np.float32)
    sh=r.integers(-2,3,n)
    for q in(-2,-1,1,2):m[sh==q]=np.roll(m[sh==q],q,3)
    k=r.random(n)<.5;g=10**np.stack([np.interp(np.arange(84),np.linspace(0,83,8),r.uniform(-2.8,-.5,8)) for _ in range(k.sum())])[:,None];a=m[k];a[:,0]+=g*r.gamma(2,.5,a[:,0].shape);a[:,1]+=g;m[k]=a
    return np.log10(1+np.maximum(m,0)).astype(np.float32)
def fit(S,steps,C=2,seed=0,bs=160):
    r=np.random.default_rng(seed);torch.manual_seed(seed);m=Hat(C);o=torch.optim.AdamW(m.parameters(),2e-3,weight_decay=.01);sch=torch.optim.lr_scheduler.OneCycleLR(o,4e-3,steps)
    by={}
    for j,s in enumerate(S):
        if 'c' not in s:s['c']=ctx(s)
        for i,l,k in s['h']:
            if l>=0:by.setdefault((s['src'],l),{}).setdefault(k,[]).append((j,i))
    G=[(k,list(v.values())) for k,v in by.items()];w=np.array([1. if k[1]<3 else .7 for k,_ in G]);w/=w.sum()
    for st in range(steps):
        X=np.zeros((bs,2,Z-A,84),np.float32);y=np.zeros(bs,int)
        for b,g in enumerate(r.choice(len(G),bs,p=w)):
            (_,l),v=G[g];q=v[r.integers(len(v))];j,i=q[r.integers(len(q))];X[b,0]=patch(S[j]['f'],i+r.integers(-2,3));X[b,1]=S[j]['c'];y[b]=l
        X=aug2(X,r)[:,:C];loss=F.cross_entropy(m(torch.tensor(X)),torch.tensor(y),label_smoothing=.05);loss.backward();o.step();sch.step();o.zero_grad()
    return m.eval()
COL=1
def say(ms,S,C=2,lim=600,seed=0,name=''):
    r=np.random.default_rng(seed);J=[(j,i,l) for j,s in enumerate(S) for i,l,_ in s['h'] if l>=0];J=[J[q] for l in range(4) for q in r.permutation([a for a,z in enumerate(J) if z[2]==l])[:lim]]
    for s in S:
        if 'c' not in s:s['c']=ctx(s)
    X=np.stack([np.stack([patch(S[j]['f'],i),S[j]['c']]) for j,i,_ in J])[:,:C];y=np.array([l for *_,l in J])
    with torch.no_grad():p=np.mean([torch.softmax(torch.cat([m(torch.tensor(X[a:a+400])) for a in range(0,len(X),400)]),1).numpy() for m in ms],0)
    q=p.argmax(1);print(f'{name:22s}',' | '.join(f'{H[l][:9]} n{(y==l).sum()} -> '+' '.join(f'{(q[y==l]==k).mean()*100:3.0f}' for k in range(4)) for l in range(4) if (y==l).any()),'|| half called at .5/.65/.8:',' '.join('/'.join(f'{(p[y==l,COL]>h).mean()*100:.0f}' for l in range(4) if (y==l).any()) for h in(.5,.65,.8)),flush=True);return p,y
if __name__=='__main__':
    k,steps,C,seed=sys.argv[1],int(sys.argv[2]),1+int(sys.argv[3]),int(sys.argv[4])
    M=songs_made([f'tr_{i}.pkl' for i in(1,2,3,4)]);T=songs_td();kits=sorted({s['kit'] for s in T});hk=set(kits[::6])      # every sixth TD-17 kit is kept for testing
    m=fit([s for s in M if s['kit']!=k]+[s for s in T if s['kit'] not in hk and s['split']=='train'],steps,C,seed)
    torch.save(m.state_dict(),f'hat_{k}_{C}_{seed}.pt')
    if k!='-':say([m],[s for s in M if s['kit']==k],C,name=k)
    say([m],songs_made(['sal_9.pkl']),C,name='Salamander kit');say([m],[s for s in T if s['kit'] in hk],C,name='TD-17, kits kept back')
    if k=='-':      # the file the app uses: the same, trained on every TD-17 kit
        m=fit(M+[s for s in T if s['split']=='train'],1100,2,1)
        torch.onnx.export(m,torch.rand(5,2,Z-A,84),'../../models/hats.onnx',input_names=['hits'],output_names=['scores'],dynamic_axes={'hits':{0:'n'},'scores':{0:'n'}},opset_version=17,dynamo=False)
