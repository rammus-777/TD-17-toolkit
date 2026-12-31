"""
7_train_latin.py - train the Latin percussion listener
======================================================
    python 7_train_latin.py round1 800                     learn the sounds, starting from step 3's drum model
    python 7_train_latin.py round2 1200 lat_round1.pt      then full band patterns; the app uses this one
Both are tested on a sound bank that neither round trained on.
"""
import torch,time,random,pickle,sys
from data import Sampler,mdb;import data
from evalm import *
LC=__import__('6_latin_data').LC
nc=len(LC);data.NC=nc;torch.set_num_threads(4);torch.manual_seed(0)
name,STEPS,START=sys.argv[1],int(sys.argv[2]),(sys.argv[3] if len(sys.argv)>3 else None)
def ds(p):
    o=[]
    for f,ev in pickle.load(open(p,'rb')):
        Y,V=data.targets(len(f),[(t+.01*SH,c,v*127) for t,c,v in ev]);o.append(dict(f=f,Y=Y,V=V,ev=[(t+.01*SH,c,v) for t,c,v in ev]))
    return o
SH=1   # labels 10 ms later, which is where the features peak
tr=ds(f'lat_{name}.pkl')+(ds('lat_round1.pkl')[:1500] if START else []);te=ds('lat_test.pkl');S=Sampler(tr,seed=1);m=from_adtof();m.load_state_dict(torch.load('s1.pt'));m.out=nn.Linear(120,nc);m.vel=nn.Linear(120,nc);nn.init.constant_(m.out.bias,-3)
if START:m.load_state_dict(torch.load(START))
LR=[2e-4,5e-4,1e-3] if START else [3e-4,7e-4,3e-3]   # gentler steps in round 2
M=mdb();neg=[M['drum_only',n]['f'] for _,n in M if _=='drum_only']
g=[{'params':m.cnn.parameters(),'lr':LR[0]},{'params':m.gru.parameters(),'lr':LR[1]},{'params':list(m.out.parameters())+list(m.vel.parameters()),'lr':LR[2]}]
opt=torch.optim.AdamW(g,weight_decay=1e-3);sch=torch.optim.lr_scheduler.OneCycleLR(opt,LR,total_steps=STEPS,pct_start=.1);t=time.time();L=0
for i in range(STEPS):
    m.train();x,y,v=S.batch(16);o,ve,_=m(x,.15);l=F.binary_cross_entropy_with_logits(o,y,pos_weight=torch.tensor(2.5))*20;w=(y>=.99)&(v>0);l=l+((ve-v)[w]**2).mean()*2
    opt.zero_grad();l.backward();nn.utils.clip_grad_norm_(m.parameters(),2);opt.step();sch.step();L+=l.item()
    if i%50==49:print(i+1,round(L/50,3),int(time.time()-t),flush=True);L=0
    if i%400==399 or i==STEPS-1:
        torch.save(m.state_dict(),f'lat_{name}.pt');show(score([(run(m,d['f'])[0],[sorted(e[0] for e in d['ev'] if e[1]==c) for c in range(nc)]) for d in te]),LC)
        fp=[len(peaks(run(m,f)[0][:,c],.4)[0]) for f in neg[:12] for c in range(nc)];print('false hits/min on plain drum kits',round(sum(fp)/sum(len(f) for f in neg[:12])*6000,1),flush=True)
