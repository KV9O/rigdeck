/* RigDeck's AM broadcast filter: a small neural network trained for speech and music together.
   16 kHz sound in and out, 256 samples at a time. Built as WebAssembly. GPL-3.0-only. */
#include <stdlib.h>
#include <string.h>
#include <math.h>
#define API(n) __attribute__((export_name(#n)))
enum { W=1024, H=256, B=384, K=28, LOOK=3, D=64, G=128, L=3, GR=4, M=48, O=96 };
static const int BW[K]={8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,16,16,16,16,16,16,16,16,32,32,32,32};
static float *wt; static int nwt;                       /* all weights, in the order am/export.py writes them */
typedef struct { float *ih,*hh,*bi,*bh,*tw,*tb,*n1,*n1b,*n2,*n2b,*ma,*mb,*ml,*mlb; } Lay;
static float *inw[K],*inb[K],*on[K],*onb[K],*o1[K],*o1b[K],*o2[K],*o2b[K]; static Lay ly[L];
static float win[W],tc[W/2],ts[W/2]; static int rev[W];
typedef struct { float in[W],ola[W],h[L][K][G],xr[LOOK+1][W/2+1],xi[LOOK+1][W/2+1],level; int n,quiet; float io[H]; } Am;

/* one exp for the whole row, so the compiler can do four at a time */
static inline float ex(float x){ x=x<-40?-40:x>40?40:x; float t=x*1.44269504f, f=floorf(t); t-=f; float p=1.f+t*(.69314718f+t*(.24022651f+t*(.05550411f+t*(.00961813f+t*(.00133336f+t*.00015469f))))); union{int i;float f;}u; u.i=((int)f+127)<<23; return p*u.f; }
static inline float sg(float x){ return 1.f/(1.f+ex(-x)); }
static inline float th(float x){ return 1.f-2.f/(1.f+ex(2.f*x)); }
static void mv(float *restrict y,const float *restrict w,const float *restrict b,const float *restrict x,int n,int m){ for(int i=0;i<n;i++){ const float*r=w+i*m; float s=0; for(int j=0;j<m;j++)s+=r[j]*x[j]; y[i]=s+(b?b[i]:0); } }
static void ln(float *restrict y,const float *restrict x,const float*g,const float*b){ float m=0,v=0; for(int i=0;i<D;i++)m+=x[i]; m/=D; for(int i=0;i<D;i++)v+=(x[i]-m)*(x[i]-m); v=1.f/sqrtf(v/D+1e-5f); for(int i=0;i<D;i++)y[i]=(x[i]-m)*v*g[i]+b[i]; }
static void fft(float *re,float *im){ for(int i=0;i<W;i++){int j=rev[i]; if(j>i){float t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(int s=1;s<W;s<<=1){ int st=W/(2*s); for(int k=0;k<s;k++){ float c=tc[k*st],d=ts[k*st]; for(int i=k;i<W;i+=2*s){ int j=i+s; float a=re[j]*c-im[j]*d,b=re[j]*d+im[j]*c; re[j]=re[i]-a;im[j]=im[i]-b;re[i]+=a;im[i]+=b; } } } }

API(am_weights) float *am_weights(int n){ nwt=n; return wt=malloc(n*4); }
/* returns 0 when the weights fit */
API(am_ready) int am_ready(void){ float*p=wt;
#define T(v,n) v=p; p+=(n)
  for(int i=0;i<K;i++){ T(inw[i],D*3*BW[i]); T(inb[i],D); }
  for(int l=0;l<L;l++){ Lay*a=ly+l; T(a->ih,3*G*D);T(a->hh,3*G*G);T(a->bi,3*G);T(a->bh,3*G);T(a->tw,D*G);T(a->tb,D);T(a->n1,D);T(a->n1b,D);T(a->n2,D);T(a->n2b,D);T(a->ma,GR*K*M);T(a->mb,GR*M*K);T(a->ml,D*D);T(a->mlb,D); }
  for(int i=0;i<K;i++){ T(on[i],D);T(onb[i],D);T(o1[i],O*D);T(o1b[i],O);T(o2[i],2*BW[i]*O);T(o2b[i],2*BW[i]); }
  for(int i=0;i<W;i++){ win[i]=sqrtf(.5f-.5f*cosf(6.28318530718f*i/W)); int r=0; for(int b=0;b<10;b++)r|=((i>>b)&1)<<(9-b); rev[i]=r; }
  for(int i=0;i<W/2;i++){ tc[i]=cosf(6.28318530718f*i/W); ts[i]=-sinf(6.28318530718f*i/W); }
  return (int)(p-wt)-nwt; }
API(am_new) Am *am_new(void){ return calloc(1,sizeof(Am)); }
API(am_io) float *am_io(Am*a){ return a->io; }
API(am_flush) void am_flush(Am*a){ memset(a,0,sizeof *a); }
API(am_free) void am_free(Am*a){ free(a); }

/* keep: how much of the original sound is let through, 0 to 1 */
API(am_run) void am_run(Am*a,float keep){
  static float re[W],im[W],f[3][B],z[K][D],t[D],u[3*G],v[3*G],q[M],s[K],x[96],m[2*32],mr[B],mi[B];
  memmove(a->in,a->in+H,(W-H)*4); memcpy(a->in+W-H,a->io,H*4);
  for(int i=0;i<W;i++){ re[i]=a->in[i]*win[i]; im[i]=0; } fft(re,im);
  memmove(a->xr[0],a->xr[1],sizeof(a->xr[0])*LOOK); memmove(a->xi[0],a->xi[1],sizeof(a->xi[0])*LOOK);
  memcpy(a->xr[LOOK],re,(W/2+1)*4); memcpy(a->xi[LOOK],im,(W/2+1)*4);
  float lv=0; for(int i=0;i<B;i++){ f[0][i]=re[i]*re[i]+im[i]*im[i]+1e-10f; f[1][i]=logf(f[0][i]); lv+=f[1][i]; } lv/=B;
  /* digital silence says nothing about the level of the station */
  int dead=lv<-21; if(!dead){ if(!a->n||a->quiet>60)a->level=lv; else a->level+=.01f*(lv-a->level); a->n=1; a->quiet=0; } else a->quiet++;
  float g=a->n?a->level:lv, gq=expf(-g/2), gp=expf(-g);
  for(int i=0;i<B;i++){ float l=(f[1][i]-g)/4, c=powf(f[0][i]*gp,-.35f)*gq; f[0][i]=l; f[1][i]=re[i]*c; f[2][i]=im[i]*c; }
  for(int k=0,o=0;k<K;o+=BW[k++]){ int w=BW[k]; /* torch lays the three features of one bin side by side */
    for(int i=0;i<w;i++){ x[3*i]=f[0][o+i]; x[3*i+1]=f[1][o+i]; x[3*i+2]=f[2][o+i]; } mv(z[k],inw[k],inb[k],x,D,3*w); }
  for(int l=0;l<L;l++){ Lay*y=ly+l;
    for(int k=0;k<K;k++){ float*h=a->h[l][k]; ln(t,z[k],y->n1,y->n1b); mv(u,y->ih,y->bi,t,3*G,D); mv(v,y->hh,y->bh,h,3*G,G);
      for(int i=0;i<G;i++){ float r=sg(u[i]+v[i]), zz=sg(u[G+i]+v[G+i]), n=th(u[2*G+i]+r*v[2*G+i]); h[i]=(1-zz)*n+zz*h[i]; }
      mv(t,y->tw,y->tb,h,D,G); for(int i=0;i<D;i++)z[k][i]+=t[i]; }
    static float c[K][D]; for(int k=0;k<K;k++){ ln(t,z[k],y->n2,y->n2b); mv(c[k],y->ml,y->mlb,t,D,D); }
    for(int d=0;d<D;d++){ int gr=d/(D/GR); const float*A=y->ma+gr*K*M,*Bm=y->mb+gr*M*K; memset(q,0,sizeof q); memset(s,0,sizeof s);
      for(int k=0;k<K;k++){ float e=c[k][d]; for(int i=0;i<M;i++)q[i]+=e*A[k*M+i]; }
      for(int i=0;i<M;i++){ float e=q[i]*.5f*(1.f+erff(q[i]*.70710678f)); for(int k=0;k<K;k++)s[k]+=e*Bm[i*K+k]; }
      for(int k=0;k<K;k++)z[k][d]+=s[k]; } }
  for(int k=0,o=0;k<K;o+=BW[k++]){ int w=BW[k]; static float e[O]; ln(t,z[k],on[k],onb[k]); mv(e,o1[k],o1b[k],t,O,D); for(int i=0;i<O;i++)e[i]=th(e[i]); mv(m,o2[k],o2b[k],e,2*w,O); for(int i=0;i<w;i++){ mr[o+i]=m[i]+.5f; mi[o+i]=m[w+i]; } }
  const float*X=a->xr[0],*Y=a->xi[0];
  for(int i=0;i<=W/2;i++){ float p=i<B?mr[i]*(1-keep)+keep:keep, r=i<B?mi[i]*(1-keep):0; re[i]=X[i]*p-Y[i]*r; im[i]=-(X[i]*r+Y[i]*p); }   /* conjugate: the same transform then goes back */
  im[0]=im[W/2]=0; for(int i=1;i<W/2;i++){ re[W-i]=re[i]; im[W-i]=-im[i]; } fft(re,im);
  for(int i=0;i<W;i++)a->ola[i]+=re[i]*win[i]/(2.f*W);
  memcpy(a->io,a->ola,H*4); memmove(a->ola,a->ola+H,(W-H)*4); memset(a->ola+W-H,0,H*4); }
