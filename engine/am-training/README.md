# How the Broadcast filter was trained

Needs Python with PyTorch and NumPy, the MUSAN and LibriSpeech collections from openslr.org, and a graphics card or an Apple silicon Mac.

- `sim.py` makes clean speech and music sound like AM reception. It expects 16 kHz raw recordings in `data/` and LibriSpeech as WAV files.
- `net.py` is the network, and `train.py <hours> <out.pt> [start.pt]` trains it. The released filter had about 2 hours, then 4 more with `LR=1.2e-3`.
- `export.py <in.pt> src/dsp/am.bin` writes the file RigDeck uses.
- `testset.py` makes the test recordings from speakers and albums left out of the training.
