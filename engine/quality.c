/* How much of the signal is really there at this moment, 0 (only noise) to 1. RADE's receiver keeps this to
   itself, so its interface file is built here with one more function. Each symbol starts with a copy of its own
   end; the better the two still match, the better the signal. V1 is measured over each packet. V2 has few samples
   per step, so `run` (2 numbers, kept by the caller) averages it over some 150 ms; `fresh` starts it at a new lock. */
#include "rade_api.c"
float rade_quality(struct rade *r, float *run, int fresh) {
  if (r->flags & RADE_MODE_V2) {
    rade_rx_v2_state *v = &r->rx_v2; int g = (int)v->delta_hat; g = g < 0 ? 0 : g > RADE_V2_SYM_LEN - 1 ? RADE_V2_SYM_LEN - 1 : g;
    RADE_COMP now = fresh ? v->Ry_smooth[g] : v->Ry_norm[g]; float k = fresh ? 1 : 0.13f;
    run[0] += k * (now.real - run[0]); run[1] += k * (now.imag - run[1]);
    return sqrtf(run[0]*run[0] + run[1]*run[1]);
  }
  float re = 0, im = 0, e = 1e-9f; int t = r->rx.tmax - RADE_NCP, sym = RADE_M + RADE_NCP; if (t < 0) t = 0;
  for (int s = 0; s < RADE_NMF / sym; s++) for (int k = 0; k < RADE_NCP; k++) {
    RADE_COMP a = r->rx.rx_buf[t + s*sym + k], b = r->rx.rx_buf[t + s*sym + k + RADE_M];
    re += a.real*b.real + a.imag*b.imag; im += a.imag*b.real - a.real*b.imag; e += a.real*a.real + a.imag*a.imag + b.real*b.real + b.imag*b.imag; }
  /* The station's exact frequency is known, so only a match with the right phase counts. That rules out most noise. */
  float w = 2 * M_PI * r->rx.fmax * RADE_M / RADE_FS;
  return 2 * (re*cosf(w) - im*sinf(w)) / e;
}
