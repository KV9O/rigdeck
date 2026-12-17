# Pretends to be an AM broadcast received on shortwave or mediumwave: fading, static, whistles, other stations, hum, an IF filter and an AGC.
# The target is the same reception with a perfect carrier and nothing but the station.
import numpy as np, glob, os
R=16000
class Bank:
    def __init__(s,kind,split,root='data'):
        f=sorted(glob.glob(f'{root}/{kind}.*.raw')) if kind!='libri' else sorted(glob.glob('../asr/realwav/*.wav'))
        if kind=='libri': key=lambda x:os.path.basename(x).split('-')[0]
        elif kind=='music':
            import json; al={}
            for c in json.load(open(root+'/credits.json')):
                for k in c['n']: al[k]=c['n'][0] if c['set']!='rfm' else k
            key=lambda x:al.get(os.path.basename(x)[6:-4],x)
        else: key=lambda x:os.path.basename(x)
        import zlib
        val=lambda x: zlib.crc32(key(x).encode())%10==0      # a tenth of the albums and speakers are kept for testing only
        s.f=[x for x in f if val(x)==(split=='val')]; s.skip=0 if kind!='libri' else 22; s.n=[os.path.getsize(x)//2-s.skip for x in s.f]; s.p=np.array(s.n,float)
        if kind=='music': s.p=np.minimum(s.p,R*240)
        s.p/=max(1,s.p.sum())
    def get(s,g,n):
        for _ in range(20):
            o=np.zeros(0,np.float32)
            while len(o)<n:
                i=g.choice(len(s.f),p=s.p); m=np.memmap(s.f[i],dtype=np.int16,mode='r',offset=0); m=m[s.skip:]
                a=int(g.integers(0,max(1,len(m)-n))); o=np.concatenate([o,m[a:a+n-len(o)].astype(np.float32)/32768])
            r=np.sqrt(np.mean(o*o))
            if r>1e-3: return o/r
        return o
def cg(g,n): return (g.standard_normal(n)+1j*g.standard_normal(n))/np.sqrt(2)
def slow(g,n,hz,cplx=True):
    k=max(4,int(n/R*hz*4)+4); x=np.linspace(0,k-3,n); i=x.astype(int); t=x-i; w=(1-np.cos(np.pi*t))/2
    p=cg(g,k) if cplx else g.standard_normal(k); return p[i]*(1-w)+p[i+1]*w
def band(x,f,soft=250.,c=0.):
    F=np.fft.fftfreq(len(x),1/R); return np.fft.ifft(np.fft.fft(x)*np.clip((f+soft/2-np.abs(F-c))/soft,0,1))
def program(g,B,n):
    u=g.random()
    if u<.42: return B['music'].get(g,n),'music'
    sp=B['libri' if g.random()<.5 and B['libri'].f else 'speech'].get(g,n)
    if u<.72: return sp,'speech'
    return sp+B['music'].get(g,n)*10**(g.uniform(-22,-4)/20),'both'
def air(g,a,tx):
    a=band(a,tx).real; d=10**(g.uniform(-3,9)/20)*.35; a=np.tanh(a*d); return a/ (np.max(np.abs(a))+1e-6)*g.uniform(.5,.98)
def make(g,B,n,snr=None,clean_path=False,prog=None):
    a,kind=prog or program(g,B,n); m=air(g,a,g.uniform(4200,7500)); s=1+m
    N=len(s); F=np.fft.fftfreq(N,1/R); r0=np.zeros(N,complex); c=np.zeros(N,complex); sky=g.random()<.6 and not clean_path
    taps=[(0,1.)]+([(g.uniform(.1,2.5)*1e-3,g.uniform(.1,.95)) for _ in range(g.integers(1,3))] if sky else [])
    S=np.fft.fft(s)
    for d,v in taps:
        h=v*(slow(g,N,g.uniform(.05,.8))*.8+.6*np.exp(2j*np.pi*g.random())) if sky else np.ones(N)
        r0+=h*np.fft.ifft(S*np.exp(-2j*np.pi*F*d)); c+=h
    ref=np.sqrt(np.mean(np.abs(r0-c)**2))+1e-6                        # sideband level
    snr=g.uniform(-2,32) if snr is None else snr; x=np.zeros(N,complex); ifw=g.choice([1600,2400,3000,3500,4500,4500,5000,5500])*g.uniform(.95,1.05)
    w=cg(g,N)*np.exp(slow(g,N,.5,False)*g.uniform(0,.35)); x+=w*g.uniform(.6,1)
    if g.random()<.45:                                               # static crashes
        for _ in range(g.poisson(n/R*g.uniform(.3,6))):
            i=int(g.integers(0,N)); L=int(R*10**g.uniform(-3.3,-.6)); L=min(L,N-i); e=np.exp(-np.arange(L)/(L/4+1)); x[i:i+L]+=cg(g,L)*e*10**(g.uniform(0,26)/20)
    if g.random()<.25:                                               # power line buzz
        hz=g.choice([100,120]); p=np.zeros(N,complex); q=np.arange(g.random()*R/hz,N-1,R/hz); p[q.astype(int)]=1; L=int(R*g.uniform(.0005,.003)); p=np.convolve(p,cg(g,L)*np.exp(-np.arange(L)/(L/3)))[:N]; x+=p/np.sqrt(np.mean(np.abs(p)**2))*10**(g.uniform(-12,4)/20)
    x=band(x,ifw); x*=ref/np.sqrt(np.mean(np.abs(x)**2)+1e-12)*10**(-snr/20)
    t=np.arange(N)/R
    if g.random()<.4:                                                # whistles from carriers close by
        for _ in range(g.integers(1,4)): x+=ref*10**(g.uniform(-32,-6)/20)*np.exp(2j*np.pi*(g.uniform(-5200,5200)*t+np.cumsum(slow(g,N,.3,False))*g.uniform(0,6)/R))*(1+.3*slow(g,N,.4,False))
    if g.random()<.35:                                               # another station beside or behind this one
        b=1+air(g,program(g,B,n)[0],5000); o=g.choice([g.uniform(-30,30),5000,-5000,9000,-9000,10000,-10000]); b=np.resize(b,N)
        z=b*np.exp(2j*np.pi*o*t) if abs(o)<6000 else np.fft.ifft(np.where(np.abs(F)<8000,np.fft.fft(b*np.exp(2j*np.pi*np.sign(o)*min(abs(o),7900)*t)),0))
        x+=band(z,ifw)*ref*10**(g.uniform(-38,-12)/20)
    r0=band(r0,ifw); r=r0+x; k=np.abs(c)+1e-3; y0=(r0*np.conj(c)).real/k-k*1.
    y=np.abs(r) if g.random()<.75 else (r*np.conj(c)).real/k
    e=np.abs(r); al=1-np.exp(-1/(R*.02*10**g.uniform(0,1.6)))
    D=160; ed=e[:N//D*D].reshape(-1,D).mean(1); q=np.empty_like(ed); z=ed[:20].mean(); be=1-(1-al)**D
    for i,v in enumerate(ed): z+=be*(v-z) if v<z else min(1,be*6)*(v-z); q[i]=z
    G=1/(np.interp(np.arange(N),np.arange(len(q))*D+D/2,q)+.05*np.mean(q)); y=y*G; y0=y0*G
    Fr=np.fft.rfftfreq(N,1/R); hp=Fr/np.sqrt(Fr**2+g.uniform(30,140)**2); tilt=(np.maximum(Fr,100)/1000)**(g.uniform(-.35,.15)); top=1/(1+(Fr/7500)**8); H=hp*tilt*top*np.clip((Fr-12)/15,0,1)
    y,y0=[np.fft.irfft(np.fft.rfft(v)*H,N) for v in (y,y0)]
    # some of the time there is no station at all, or a pause
    v=10**(g.uniform(-38,-12)/20)/(np.sqrt(np.mean(y*y))+1e-9); return (y*v).astype(np.float32),(y0*v).astype(np.float32),kind
