# The same received sound for every filter: held-back speakers with known words, speech over music, and held-back music.
import json,sys,glob,os
from sim import *; from train import banks
g=np.random.default_rng(77);B=banks('val');os.makedirs('set',exist_ok=True);L=[]
for f in glob.glob('set/*'): os.remove(f)
T={}
for f in glob.glob('../asr/real/**/*.trans.txt',recursive=True):
    for l in open(f): k,v=l.strip().split(' ',1); T[k]=v
U=[(f,n) for f,n in zip(B['libri'].f,B['libri'].n) if 5*R<n<14*R]; g.shuffle(U)
for snr in(4,10,16,24):
    for kind in('speech','both','music'):
        for j in range(14 if kind!='music' else 10):
            if kind=='music': n=R*10; a=B['music'].get(g,n+8000); w=None
            else:
                f,_=U.pop() if len(U)>1 else U[0]; U.insert(0,(f,_)); a=np.fromfile(f,np.int16)[22:].astype(np.float32); a=np.concatenate([np.zeros(6000),a/np.sqrt(np.mean(a*a)),np.zeros(6000)]); w=T[os.path.basename(f)[:-4]]
                if kind=='both': a=a+B['music'].get(g,len(a))*10**(-14/20)
            x,y,_=make(g,B,len(a),snr=snr,prog=(a,kind)); i=len(L); x.tofile(f'set/{i}.x'); y.tofile(f'set/{i}.y'); L.append({'kind':kind,'snr':snr,'words':w})
json.dump(L,open('set/list.json','w')); print(len(L))
