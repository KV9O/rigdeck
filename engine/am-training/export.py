import torch,numpy as np,sys
from net import *
n=Net(); n.load_state_dict(torch.load(sys.argv[1],map_location='cpu')['ema']); n.eval(); p=[]
a=lambda *v:[p.append(x.detach().numpy().astype('<f4').ravel()) for x in v]
for l in n.inp: a(l.weight,l.bias)
for tg,tl,n1,n2,mx in zip(n.tg,n.tl,n.n1,n.n2,n.mx): a(tg.weight_ih_l0,tg.weight_hh_l0,tg.bias_ih_l0,tg.bias_hh_l0,tl.weight,tl.bias,n1.weight,n1.bias,n2.weight,n2.bias,mx.a,mx.b,mx.l.weight,mx.l.bias)
for s in n.out: a(s[0].weight,s[0].bias,s[1].weight,s[1].bias,s[3].weight,s[3].bias)
p=np.concatenate(p); p.tofile(sys.argv[2]); print(len(p),sum(x.numel() for x in n.parameters()))
if len(sys.argv)>3:
    from sim import *; from train import banks
    x,y,_=make(np.random.default_rng(9),banks('val'),R*10,snr=12); x.tofile(sys.argv[3]+'.in'); 
    with torch.no_grad(): n(torch.tensor(x)[None])[0].numpy().tofile(sys.argv[3]+'.out')
