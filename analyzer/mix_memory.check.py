"""
Self-check for the AutoMix analysis memory bounds (mix.py). Long tracks used
to take 2-3 GB per analysis worker (madmom's full-track STFTs and the DBN's
Viterbi back-pointers) and the workers were OOM-killed. Both fixes must give
exactly what madmom gives in one pass:

- RNN features computed in chunks: the same activations as one pass;
- _viterbi_lowmem: the same path and log probability as madmom's Viterbi,
  for the free (wide tempo) and a held (narrow tempo) processor, 3/4 and 4/4.

Run: docker exec -w /app moodify-analyzer python3 -W ignore mix_memory.check.py
"""
import numpy as np

import mix
from madmom.audio.signal import Signal
from madmom.features.downbeats import DBNDownBeatTrackingProcessor

rng = np.random.default_rng(0)


def clicks(sec, bpm):
    audio = (rng.standard_normal(int(sec * mix.SAMPLE_RATE)) * 0.01).astype(np.float32)
    step = 60.0 / bpm * mix.SAMPLE_RATE
    for i, s in enumerate(np.arange(0, len(audio) - 2000, step).astype(int)):
        audio[s : s + 2000] += np.sin(np.arange(2000) * (0.3 if i % 4 else 0.1)) * np.exp(-np.arange(2000) / 300) * 0.8
    return audio


# 1. Chunked features == one pass.
audio = clicks(100.3, 128)
whole = mix._processors()(Signal(audio, sample_rate=mix.SAMPLE_RATE, num_channels=1))
saved = mix.FEATURE_CHUNK_SEC
mix.FEATURE_CHUNK_SEC = 30
chunked = mix._activations(audio)
mix.FEATURE_CHUNK_SEC = saved
assert whole.shape == chunked.shape, (whole.shape, chunked.shape)
assert np.abs(whole - chunked).max() < 1e-4, np.abs(whole - chunked).max()

# 2. Low-memory Viterbi == madmom's, bit for bit (activations of real-ish
# audio plus noise, so paths have to choose).
act = np.clip(whole + rng.random(whole.shape).astype(np.float32) * 0.05, 0, 0.49)
for kwargs in ({}, dict(min_bpm=128 / 1.12, max_bpm=128 * 1.12), dict(min_bpm=40, max_bpm=50)):
    for hmm in DBNDownBeatTrackingProcessor(beats_per_bar=[3, 4], fps=100, **kwargs).hmms:
        path, log_p = hmm.viterbi(act)
        low_path, low_log_p = mix._viterbi_lowmem(hmm, act)
        assert np.array_equal(path, low_path), (kwargs, int(np.sum(path != low_path)))
        assert log_p == low_log_p, (kwargs, log_p, low_log_p)

# 3. _dbn takes the low-memory path past the budget and still agrees.
saved = mix.DBN_BUDGET_BYTES
native = mix._dbn(act)
mix.DBN_BUDGET_BYTES = 0
assert np.array_equal(native, mix._dbn(act))
mix.DBN_BUDGET_BYTES = saved

print("mix memory self-check: ok")
