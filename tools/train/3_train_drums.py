"""
3_train_drums.py - teach ADTOF the detailed drums, from the TD-17 recordings
============================================================================
About 70 minutes on 4 processor cores. Writes s1.pt. Every 400 steps it prints a
score: F is the usual one, 1 = every hit found and nothing extra.
(The thresholds in these printouts are the best for each drum, so they flatter;
5_evaluate.py is the fair test.)
"""
import torch,time,random
from data import *;from evalm import *
torch.set_num_threads(3);torch.manual_seed(0)
tr=egmd({'train'});va=egmd({'validation'});random.Random(0).shuffle(va);va=va[:30];print(len(tr),len(va),flush=True)
M=mdb();S=Sampler(tr);m=from_adtof();N=2600
import collections
opt=torch.optim.AdamW([{'params':m.cnn.parameters(),'lr':3e-4},{'params':m.gru.parameters(),'lr':7e-4},{'params':list(m.out.parameters())+list(m.vel.parameters()),'lr':3e-3}],weight_decay=1e-3)
sch=torch.optim.lr_scheduler.OneCycleLR(opt,[3e-4,7e-4,3e-3],total_steps=N,pct_start=.1)
pw=torch.tensor([2,2,3,2,3,3,3,3,3,3,2.,3,2.5]);t=time.time();L=0
for i in range(N):
    m.train();x,y,v=S.batch(16);o,ve,_=m(x,.15)
    l=F.binary_cross_entropy_with_logits(o,y,pos_weight=pw)*20;w=(y>=.99)&(v>0);l=l+((ve-v)[w]**2).mean()*2
    opt.zero_grad();l.backward();nn.utils.clip_grad_norm_(m.parameters(),2);opt.step();sch.step();L+=l.item()
    if i%50==49:print(i+1,round(L/50,3),int(time.time()-t),flush=True);L=0
    if i%400==399 or i==N-1:
        torch.save(m.state_dict(),'s1.pt')
        print('EGMD val');show(score([(run(m,d['f'])[0],fineref(d['ev'])) for d in va]),CL)
        A=[(run(m,M[k]['f'])[0],M[k]['ev']) for k in M if k[0]=='drum_only'];print('MDB fine');show(score([(a,fineref(e)) for a,e in A]),CL)
        print('MDB group');show(score([(gmax(a),groupref(e)) for a,e in A]),GN)
