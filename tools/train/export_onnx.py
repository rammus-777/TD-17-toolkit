"""
export_onnx.py - a trained model -> two files the browser can run
=================================================================
    python export_onnx.py s2_3.pt drums 13
    python export_onnx.py lat_all_train.pt latin 16
Prints the largest difference between the two versions (should be about 0.0000003).
"""
# checkpoint -> two ONNX files the browser can run; usage: export.py ckpt name nout
import sys,torch,numpy as np,onnxruntime as ort,onnx
from model import *
class A(nn.Module):
    def __init__(s,m):super().__init__();s.m=m
    def forward(s,x):
        x=x[:,None]
        for m in s.m.cnn:
            x=m['b1'](F.relu(m['c1'](x)));x=m['b2'](F.relu(m['c2'](x)))
            n=x.shape[3];ow=(n+2)//3;nd=(ow-1)*3+3-n
            # joined zeros, not a Pad: ONNX Runtime would merge a Pad into MaxPool as minus infinity
            z=torch.zeros_like(x[...,:1])
            if nd//2:x=torch.cat([z]*(nd//2)+[x],3)
            if nd-nd//2:x=torch.cat([x]+[z]*(nd-nd//2),3)
            x=F.max_pool2d(x,(1,3))
        return x.permute(2,0,3,1).flatten(2)
class B(nn.Module):
    def __init__(s,m):super().__init__();s.m=m
    def forward(s,h):
        for g in s.m.gru:
            g.batch_first=False;h=g(h)[0]
        h=h.transpose(0,1);return torch.sigmoid(s.m.out(h)),s.m.vel(h)
def export(ck,name,nout,out='../../models/'):
    m=from_adtof(); 
    if nout!=13:m.out=nn.Linear(120,nout);m.vel=nn.Linear(120,nout)
    m.load_state_dict(torch.load(ck));m.eval();x=torch.rand(1,300,84)*.8;a,b=A(m).eval(),B(m).eval()
    with torch.no_grad():
        torch.onnx.export(a,x,out+name+'-cnn.onnx',input_names=['spec'],output_names=['seq0'],dynamic_axes={'spec':{1:'T'},'seq0':{0:'T'}},opset_version=17,dynamo=False)
        h=a(x);torch.onnx.export(b,h,out+name+'-rnn.onnx',input_names=['seq0'],output_names=['activations','hardness'],dynamic_axes={'seq0':{0:'T'},'activations':{1:'T'},'hardness':{1:'T'}},opset_version=17,dynamo=False)
        for g in m.gru:g.batch_first=True
        x=torch.rand(1,777,84);r=m(x)
    q=ort.InferenceSession(out+name+'-cnn.onnx').run(None,{'spec':x.numpy()})[0];y=ort.InferenceSession(out+name+'-rnn.onnx').run(None,{'seq0':q})
    print(name,'max difference',abs(y[0]-torch.sigmoid(r[0]).numpy()).max(),abs(y[1]-r[1].numpy()).max(),[__import__('os').path.getsize(out+name+p)//1024 for p in('-cnn.onnx','-rnn.onnx')],'KB')
if __name__=='__main__':export(sys.argv[1],sys.argv[2],int(sys.argv[3]))
