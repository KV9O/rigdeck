/* RigDeck: cut down from codec2's ldpc_codes to the one code RADE V1 uses. */
#include "mpdecode_core.h"
extern struct LDPC ldpc_codes[];
int ldpc_codes_find(const char name[]);
