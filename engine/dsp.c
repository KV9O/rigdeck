/* RigDeck's signal engine: RADE (send and receive) and WDSP neural noise reduction,
   built once as WebAssembly so every computer runs the same code. GPL-3.0-only. */
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "rade_api.h"
#include "early.h"
#include "lpcnet.h"
#include "fargan.h"
#include "nnr.h"
#include "rade_text.h"
/* FreeDV's text code for V1 has the same names as the one for V2; build.sh gives it a prefix. */
rade_text_t v1_rade_text_create(void); void v1_rade_text_destroy(rade_text_t); void v1_rade_text_rx(rade_text_t,float*,int);
void v1_rade_text_generate_tx_string(rade_text_t,const char*,int,float*,int); void v1_rade_text_set_rx_callback(rade_text_t,on_text_rx_t,void*);
float rade_quality(struct rade*,float*,int);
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
  rade_text_t txt; char call[40], heard[40]; int calls, was; float run[2], open; int on; Early *early; float *old; int late, kept, behind; float loud;      /* call signs: ours, and the last one heard */
} Ra;
static void got_text(rade_text_t t,const char*s,int n,void*p){ Ra*a=p; if(n<1)return; if(n>39)n=39; memcpy(a->heard,s,n); a->heard[n]=0; a->calls++; }
static int up;
API(ra_new) Ra *ra_new(int v2){ if(!up){rade_initialize();up=1;} Ra*a=calloc(1,sizeof*a); a->v2=v2;
  a->r=rade_open("",RADE_VERBOSE_0|(v2?RADE_MODE_V2:0)); if(!a->r)return 0;
  a->nf=rade_n_features_in_out(a->r); a->ntx=rade_n_tx_out(a->r); a->neoo=rade_n_tx_eoo_out(a->r); a->ninmax=rade_nin_max(a->r);
  int m=a->ntx>a->neoo?a->ntx:a->neoo; if(a->ninmax>m)m=a->ninmax;
  a->iq=calloc(m,sizeof(RADE_COMP)); a->io=calloc(m>24000?m:24000,4); a->feat=calloc(a->nf,4); a->eoo=calloc(rade_n_eoo_bits(a->r)+1,4);
  if(v2){ a->early=calloc(1,sizeof(Early)); a->old=calloc((2*EARLY+8)*F,4); }
  a->enc=lpcnet_encoder_create(); fargan_init(&a->fg);
  if(v2){ a->txt=rade_text_create(); rade_text_enable_stats_output(a->txt,0); rade_text_enable_rx_combine_confirm(a->txt,1); rade_text_set_rx_callback(a->txt,got_text,a); }
  else { a->txt=v1_rade_text_create(); v1_rade_text_set_rx_callback(a->txt,got_text,a); }
  return a; }
