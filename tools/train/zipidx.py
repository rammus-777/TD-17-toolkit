"""
zipidx.py - fetch single files out of a huge zip on the web
===========================================================
E-GMD is one 96 GB zip. A zip keeps a table of contents at its end, and web
servers can send just part of a file, so we read the table and then fetch only
the recordings we want (about 5 GB).
"""
import struct,subprocess,zlib,pickle,os
URL='https://storage.googleapis.com/magentadata/datasets/e-gmd/v1.0.0/e-gmd-v1.0.0.zip'
SIZE=96422999145
def rng(a,b):
    for _ in range(4):
        p=subprocess.run(['curl','-sS','--fail','-m','120','-r',f'{a}-{b}',URL],capture_output=True)
        if p.returncode==0 and len(p.stdout)==b-a+1:return p.stdout
    raise IOError(p.stderr[:200])
def index():
    if os.path.exists('egmd/idx.pkl'):return pickle.load(open('egmd/idx.pkl','rb'))
    t=rng(SIZE-70000,SIZE-1);i=t.rfind(b'PK\x06\x06');n,sz,off=struct.unpack('<QQQ',t[i+32:i+56])
    d=rng(off,off+sz-1);out={};p=0
    while p<len(d) and d[p:p+4]==b'PK\x01\x02':
        m=struct.unpack('<HHHHHHIIIHHHHHII',d[p+4:p+46]);meth=m[3];cs,us,nl,xl,cl=m[7],m[8],m[9],m[10],m[11];lo=m[15]
        name=d[p+46:p+46+nl].decode();x=d[p+46+nl:p+46+nl+xl];q=0
        while q+4<=len(x):
            a,b=struct.unpack('<HH',x[q:q+4])
            if a==1:
                v=x[q+4:q+4+b];k=0
                if us==0xffffffff:us=struct.unpack('<Q',v[k:k+8])[0];k+=8
                if cs==0xffffffff:cs=struct.unpack('<Q',v[k:k+8])[0];k+=8
                if lo==0xffffffff:lo=struct.unpack('<Q',v[k:k+8])[0]
            q+=4+b
        out[name]=(meth,cs,us,lo);p+=46+nl+xl+cl
    pickle.dump(out,open('egmd/idx.pkl','wb'));return out
def get(e):
    meth,cs,us,lo=e;b=rng(lo,lo+cs+30+1000-1);nl,xl=struct.unpack('<HH',b[26:30]);d=b[30+nl+xl:30+nl+xl+cs]
    return zlib.decompress(d,-15) if meth==8 else d
