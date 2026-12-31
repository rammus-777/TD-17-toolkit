"""
model.py - the network
======================
The same shape as ADTOF (two blocks of "listening" layers, then three
"memory" layers that read the song in both directions), with new output layers:
  out  13 likelihoods, one per drum in CL        vel  how hard each was hit
from_adtof() starts from ADTOF's trained weights instead of from nothing. That's
called fine-tuning: the network already knows what drums sound like, so it
needs hours of training instead of weeks.
"""
import sys,torch,torch.nn as nn,torch.nn.functional as F,numpy as np
CL=['kick','snare','sideStick','hihat','hihatOpen','hhfoot','tomHigh','tomMid','tomFloor','crash','ride','rideBell','rimshot']
GROUP=[0,1,1,3,3,3,2,2,2,4,4,4,1]   # fine class -> ADTOF class
class Net(nn.Module):
    """ADTOF's Frame-RNN with a new output layer: 13 drums + how hard each was hit."""
    def __init__(s,nout=13):
        super().__init__();c=[]
        for a,b in((1,32),(32,64)):
            c.append(nn.ModuleDict(dict(c1=nn.Conv2d(a,b,3,padding=1),b1=nn.BatchNorm2d(b,eps=1e-3),c2=nn.Conv2d(b,b,3,padding=1),b2=nn.BatchNorm2d(b,eps=1e-3))))
        s.cnn=nn.ModuleList(c);s.gru=nn.ModuleList([nn.GRU(640 if i==0 else 120,60,bidirectional=True,batch_first=True) for i in range(3)])
        s.out=nn.Linear(120,nout);s.vel=nn.Linear(120,nout);s.old=nn.Linear(120,5)
    def feats(s,x,p=0.):
        x=x[:,None]
        for m in s.cnn:
            x=m['b1'](F.relu(m['c1'](x)));x=m['b2'](F.relu(m['c2'](x)))
            n=x.shape[3];ow=(n+2)//3;nd=(ow-1)*3+3-n;x=F.max_pool2d(F.pad(x,(nd//2,nd-nd//2)),(1,3));x=F.dropout(x,p*.6,s.training)
        x=x.permute(0,2,3,1).flatten(2)
        for g in s.gru:x=F.dropout(g(x)[0],p,s.training)
        return x
    def forward(s,x,p=0.):
        h=s.feats(x,p);return s.out(h),s.vel(h),s.old(h)
def from_adtof():
    import re
    src=open('../build_adtof_onnx.py').read();ns={}
    exec(src[src.index('import collections'):src.index('import numpy as np, onnx')],ns)
    W={k:torch.tensor(v) for k,v in ns['read_pth']('ADTOF-pytorch/data/adtof_frame_rnn_pytorch_weights.pth').items()}
    m=Net();sd=m.state_dict();
    for b in(0,1):
        for a,k in((0,'c1'),(2,'b1'),(3,'c2'),(5,'b2')):
            for q in list(sd):
                if q.startswith(f'cnn.{b}.{k}.') and 'num_b' not in q:sd[q]=W[f'cnn_blocks.{b}.{a}.'+q.split('.')[-1]]
    for q in list(sd):
        if q.startswith('gru.'):sd[q]=W[q.replace('gru.','gru_layers.',1)]
    ow,ob=W['output_layer.weight'],W['output_layer.bias'];sd['old.weight'],sd['old.bias']=ow,ob
    g=torch.tensor(GROUP);sd['out.weight'],sd['out.bias']=ow[g].clone(),ob[g].clone()-1.
    m.load_state_dict(sd);return m
