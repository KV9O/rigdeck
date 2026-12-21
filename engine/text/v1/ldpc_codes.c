/* RigDeck: cut down from codec2's ldpc_codes (by David Rowe) to the one code RADE V1 uses. */
#include "ldpc_codes.h"
#include "HRA_56_56.h"
struct LDPC ldpc_codes[] = {
    {"HRA_56_56", HRA_56_56_MAX_ITER, 0, 1, 1, HRA_56_56_CODELENGTH,
     HRA_56_56_NUMBERPARITYBITS, HRA_56_56_NUMBERROWSHCOLS,
     HRA_56_56_MAX_ROW_WEIGHT, HRA_56_56_MAX_COL_WEIGHT,
     (uint16_t *)HRA_56_56_H_rows, (uint16_t *)HRA_56_56_H_cols}};
int ldpc_codes_find(const char name[]) { (void)name; return 0; }
