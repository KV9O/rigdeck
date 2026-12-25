#include "rade_rx_v2.h"
#define EARLY 50                                  /* symbols to look back at most: one second */
typedef struct { int n; RADE_COMP x[(EARLY + 2) * RADE_V2_SYM_LEN]; } Early;
void early_keep(Early *, const rade_rx_v2_state *, int nin);
int early_decode(Early *, rade_rx_v2_state *, float *out, float *sym);
