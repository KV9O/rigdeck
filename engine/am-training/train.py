import torch,numpy as np,time,sys,os,json
from torch.utils.data import IterableDataset,DataLoader
from sim import *; from net import *
N=R*4
def banks(w):
    B={k:Bank(k,w) for k in('music','speech','libri')}
    if not B['music'].f: B['music']=Bank('music','train')
    if not B['speech'].f: B['speech']=B['libri']
    return B
class DS(IterableDataset):
    def __iter__(s):
        i=torch.utils.data.get_worker_info(); g=np.random.default_rng([int(time.time()*1000)%2**31,i.id]); torch.set_num_threads(1)
        B=banks('train')
        while True:
            x,y,k=make(g,B,N+4000)
            yield x[2000:2000+N],y[2000:2000+N]
WS={}
def loss(o,y,dev):
    lev=y.pow(2).mean(-1,keepdim=True).sqrt()+1e-4; o=o/lev;y=y/lev; L=0
    for w in(512,1024,2048):
        if w not in WS: WS[w]=torch.hann_window(w,device=dev)
        S=lambda v:torch.view_as_real(torch.stft(v,w,w//4,window=WS[w],center=False,return_complex=True))/(w**.5)
        a,b=S(o),S(y); ma=(a.pow(2).sum(-1)+1e-6).sqrt(); mb=(b.pow(2).sum(-1)+1e-6).sqrt(); ca,cb=ma**.3,mb**.3
        d=ca-cb; L=L+d.pow(2).mean()+.6*torch.relu(-d).pow(2).mean()+.4*((a*(ca/ma)[...,None]-b*(cb/mb)[...,None]).pow(2).sum(-1)).mean()
    e=10*torch.log10((o-y).pow(2).mean(-1)+10**-2.8)                  # decibels of error count the same on clean and on noisy stations
    return L/3+.02*(o-y).abs().mean()+.0025*e.mean()
def sdr(o,y): a=(o*y).sum(-1,keepdim=True)/(y*y).sum(-1,keepdim=True); t=a*y; return 10*torch.log10(t.pow(2).sum(-1)/((o-t).pow(2).sum(-1)+1e-12)+1e-9)
def valset():
    g=np.random.default_rng(5); B=banks('val'); V=[]
    for snr in(5,12,20,30):
        for _ in range(24): x,y,k=make(g,B,R*8+4000,snr=snr); V.append((x[2000:2000+R*8],y[2000:2000+R*8],k,snr))
    return V
def check(net,V,dev):
    net.eval(); r={}
    with torch.no_grad():
        for i in range(0,len(V),12):
            x=torch.tensor(np.stack([v[0] for v in V[i:i+12]])).to(dev); y=torch.tensor(np.stack([v[1] for v in V[i:i+12]])).to(dev); o=net(x); a,b=sdr(x,y).cpu(),sdr(o,y).cpu()
            for j,v in enumerate(V[i:i+12]):
                for k in(v[2],v[3]): r.setdefault(k,[]).append((a[j].item(),b[j].item()))
    net.train(); return ' '.join(f'{k}:{np.mean([a for a,_ in q]):.1f}>{np.mean([b for _,b in q]):.1f}' for k,q in r.items())
if __name__=='__main__':
    hours=float(sys.argv[1]); out=sys.argv[2]; bs=int(os.environ.get('BS',24)); dev='mps'
    net=Net().to(dev); print('params',sum(p.numel() for p in net.parameters()),flush=True); st=0; spent=0
    ema={k:v.detach().clone() for k,v in net.state_dict().items()}
    if len(sys.argv)>3: c=torch.load(sys.argv[3],map_location=dev); net.load_state_dict(c['net']); ema=c['ema']; st=c['st']
    LR=float(os.environ.get('LR',1.5e-3)); opt=torch.optim.AdamW(net.parameters(),lr=LR,weight_decay=1e-4,betas=(.9,.98)); V=valset()
    dl=iter(DataLoader(DS(),batch_size=bs,num_workers=6,prefetch_factor=4)); t0=time.time(); acc=0;k=0
    while True:
        el=(time.time()-t0)/3600/hours
        if el>=1: break
        lr=LR*min(1,(k+1)/500)*(.5*(1+np.cos(np.pi*el))*.97+.03)
        for q in opt.param_groups:q['lr']=lr
        x,y=next(dl); x=x.to(dev);y=y.to(dev); l=loss(net(x),y,dev); opt.zero_grad(); l.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),1.); opt.step(); st+=1;k+=1
        with torch.no_grad():
            for n,v in net.state_dict().items(): ema[n].lerp_(v,.002 if k>1000 else .02)
        acc+=l.detach()
        if k%200==0: print(st,f'{(time.time()-t0)/60:.1f}m loss {acc.item()/200:.4f}',flush=True); acc=0
        if k%2000==0 or k==500:
            e=Net().to(dev); e.load_state_dict(ema); print('  check',check(e,V,dev),flush=True); torch.save({'net':net.state_dict(),'ema':ema,'st':st},out)
    e=Net().to(dev); e.load_state_dict(ema); print('END',check(e,V,dev)); torch.save({'net':net.state_dict(),'ema':ema,'st':st},out); os._exit(0)
