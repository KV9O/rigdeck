/* RigDeck's signal engine: RADE (send and receive) and WDSP neural noise reduction,
   built once as WebAssembly so every computer runs the same code. GPL-3.0-only. */
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "rade_api.h"
#include "lpcnet.h"
#include "fargan.h"
#include "nnr.h"
#define API(n) __attribute__((export_name(#n)))
extern int setModel_nnr(NNR a,int slot);

/* ---- noise reduction ---- */
typedef struct { NNR n; int size; double *in, *out; float *io; } Nr;
API(nr_new) Nr *nr_new(int rate, int size){ Nr*a=calloc(1,sizeof*a); a->size=size; a->in=calloc(2*size,8); a->out=calloc(2*size,8); a->io=calloc(size,4); a->n=create_nnr(1,0,size,a->in,a->out,rate,-25,1); return a; }
API(nr_io) float *nr_io(Nr*a){ return a->io; }
API(nr_set) int nr_set(Nr*a,int slot,double floor_db){ setMaskFloor_nnr(a->n,floor_db); return getModel_nnr(a->n)==slot?slot:setModel_nnr(a->n,slot); }
API(nr_flush) void nr_flush(Nr*a){ flush_nnr(a->n); }
API(nr_delay) int nr_delay(Nr*a){ return getDelay_nnr(a->n); }
API(nr_run) void nr_run(Nr*a){ for(int i=0;i<a->size;i++){a->in[2*i]=a->io[i];a->in[2*i+1]=0;} xnnr(a->n,0); for(int i=0;i<a->size;i++)a->io[i]=(float)a->out[2*i]; }

/* ---- RADE ---- */
#define F NB_TOTAL_FEATURES
typedef struct {
  struct rade *r; int v2, nf, ntx, neoo, ninmax;
  FARGANState fg; int ready, held; float cont[5*F];
  float *io; RADE_COMP *iq; float *feat, *eoo; int fi;      /* shared sample buffer, feature frames waiting to send */
  LPCNetEncState *enc; float st[12]; float last;
} Ra;
static int up;
API(ra_new) Ra *ra_new(int v2){ if(!up){rade_initialize();up=1;} Ra*a=calloc(1,sizeof*a); a->v2=v2;
  a->r=rade_open("",RADE_VERBOSE_0|(v2?RADE_MODE_V2:0)); if(!a->r)return 0;
  a->nf=rade_n_features_in_out(a->r); a->ntx=rade_n_tx_out(a->r); a->neoo=rade_n_tx_eoo_out(a->r); a->ninmax=rade_nin_max(a->r);
  int m=a->ntx>a->neoo?a->ntx:a->neoo; if(a->ninmax>m)m=a->ninmax;
  a->iq=calloc(m,sizeof(RADE_COMP)); a->io=calloc(m>8000?m:8000,4); a->feat=calloc(a->nf,4); a->eoo=calloc(rade_n_eoo_bits(a->r)+1,4);
  a->enc=lpcnet_encoder_create(); fargan_init(&a->fg); return a; }
API(ra_free) void ra_free(Ra*a){ lpcnet_encoder_destroy(a->enc); rade_close(a->r); free(a->iq);free(a->io);free(a->feat);free(a->eoo);free(a); }
API(ra_io) float *ra_io(Ra*a){ return a->io; }
API(ra_nin) int ra_nin(Ra*a){ return rade_nin(a->r); }
/* io: nin samples at 8 kHz (int16 scale / 16384) -> speech at 16 kHz; returns how many */
API(ra_rx) int ra_rx(Ra*a){ int nin=rade_nin(a->r), eoo=0, out=0; float g=2.0f;
  for(int i=0;i<nin;i++){a->iq[i].real=a->io[i]*g;a->iq[i].imag=0;}
  int n=rade_rx(a->r,a->feat,&eoo,a->v2?NULL:a->eoo,a->iq);
  struct rade_stats s; memset(&s,0,sizeof s); if(a->v2) rade_get_stats(a->r,&s);
  a->st[0]=rade_sync(a->r); a->st[1]=rade_snrdB_3k_est(a->r); a->st[2]=rade_freq_offset(a->r); a->st[3]=rade_clock_offset_ppm(a->r);
  a->st[4]=rade_mistune(a->r); a->st[5]=s.gain; a->st[6]=s.delta_hat; a->st[7]=eoo; a->st[8]=n>0&&a->v2?rade_rx_get_data_symbol(a->r):0; a->st[9]=n>0;
  /* each over starts the voice afresh, or the first words would carry the last speaker's tail */
  if(eoo){a->ready=0;a->held=0;fargan_init(&a->fg);}
  for(int f=0;f<n/F;f++){ float*x=a->feat+f*F;
    if(!a->ready){ memcpy(a->cont+a->held*F,x,F*4); if(++a->held>=5){ float p[5*NB_FEATURES],z[FARGAN_CONT_SAMPLES]={0}; for(int i=0;i<5;i++)memcpy(p+i*NB_FEATURES,a->cont+i*F,NB_FEATURES*4); fargan_cont(&a->fg,z,p); a->ready=1; } continue; }
    fargan_synthesize(&a->fg,a->io+out,x); out+=LPCNET_FRAME_SIZE; }
  return out; }
API(ra_stats) float *ra_stats(Ra*a){ return a->st; }
/* io: 160 speech samples at 16 kHz -> modem samples at 8 kHz, when a frame is full */
static int put(Ra*a,int n){ for(int i=0;i<n;i++)a->io[i]=a->iq[i].real*0.5f; return n; }
API(ra_tx) int ra_tx(Ra*a){ short p[LPCNET_FRAME_SIZE]; for(int i=0;i<LPCNET_FRAME_SIZE;i++){float v=a->io[i]*32768;p[i]=(short)floorf(.5f+(v>32767?32767:v<-32767?-32767:v));}
  lpcnet_compute_single_frame_features(a->enc,p,a->feat+a->fi*F,0); if(++a->fi<a->nf/F)return 0; a->fi=0; return put(a,rade_tx(a->r,a->iq,a->feat)); }
API(ra_symbol) void ra_symbol(Ra*a,float s){ rade_tx_set_data_symbol(a->r,s); }
API(ra_end) int ra_end(Ra*a){ a->fi=0; return put(a,rade_tx_eoo(a->r,a->iq)); }
