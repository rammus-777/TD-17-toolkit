"""
13_freesound.py - fetch the conga and cuica recordings the sample libraries didn't have
=======================================================================================
WHY: a muted conga stroke and a slap are both short. To learn the difference, the model
needs recordings of players who labeled which was which. Freesound has them, and a copy of
Freesound is on Hugging Face (680 GB). This reads only the titles first, then only
the pieces of the files that hold the recordings we want (about 16 GB passes by, 15 MB is kept).
    python 13_freesound.py
Makes freesound/*.flac. Used for training: ramjac (CC BY 3.0), Sassaby (CC0), MrRentAPercussionist
(CC BY 4.0) and reinsamba (CC BY 4.0). The others are only for testing.
"""
import io,sys,requests,pyarrow.parquet as pq,pickle,time
from concurrent.futures import ThreadPoolExecutor
U='https://huggingface.co/datasets/benjamin-paine/freesound-laion-640k/resolve/main/data/'
S=requests.Session();S.mount('https://',requests.adapters.HTTPAdapter(pool_maxsize=24,max_retries=3))
class R(io.RawIOBase):
    def __init__(s,u):
        s.u=u;s.p=0;s.b={};r=S.head(u,allow_redirects=True,timeout=60);s.n=int(r.headers['content-length']);s.u=r.url
    def seekable(s):return True
    def readable(s):return True
    def tell(s):return s.p
    def seek(s,o,w=0):s.p=o if w==0 else s.p+o if w==1 else s.n+o;return s.p
    def get(s,a,n):
        for k in range(5):
            r=S.get(s.u,headers={'Range':f'bytes={a}-{a+n-1}'},timeout=120)
            if r.status_code==206:return r.content
            time.sleep(1+2*k)
        raise IOError(r.status_code)
    def read(s,n=-1):
        if n<0:n=s.n-s.p
        d=s.get(s.p,n);s.p+=len(d);return d
    def readinto(s,b):d=s.read(len(b));b[:len(d)]=d;return len(d)
def one(n):
    try:
        f=pq.ParquetFile(R(U+n));O=[]
        for g in range(f.num_row_groups):
            t=f.read_row_group(g,columns=['title','tags','license','freesound_id','username']).to_pydict()
            for i in range(len(t['title'])):O.append((n,g,i,t['title'][i],t['tags'][i],t['license'][i],t['freesound_id'][i],t['username'][i]))
        return O
    except Exception as e:return repr(e)[:200]
import re,os
WANT={'ramjac','Sassaby','reinsamba','MrRentAPercussionist','TrebuchetEffects','Seidhepriest'}
def fetch(z):
    k,T=z;au=pq.ParquetFile(R(U+k[0])).read_row_group(k[1],columns=['audio']).column('audio')
    for a in T:
        b=au[a[2]].as_py();open(f"freesound/{a[7]}__{re.sub('[^A-Za-z0-9]+','_',a[3])}_{a[6]}{os.path.splitext(b.get('path') or '')[1] or '.bin'}",'wb').write(b['bytes'])
    return len(T)
if __name__=='__main__':
    N=[f'train-{i:05d}-of-01352.parquet' for i in range(1352)]+[f'test-{i:05d}-of-00123.parquet' for i in range(123)];G={};os.makedirs('freesound',exist_ok=True)
    with ThreadPoolExecutor(20) as ex:
        for r in ex.map(one,N):
            if isinstance(r,str):print('skipped',r);continue
            for a in r:
                if a[7] in WANT and re.search('conga|tumba|quinto|cuica',(a[3]+' '+' '.join(a[4] or [])).lower()):G.setdefault((a[0],a[1]),[]).append(a)
    with ThreadPoolExecutor(8) as ex:print(sum(ex.map(fetch,G.items())),'recordings')
