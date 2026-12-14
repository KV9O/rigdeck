#define PORT
#ifndef _comm_h
#define _comm_h
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifndef _WIN32
#define __declspec(x)
#define __forceinline inline
#endif
typedef double complex[2];
#define PI 3.1415926535897932
#define TWOPI 6.2831853071795864
#define max(a,b) (((a)>(b))?(a):(b))
#define min(a,b) (((a)<(b))?(a):(b))
#define dprintf(...) do{}while(0)
#define _aligned_free free
static inline void* malloc0(size_t n){ return calloc(1, n?n:1); }
/* small stand-in for the two FFTW transforms nnr.c uses (power-of-two, double) */
typedef double fftw_complex[2];
typedef struct fftp* fftw_plan;
#define FFTW_PATIENT 0
fftw_plan fftw_plan_dft_r2c_1d(int n,double*in,fftw_complex*out,unsigned f);
fftw_plan fftw_plan_dft_c2r_1d(int n,fftw_complex*in,double*out,unsigned f);
void fftw_execute(fftw_plan p); void fftw_destroy_plan(fftw_plan p);
#include "nnr.h"
#endif
