"""
9_train_mixed.py - get the finished drum model used to percussion it should ignore
==================================================================================
Starts from the models of 4_train_real.py (s2_*.pt) and carries on for a few minutes.
Half of each batch is ordinary drums, so it doesn't forget what it already knew.
    python 9_train_mixed.py 250 0 4      steps, which third to hold back, processor threads
    python 9_train_mixed.py 250 3 4      the one the app uses (3 = hold nothing back)
Folds 0, 1 and 2 never train on the songs they're tested on, as in step 4.
"""
import torch,time,random,sys,pickle
from data import *;from evalm import *
STEPS,fold,T=map(int,sys.argv[1:4]);torch.set_num_threads(T);torch.manual_seed(0)
M=mdb();mids=pickle.load(open('mids.pkl','rb'));names=sorted({n for _,n in M});random.Random(3).shuffle(names);test=names[fold::3] if fold<3 else []
def real(ns):
    o=[]
    for n in ns:
        for k in('drum_only','full_mix',.15,.45):
            f=M[k,n]['f'] if isinstance(k,str) else mids[k,n];Y=M['drum_only',n]['Y'];m=min(len(f),len(Y));o.append(dict(f=f[:m],Y=Y[:m],V=None,ev=[e for e in M['drum_only',n]['ev'] if e[0]<m/100-.1]))
    return o
X=pickle.load(open('kitmix.pkl','rb'))
SS=[(Sampler(egmd({'train'}),seed=5),4),(Sampler([d for d in X if d['song'] is None],seed=6),5),(Sampler([d for d in X if d['song'] and d['song'] not in test],seed=7),4),(Sampler(real([n for n in names if n not in test]),seed=fold),5)]
pw=torch.tensor([2,2,3,2,3,3,3,3,3,3,2.,3,2.5]);m=from_adtof();m.load_state_dict(torch.load(f's2_{fold}.pt'));opt=torch.optim.AdamW(m.parameters(),lr=3e-4,weight_decay=1e-3);sch=torch.optim.lr_scheduler.OneCycleLR(opt,3e-4,total_steps=STEPS,pct_start=.15);t=time.time();L=0
for i in range(STEPS):
    m.train();x,y,v=[torch.cat(q) for q in zip(*[s.batch(k) for s,k in SS])];o,ve,_=m(x,.2)
    l=F.binary_cross_entropy_with_logits(o,y,pos_weight=pw,reduction='none');l[9:,:,12]=0;l=l.mean()*20;w=(y>=.99)&(v>0);l=l+((ve-v)[w]**2).mean()*2
    opt.zero_grad();l.backward();nn.utils.clip_grad_norm_(m.parameters(),2);opt.step();sch.step();L+=l.item()
    if i%25==24:print(fold,i+1,round(L/25,3),int(time.time()-t),flush=True);L=0
torch.save(m.state_dict(),f's3_{fold}.pt')
