"""
15_train_more_percussion.py - teach the percussion model muted congas and the cuica
===================================================================================
Starts from the finished model of 7_train_latin.py, adds three outputs, and carries on.
A third of each batch is the old practice material, so it doesn't forget.
    python 15_train_more_percussion.py 1200 latin_more.pt lfin
Then: python export_onnx.py latin_more.pt latin-more 19
"""
import sys,time,pickle,glob,os;pass
import torch;from data import Sampler;import data;from evalm import *
NC=19;data.NC=NC;torch.manual_seed(0);T=int(os.environ.get('TH','4'));torch.set_num_threads(T)
LC=['congaSlap','congaHigh','congaLow','bongoHigh','bongoLow','timbaleHigh','timbaleLow','cowbell','agogoHigh','agogoLow','claves','woodblock','guiro','shaker','tambourine','triangle','congaMute','cuicaHigh','cuicaLow']
def old(p,n=None):
    o=[]
    for f,ev in pickle.load(open(p,'rb'))[:n]:
        e=[(t+.01,2 if c==19 else c,v) for t,c,v in ev];Y,V=data.targets(len(f),[(t,c,v*127) for t,c,v in e]);o.append(dict(f=f,Y=Y,V=V,ev=e))
    return o
def grow(ck):
    m=from_adtof();m.out=nn.Linear(120,16);m.vel=nn.Linear(120,16);m.load_state_dict(torch.load(ck))
    for k in('out','vel'):
        a=getattr(m,k);b=nn.Linear(120,NC)
        with torch.no_grad():b.weight[:16]=a.weight;b.bias[:16]=a.bias;b.weight[16]=a.weight[0]*.5;b.bias[16]=a.bias[0]-1;b.bias[17:]=-4
        setattr(m,k,b)
    return m
def load(ck):
    m=from_adtof();m.out=nn.Linear(120,NC);m.vel=nn.Linear(120,NC);m.load_state_dict(torch.load(ck));return m.eval()
if __name__=='__main__':
    STEPS=int(sys.argv[1]);OUT=sys.argv[2];t=time.time()
    SA=Sampler(sum([old(p) for p in sorted(glob.glob(sys.argv[3]+'_*.pkl'))],[]),seed=5);SB=Sampler(old('lat_round2.pkl',1500),seed=6);m=grow('lat_round2.pt');LR=[2e-4,5e-4,2e-3]
    print('data',len(SA.ds),len(SB.ds),int(time.time()-t))
    opt=torch.optim.AdamW([{'params':m.cnn.parameters(),'lr':LR[0]},{'params':m.gru.parameters(),'lr':LR[1]},{'params':list(m.out.parameters())+list(m.vel.parameters()),'lr':LR[2]}],weight_decay=1e-3)
    sch=torch.optim.lr_scheduler.OneCycleLR(opt,LR,total_steps=STEPS,pct_start=.15);t=time.time();L=0
    for i in range(STEPS):
        m.train();x,y,v=[torch.cat(z) for z in zip(SA.batch(11),SB.batch(5))];o,ve,_=m(x,.15);l=F.binary_cross_entropy_with_logits(o,y,pos_weight=torch.tensor(2.5))*20;w=(y>=.99)&(v>0);l=l+((ve-v)[w]**2).mean()*2
        opt.zero_grad();l.backward();nn.utils.clip_grad_norm_(m.parameters(),2);opt.step();sch.step();L+=l.item()
        if i%50==49:print(i+1,round(L/50,3),int(time.time()-t),flush=True);L=0
        if i%200==199 or i==STEPS-1:torch.save(m.state_dict(),OUT)
