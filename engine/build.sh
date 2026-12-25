#!/bin/bash
# Rebuilds src/dsp/engine.wasm. Needs wasi-sdk 35 (set WASI to its folder), git, curl and patch.
set -e
cd "$(dirname "$0")"
CC="${WASI:?Set WASI to the wasi-sdk folder}/bin/clang"
mkdir -p work/o; cd work
[ -d rade ] || { git clone -q https://github.com/freedv/rade_c.git rade; git -C rade checkout -q 79e3374f1cebd8bbccf037243c7f6d83b1ebac14; }
if [ ! -d opus ]; then
  curl -sL -o opus.zip https://github.com/xiph/opus/archive/940d4e5af64351ca8ba8390df3f555484c567fbb.zip
  mkdir opus; tar xf opus.zip -C opus --strip-components 1
  H=4ed9445b96698bad25d852e912b41495ddfa30c8dbc8a55f9cde5826ed793453
  curl -sL -o opus_data.tar.gz https://media.xiph.org/opus/models/opus_data-$H.tar.gz
  echo "$H  opus_data.tar.gz" | shasum -a 256 -c -
  tar xzmf opus_data.tar.gz -C opus
  patch opus/dnn/nnet.h < rade/src/opus-nnet.h.diff; patch opus/dnn/nnet.c < rade/src/opus-nnet.c.diff
fi
tar xJf ../nnr/models.tar.xz
C="-O3 -msimd128 -w -ffunction-sections -fdata-sections -ffast-math -fno-finite-math-only -DNDEBUG -DDISABLE_DEBUG_FLOAT"
OP="-include ../config.h -I.. -Iopus/dnn -Iopus/celt -Iopus/include -Iopus/silk -Iopus"
RA="-DIS_BUILDING_RADE_API=1 -Irade/src -Iopus/dnn -Iopus/celt -Iopus/include -Iopus/silk -Iopus"
NN="-I.. -I../nnr"
rm -f o/*.o
for f in enc dec enc_data dec_data dsp ofdm bpf acq tx rx enc_v2 dec_v2 sync enc_v2_data dec_v2_data sync_data v2_ofdm tx_v2; do "$CC" $C $RA -c -o o/r_$f.o rade/src/rade_$f.c & done; wait
for f in fargan fargan_data freq kiss99 lpcnet_enc lpcnet_tables nnet nnet_default parse_lpcnet_weights pitchdnn pitchdnn_data burg; do "$CC" $C $OP -c -o o/d_$f.o opus/dnn/$f.c & done; wait
for f in kiss_fft pitch celt_lpc mathops entcode cwrs bands rate laplace; do "$CC" $C $OP -c -o o/c_$f.o opus/celt/$f.c & done; wait
for f in nnet nnio nnr; do "$CC" $C $NN -c -o o/n_$f.o ../nnr/$f.c & done; wait
for i in 0 1 2 3; do "$CC" $C $NN -c -o o/n_model_$i.o nnr_model_$i.c & done; wait
"$CC" $C $RA -c -o o/early.o ../early.c          # RADE's own rade_rx_v2.c, plus the first words of an over
"$CC" $C $RA -c -o o/quality.o ../quality.c      # RADE's own rade_api.c, plus one measurement
"$CC" $C $NN -c -o o/fft.o ../fft.c
# Call signs inside RADE, by the FreeDV project. Both versions use the same names, so V1's get a prefix.
V1=""; for n in rade_text_create rade_text_destroy rade_text_generate_tx_string rade_text_rx rade_text_set_rx_callback rade_text_enable_stats_output encode; do V1="$V1 -D$n=v1_$n"; done
for f in rade_text HRA_56_56 mpdecode_core gp_interleaver phi0 ldpc_codes; do "$CC" $C $V1 -I../text/v1 -c -o o/t1_$f.o ../text/v1/$f.c; done
"$CC"++ $C -std=c++17 -fno-exceptions -fno-rtti -I../text/v2 -c -o o/t2_rade_text.o ../text/v2/rade_text.cpp
"$CC" $C "-D__declspec(x)=" $RA -I../nnr -I../text/v2 -c -o o/dsp.o ../dsp.c
"$CC"++ -mexec-model=reactor -O3 -Wl,--gc-sections,--strip-all,--export=malloc,-z,stack-size=4194304,--initial-memory=134217728,--max-memory=1073741824 o/*.o -lm -o ../../src/dsp/engine.wasm
ls -l ../../src/dsp/engine.wasm
