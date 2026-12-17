import torch,torch.nn as nn,torch.nn.functional as F
W,H,BINS,LOOK=1024,256,384,3      # 64 ms windows, 16 ms steps, up to 6 kHz, three steps of looking ahead
BW=[8]*16+[16]*8+[32]*4; assert sum(BW)==BINS
class Mix(nn.Module):           # bands look at each other through a small perceptron, separately for each group of channels
    def __init__(s,d,K=28,g=4,h=48):
        super().__init__(); s.g=g; s.a=nn.Parameter(torch.randn(g,K,h)*.15); s.b=nn.Parameter(torch.zeros(g,h,K)); s.l=nn.Linear(d,d)
    def forward(s,z):
        B,T,K,D=z.shape; v=s.l(z).reshape(B*T,K,s.g,D//s.g).permute(2,0,3,1).reshape(s.g,-1,K)
        v=torch.bmm(torch.nn.functional.gelu(torch.bmm(v,s.a)),s.b); return v.reshape(s.g,B*T,D//s.g,K).permute(1,3,0,2).reshape(B,T,K,D)
class Net(nn.Module):
    def __init__(s,d=64,h=128,layers=3):
        super().__init__(); s.d=d
        s.inp=nn.ModuleList(nn.Linear(3*w,d) for w in BW)
        s.tg=nn.ModuleList(nn.GRU(d,h,batch_first=True) for _ in range(layers)); s.tl=nn.ModuleList(nn.Linear(h,d) for _ in range(layers))
        s.mx=nn.ModuleList(Mix(d) for _ in range(layers))
        s.n1=nn.ModuleList(nn.LayerNorm(d) for _ in range(layers)); s.n2=nn.ModuleList(nn.LayerNorm(d) for _ in range(layers))
        s.out=nn.ModuleList(nn.Sequential(nn.LayerNorm(d),nn.Linear(d,96),nn.Tanh(),nn.Linear(96,2*w)) for w in BW)
        s.register_buffer('win',torch.hann_window(W).sqrt(),persistent=False); s.register_buffer('ema',torch.zeros(0),persistent=False)
    def stft(s,x): return torch.stft(F.pad(x,(W-H,W)),W,H,window=s.win,center=False,return_complex=True).transpose(1,2)   # B,T,F
    def istft(s,X,n):
        fr=torch.fft.irfft(X,W)*s.win; B,T,_=fr.shape; y=F.fold(fr.transpose(1,2),(1,W+H*(T-1)),(1,W),stride=(1,H))[:,0,0]; return y[:,W-H:W-H+n]/2
    def feats(s,X):
        X=X[...,:BINS]; p=X.real**2+X.imag**2+1e-10; l=torch.log(p); m=l.mean(-1); T=m.shape[1]
        if s.ema.shape[0]!=T or s.ema.device!=m.device:             # a running level, forgetting over about a second and a half
            a=.01; i=torch.arange(T); M=(a*(1-a)**(i[:,None]-i[None])).tril(); M[:,0]=(1-a)**i; s.ema=M.to(m.device,m.dtype)
        u=(m@s.ema.T)[...,None]; q=torch.exp(-u/2)[...,0,None]; a=(p*torch.exp(-u))**-.35      # |x|^.3 with its phase
        return torch.stack([(l-u)/4,X.real*q*a,X.imag*q*a],-1)
    def mask(s,X):
        f=s.feats(X); B,T,_,_=f.shape; o=0; z=[]
        for w,l in zip(BW,s.inp): z.append(l(f[:,:,o:o+w].reshape(B,T,-1))); o+=w
        z=torch.stack(z,2); K=z.shape[2]
        for tg,tl,mx,n1,n2 in zip(s.tg,s.tl,s.mx,s.n1,s.n2):
            z=z+tl(tg(n1(z).transpose(1,2).reshape(B*K,T,-1))[0]).reshape(B,K,T,-1).transpose(1,2); z=z+mx(n2(z))
        return torch.cat([l(z[:,:,i]) for i,l in enumerate(s.out)],-1).reshape(B,T,-1) , z
    def forward(s,x):
        n=x.shape[-1]; X=s.stft(F.pad(x,(0,LOOK*H))); M,_=s.mask(X); B,T,_=M.shape
        o=0; r=[];i=[]
        for w in BW: r.append(M[:,:,2*o:2*o+w]); i.append(M[:,:,2*o+w:2*o+2*w]); o+=w
        re=torch.cat(r,-1)[:,LOOK:]; im=torch.cat(i,-1)[:,LOOK:]; X=X[:,:T-LOOK]; Z=X[...,:BINS]
        re=re+.5                                                    # starts by letting half of everything through
        Y=torch.complex(Z.real*re-Z.imag*im,Z.real*im+Z.imag*re); Y=torch.cat([Y,torch.zeros_like(X[...,BINS:])],-1)
        return s.istft(Y,n)
