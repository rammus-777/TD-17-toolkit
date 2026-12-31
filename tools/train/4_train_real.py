"""
4_train_real.py - then adapt it to real acoustic drums
======================================================
MDB Drums: 23 recordings annotated by hand (Southall, Wu, Lerch and Hockman,
CC BY-NC-SA 4.0). Half of each batch is MDB, half is still E-GMD.
    python 4_train_real.py 350 0,1,2     three models, each trained WITHOUT a third
                                         of the recordings, to test on that third
    python 4_train_real.py 350 3         the one the app uses, trained on all 23
Needs mdb.pkl and mids.pkl from prepare_mdb.py. Mids are the drums with some of
the band leaking in, like the drums stem of a split song.
"""
# stage 2: adapt to real acoustic drums; 3 folds so every test recording is one it never trained on
import torch,time,random,sys,pickle
from data import *;from evalm import *
torch.set_num_threads(4);torch.manual_seed(0)
M=mdb();mids=pickle.load(open('mids.pkl','rb'));names=sorted({n for _,n in M});random.Random(3).shuffle(names)
ds=egmd({'train'});SE=Sampler(ds,seed=5)
def real(ns):
    o=[]
    for n in ns:
        for k in('drum_only','full_mix',.15,.45):
            f=M[k,n]['f'] if isinstance(k,str) else mids[k,n];Y=M['drum_only',n]['Y'];m=min(len(f),len(Y));o.append(dict(f=f[:m],Y=Y[:m],V=None,ev=[e for e in M['drum_only',n]['ev'] if e[0]<m/100-.1]))
    return o
pw=torch.tensor([2,2,3,2,3,3,3,3,3,3,2.,3,2.5]);STEPS=int(sys.argv[1]);res={}
for fold in [int(x) for x in sys.argv[2].split(',')]:
    test=names[fold::3] if fold<3 else [];SR=Sampler(real([n for n in names if n not in test]),seed=fold)
    m=from_adtof();m.load_state_dict(torch.load('s1.pt'));opt=torch.optim.AdamW(m.parameters(),lr=3e-4,weight_decay=1e-3);sch=torch.optim.lr_scheduler.OneCycleLR(opt,3e-4,total_steps=STEPS,pct_start=.15);t=time.time();L=0
    for i in range(STEPS):
        m.train();a=SE.batch(8);b=SR.batch(8);x,y,v=[torch.cat(q) for q in zip(a,b)];o,ve,_=m(x,.2)
        l=F.binary_cross_entropy_with_logits(o,y,pos_weight=pw,reduction='none');l[8:,:,12]=0;l=l.mean()*20;w=(y>=.99)&(v>0);l=l+((ve-v)[w]**2).mean()*2
        opt.zero_grad();l.backward();nn.utils.clip_grad_norm_(m.parameters(),2);opt.step();sch.step();L+=l.item()
        if i%50==49:print(fold,i+1,round(L/50,3),int(time.time()-t),flush=True);L=0
    torch.save(m.state_dict(),f's2_{fold}.pt')
    for n in test:
        for k in('drum_only','full_mix',.15,.45):res[k,n]=run(m,M[k,n]['f'] if isinstance(k,str) else mids[k,n])[0]
    if test:pickle.dump(res,open('cv.pkl','wb'))
