"""
1_download.py - fetch about 2,150 TD-17 recordings from E-GMD
=============================================================
The same number from each of the 43 kits, so the model hears every kit equally.
"validation" and "test" recordings are kept apart and never trained on.
E-GMD: Callender, Hawthorne and Engel (Google Magenta), CC BY 4.0. First get its
list of recordings: e-gmd-v1.0.0.csv, saved as egmd/egmd.csv.
"""
import csv,random,collections,os,pickle
from concurrent.futures import ThreadPoolExecutor
from zipidx import *
random.seed(1);I=index();rows=list(csv.DictReader(open('egmd/egmd.csv')))
os.makedirs('egmd/w',exist_ok=True)
pick=[]
for sp,n in(('train',1700),('validation',170),('test',250)):
    r=[x for x in rows if x['split']==sp and 8<float(x['duration'])<150];by=collections.defaultdict(list)
    for x in r:by[x['kit_name']].append(x)
    for k in by:pick+=random.sample(by[k],n//43+1)
def one(x):
    b=x['audio_filename'].replace('/','__');o='egmd/w/'+b
    try:
        for f in(x['audio_filename'],x['midi_filename']):
            q='egmd/w/'+f.replace('/','__')
            if not os.path.exists(q):
                d=get(I['e-gmd-v1.0.0/'+f]);open(q+'.p','wb').write(d);os.rename(q+'.p',q)
        return x
    except Exception as e:print(f,repr(e)[:100])
with ThreadPoolExecutor(24) as ex:ok=[x for x in ex.map(one,pick) if x]
pickle.dump(ok,open('egmd/ok.pkl','wb'));print(len(ok),'done',sum(float(x['duration']) for x in ok)/3600,'h')