API(ra_free) void ra_free(Ra*a){ if(a->v2)rade_text_destroy(a->txt); else v1_rade_text_destroy(a->txt); lpcnet_encoder_destroy(a->enc); rade_close(a->r); free(a->early); free(a->old); free(a->iq);free(a->io);free(a->feat);free(a->eoo);free(a); }
API(ra_io) float *ra_io(Ra*a){ return a->io; }
API(ra_nin) int ra_nin(Ra*a){ return rade_nin(a->r); }
/* io: nin samples at 8 kHz (int16 scale / 16384) -> speech at 16 kHz; returns how many */
API(ra_rx) int ra_rx(Ra*a){ int nin=rade_nin(a->r), eoo=0, out=0; float g=2.0f;
  for(int i=0;i<nin;i++){a->iq[i].real=a->io[i]*g;a->iq[i].imag=0;}
  int was=rade_sync(a->r), n=rade_rx(a->r,a->feat,&eoo,a->v2?NULL:a->eoo,a->iq), old=0; float sym[EARLY];
  /* Just locked on a V2 station: its first words, sent while the receiver was making sure, are decoded now. */
  if(a->v2){ if(was) a->early->n=0; else { early_keep(a->early,&a->r->rx_v2,nin); if(rade_sync(a->r)) old=early_decode(a->early,&a->r->rx_v2,a->old,sym); } }
  struct rade_stats s; memset(&s,0,sizeof s); if(a->v2) rade_get_stats(a->r,&s);
  a->st[0]=rade_sync(a->r); a->st[1]=rade_snrdB_3k_est(a->r); a->st[2]=rade_freq_offset(a->r); a->st[3]=rade_clock_offset_ppm(a->r);
  a->st[4]=rade_mistune(a->r); a->st[5]=s.gain; a->st[6]=s.delta_hat; a->st[7]=eoo; a->st[8]=n>0&&a->v2?rade_rx_get_data_symbol(a->r):0; a->st[9]=n>0;
  /* V1 names the station once, as it stops sending; V2 spells it out over and over while it talks. */
  if(!a->v2){ if(eoo) v1_rade_text_rx(a->txt,a->eoo,rade_n_eoo_bits(a->r)/2); }
  else { for(int i=0;i<old/4;i++) rade_text_rx_symbol(a->txt,sym[i]); if(n>0) rade_text_rx_symbol(a->txt,a->st[8]); if(a->was&&!a->st[0]) rade_text_rx_reset(a->txt); a->was=a->st[0]>0; }
  a->st[10]=a->calls;
  /* In a deep fade the decoder goes on talking, with nothing real behind it. Turn it down while the signal is gone. */
  int on=a->st[0]>0; float q=on?rade_quality(a->r,a->run,!a->on):0, sure=q, lo=a->v2?.14f:.11f;
  if(!a->v2&&a->on&&a->open<.3f&&q<.42f) sure=(q+a->last)/2;      /* once down on V1, one lucky burst of noise is not enough to come back */
  float rise=fminf(1,fmaxf(0,(sure-lo)/.12f)), want=fmaxf(.03f,rise*rise);
  if(on&&!a->on)a->open=want; a->on=on; a->last=q; a->st[11]=q;
  /* each over starts the voice afresh, or the first words would carry the last speaker's tail */
  if(eoo){a->ready=0;a->held=0;fargan_init(&a->fg);}
  /* The first words come late, so the voice runs behind. It catches up by leaving out 10 ms here and there: every
     other piece of a pause, every seventh of speech. */
  if(a->behind>0){ a->behind-=nin/80; if(a->behind<0)a->behind=0; }
  if(old){ a->late=old+a->behind-14;      /* what the player keeps in hand anyway */
    a->behind=0; a->kept=0; float *x=a->old; a->loud=-99; float p[5*NB_FEATURES],z[FARGAN_CONT_SAMPLES]={0}; for(int i=0;i<5;i++)memcpy(p+i*NB_FEATURES,x,NB_FEATURES*4); fargan_init(&a->fg); fargan_cont(&a->fg,z,p); a->ready=1; }
  if(!on) a->late=0;
  for(int f=0;f<old+n/F;f++){ float*x=f<old?a->old+f*F:a->feat+(f-old)*F;
    if(a->late>0){ a->loud=fmaxf(a->loud-.01f,x[0]); if(++a->kept>=(x[0]<a->loud-3?2:a->late>60?5:7)){ a->kept=0; a->late--; continue; } }
    if(!a->ready){ memcpy(a->cont+a->held*F,x,F*4); if(++a->held>=5){ float p[5*NB_FEATURES],z[FARGAN_CONT_SAMPLES]={0}; for(int i=0;i<5;i++)memcpy(p+i*NB_FEATURES,a->cont+i*F,NB_FEATURES*4); fargan_cont(&a->fg,z,p); a->ready=1; } continue; }
    fargan_synthesize(&a->fg,a->io+out,x); out+=LPCNET_FRAME_SIZE; }
  for(int i=0;i<out;i++){ a->open+=fminf(1/640.f,fmaxf(-1/320.f,want-a->open)); a->io[i]*=a->open; }      /* down in 20 ms, up in 40 */
  return out; }
/* The last `n` samples are about to be given again, moved in frequency: forget them, and know that the voice will run behind. */
API(ra_again) void ra_again(Ra*a,int n){ if(a->early)a->early->n=0; a->behind=n/80; }
API(ra_stats) float *ra_stats(Ra*a){ return a->st; }
/* io: 160 speech samples at 16 kHz -> modem samples at 8 kHz, when a frame is full */
static int put(Ra*a,int n){ for(int i=0;i<n;i++)a->io[i]=a->iq[i].real*0.5f; return n; }
API(ra_tx) int ra_tx(Ra*a){ short p[LPCNET_FRAME_SIZE]; for(int i=0;i<LPCNET_FRAME_SIZE;i++){float v=a->io[i]*32768;p[i]=(short)floorf(.5f+(v>32767?32767:v<-32767?-32767:v));}
  lpcnet_compute_single_frame_features(a->enc,p,a->feat+a->fi*F,0); if(++a->fi<a->nf/F)return 0; a->fi=0; if(a->v2&&a->call[0]) rade_tx_set_data_symbol(a->r,rade_text_tx_next_symbol(a->txt)); return put(a,rade_tx(a->r,a->iq,a->feat)); }
/* the call sign to send, written into ra_name's buffer first; and the last one heard */
API(ra_name) char *ra_name(Ra*a){ return a->call; }
API(ra_heard) char *ra_heard(Ra*a){ return a->heard; }
API(ra_call) void ra_call(Ra*a){ a->call[39]=0; int l=strlen(a->call);
  if(a->v2) rade_text_generate_tx_string(a->txt,a->call,l);
  else { int n=rade_n_eoo_bits(a->r); float*b=calloc(n,4); v1_rade_text_generate_tx_string(a->txt,a->call,l,b,n); rade_tx_set_eoo_bits(a->r,b); free(b); } }
API(ra_symbol) void ra_symbol(Ra*a,float s){ rade_tx_set_data_symbol(a->r,s); }
API(ra_end) int ra_end(Ra*a){ a->fi=0; return put(a,rade_tx_eoo(a->r,a->iq)); }
