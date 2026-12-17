#!/bin/bash
# Rebuilds src/dsp/am.wasm. Needs wasi-sdk 35 (set WASI to its folder).
set -e
cd "$(dirname "$0")"
"${WASI:?Set WASI to the wasi-sdk folder}/bin/clang" -mexec-model=reactor -O3 -msimd128 -ffast-math -fno-finite-math-only -Wl,--gc-sections,--strip-all,--export=malloc am.c -lm -o ../src/dsp/am.wasm
ls -l ../src/dsp/am.wasm
