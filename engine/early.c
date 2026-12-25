/* The first words of an over. RADE V2's receiver needs some 0.4 s of signal before it is sure of a station, and
   throws that part away. By then it knows the station's timing and frequency exactly, so here the signal kept from
   just before is decoded after all. The receiver itself is the FreeDV team's own code, unchanged. */
#include "rade_rx_v2.c"
#include "early.h"
#define L RADE_V2_SYM_LEN
#define DEEP 3                                    /* the receiver looks at three symbols at a time */

/* After every step of the receiver: keep the newest samples, as they were before the receiver's volume control. */
void early_keep(Early *e, const rade_rx_v2_state *rx, int nin) {
  if (nin != L) { e->n = 0; return; }             /* while searching, every step is one symbol long */
  memmove(e->x, e->x + L, sizeof(RADE_COMP) * (EARLY + DEEP - 2) * L);
  const RADE_COMP *from = rx->rx_buf + RADE_V2_RX_BUF_SIZE - L; RADE_COMP *to = e->x + (EARLY + DEEP - 2) * L; float g = 1 / rx->gain;
  for (int i = 0; i < L; i++) { to[i].real = from[i].real * g; to[i].imag = from[i].imag * g; }
  if (e->n < EARLY + DEEP - 1) e->n++;
}

/* The receiver has just locked. Decodes what came before into `out`, four frames at a time; returns the frames.
   `sym` gets the call sign symbol of every step. */
int early_decode(Early *e, rade_rx_v2_state *rx, float *out, float *sym) {
  int have = e->n - DEEP + 1, d = (int)rx->delta_hat, steps = 0; e->n = 0;
  if (have < 2) return 0;
  /* How well each symbol's start matches its own end, at the station's timing and frequency: near 0 before the
     over began. The most likely beginning is where the sum of what is above half the present level is greatest. */
  float ph = 2 * (float)M_PI * rx->freq_offset * RADE_V2_M / RADE_FS, c = cosf(ph), s = sinf(ph), q[EARLY], best = 0, sum = 0, level = 0; int first = have;
#define AT(k) (e->x + (EARLY - 1 - (k)) * L)       /* the three symbols the receiver saw k steps ago */
  for (int k = 0; k < have; k++) { const RADE_COMP *a = AT(k) + L + d - RADE_V2_NCP, *b = a + RADE_V2_M; float re = 0, im = 0, p = 1e-9f;
    for (int i = 0; i < RADE_V2_NCP; i++) { re += a[i].real*b[i].real + a[i].imag*b[i].imag; im += a[i].imag*b[i].real - a[i].real*b[i].imag; p += a[i].real*a[i].real + a[i].imag*a[i].imag + b[i].real*b[i].real + b[i].imag*b[i].imag; }
    q[k] = 2 * (re * c - im * s) / p; if (k < 10) level += q[k] / (have < 10 ? have : 10); }
  first = 0;
  for (int k = 0; k < have; k++) { sum += q[k] - level * 0.5f; if (sum > best) { best = sum; first = k + 1; } }
  if (first < 2) return 0;
  /* One steady volume for all of it: the receiver's own was still adjusting. */
  float p = 0; for (int i = 0; i < 8 * L; i++) { RADE_COMP v = AT(0)[DEEP * L - 1 - i]; p += v.real*v.real + v.imag*v.imag; }
  float gain = rx->agc_target / (sqrtf(p / (8 * L)) + 1e-6f);
  /* Demodulate it all, then see which of every two symbols ends a packet. */
  static float az[EARLY][RADE_V2_LATENT_DIM]; float vote[2] = {0, 0}; RADE_COMP now[RADE_V2_RX_BUF_SIZE]; int n = first < have ? first + 1 : first;
  memcpy(now, rx->rx_buf, sizeof now); memset(rx->rx_i, 0, sizeof rx->rx_i);
  for (int k = n - 1; k >= 0; k--) {
    for (int i = 0; i < DEEP * L; i++) { rx->rx_buf[i].real = AT(k)[i].real * gain; rx->rx_buf[i].imag = AT(k)[i].imag * gain; }
    extract_symbol(rx); rade_v2_ofdm_demod_frame(&rx->ofdm, rx->az_hat, rx->rx_i, -16);
    memcpy(az[k], rx->az_hat, sizeof rx->az_hat); if (k < first - 1) vote[(rx->s - 1 - k) & 1] += rade_frame_sync(&rx->sync_model, rx->az_hat, 0);
  }
  memcpy(rx->rx_buf, now, sizeof now);
  int odd = vote[1] > vote[0], m = (first - 1) / 2 + 1; float sure = 1 - powf(BETA, m);
  rx->frame_sync_odd = vote[1] / m * sure; rx->frame_sync_even = vote[0] / m * sure;      /* the receiver starts out knowing */
  rade_init_decoder_v2(&rx->dec_state);
  for (int k = first - 1; k >= 0; k--) if (((rx->s - 1 - k) & 1) == odd) {
    float f[RADE_V2_FRAMES_PER_STEP * RADE_V2_NUM_FEATURES]; rade_core_decoder_v2(&rx->dec_state, &rx->dec_model, f, az[k], 0);
    float *to = out + steps * RADE_V2_FEATURES_OUT; memset(to, 0, sizeof(float) * RADE_V2_FEATURES_OUT);
    for (int j = 0; j < RADE_V2_FRAMES_PER_STEP; j++) { float *a = f + j * RADE_V2_NUM_FEATURES; if (a[18] < -1.4f) a[18] = -1.4f; memcpy(to + j * RADE_V2_NB_TOTAL_FEATURES, a, sizeof(float) * RADE_V2_NUM_USED_FEATURES); }
    sym[steps++] = f[RADE_V2_NUM_USED_FEATURES];
  }
  return steps * RADE_V2_FRAMES_PER_STEP;
}
