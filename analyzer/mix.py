"""
AutoMix analysis (mobile phase 7b): what a DJ-style transition needs to know
about a track. Full-track pass, run once at ingest (or by the backfill script):

- beat grid: every beat and the downbeats (bar starts), madmom RNN + DBN;
- bars: per-bar energy (0..1 within the track) and bass presence, for the
  volume curve and the bass swap;
- phrases: groups of PHRASE_BARS bars, aligned to where the music changes
  (novelty of per-bar timbre), so transitions start and land on phrase starts;
- sections: runs of phrases with similar sound, with their energy;
- intro / outro: where the body starts and where the final low-energy part
  begins, plus where sound starts and ends (contentStart / contentEnd).

Times are seconds, rounded to ms. `tempoStable` false (live recordings, rubato,
tempo changes, unreliable grid) tells the client not to beatmatch.

Version 2: the beat grid is tracked twice. A free first pass finds the track's
dominant tempo; the second pass is held within ±TEMPO_WINDOW of it, so the grid
no longer flips to half / double / triplet time between sections (which broke
bars and phrases on a quarter of the catalogue). Stability is then how well
the first pass agrees with the held grid. Phrases count from the first
downbeat of the music unless another offset fits the changes clearly better.

Version 3: an edge (start / end) the held grid doesn't fit is tracked again on
its own tempo: a track in parts of different tempo has a fine beat at both
ends, just not the same one. Within EDGE_ZONE_SEC of the edge the steady run
nearest to it counts (`startSteady` / `endSteady`: [from, to], the part the
start / end tempo holds for; null when the edge was fine as it was). A run the
transition wouldn't play over is dropped and the edge stays as it was.
"""
import functools
import warnings

import numpy as np

np.float = float
np.int = int
np.bool = bool

import essentia.standard as es
from madmom.audio.signal import Signal
from madmom.features.downbeats import DBNDownBeatTrackingProcessor, RNNDownBeatProcessor

MIX_VERSION = 3
SAMPLE_RATE = 44100
PHRASE_BARS = 8
FRAME = 2048
HOP = 1024
MIN_DURATION_SEC = 30.0
# Novelty kernel half-width in bars (Foote checkerboard over the bar SSM).
KERNEL_BARS = 4
# A phrase counts as "body" at this share of the body energy level.
BODY_SHARE = 0.8
# Bars at each end that give the start / end tempo.
EDGE_BARS = 16
# Intro / outro may take at most this share of the track.
EDGE_SHARE = 0.4
# Second beat-tracking pass: tempo held within this factor of the dominant one.
TEMPO_WINDOW = 1.12
# A first-pass beat agrees with the held grid within this (seconds).
AGREE_SEC = 0.07
# Share of agreeing beats for a stable grid (whole track / its edges).
STABLE_SHARE = 0.85
# An unstable edge: the steady run nearest to it is looked for this far in,
# on the tempi heard in windows of EDGE_WINDOW_SEC, each held this tightly.
EDGE_ZONE_SEC = 60.0
EDGE_WINDOW_SEC = 16.0
EDGE_TEMPO_WINDOW = 1.06
# The run is followed past the zone, up to this far from the edge.
EDGE_REACH_SEC = 120.0
# Shortest steady run that counts; this many odd bars in a row end it.
RUN_BARS = 8
RUN_SEC = 14.0
RUN_GAP_BARS = 2
# The bars a transition plays over, before and after its drop (automix.ts:
# its usual build and its longest tail; MIN_LEAD_BARS and PUSH_BARS are its).
LEAD_BARS = 8
TAIL_BARS = 4
MIN_LEAD_BARS = 4
PUSH_BARS = 4
# Phrase offsets other than 0 (from the first downbeat) must beat it by this
# factor of novelty; offset 4 (a 4-bar intro) by the smaller one.
OFFSET_BIAS = 1.3
OFFSET4_BIAS = 1.12

# madmom's Viterbi keeps a uint32 back-pointer per frame and state: ~5.9 MB
# per second of track for the free pass (55-215 BPM, ~15k states), more for
# slow held tempi. Long tracks took 2-3 GB per worker and were OOM-killed.
# Above this budget the same decoding runs in _viterbi_lowmem.
FPS = 100
DBN_BUDGET_BYTES = 300e6

_rnn = None


def _processors():
    global _rnn
    if _rnn is None:
        _rnn = RNNDownBeatProcessor()
    return _rnn


# The RNN's input features (three full STFTs at 100 fps) took ~3.4 MB per
# second of track. They are frame-local, so they're computed in
# FEATURE_CHUNK_SEC pieces (with FEATURE_PAD_SEC either side for the window and
# the spectral difference) and the network still sees the whole track at once:
# the same activations as one pass. (Chunking the network itself changed beats:
# the BLSTMs carry long context.)
FEATURE_CHUNK_SEC = 60
FEATURE_PAD_SEC = 1


def _activations(audio):
    """RNNDownBeatProcessor activations (frames × [beat, downbeat], 100 fps)."""
    rnn = _processors()
    features, rest = rnn.processors[0], rnn.processors[1:]
    hop = SAMPLE_RATE // FPS
    size, pad = FEATURE_CHUNK_SEC * SAMPLE_RATE, FEATURE_PAD_SEC * SAMPLE_RATE
    if len(audio) <= size + 2 * pad:
        return rnn(Signal(audio, sample_rate=SAMPLE_RATE, num_channels=1))
    parts = []
    for start in range(0, len(audio), size):
        lo, hi = max(0, start - pad), min(len(audio), start + size + pad)
        f = features(Signal(audio[lo:hi], sample_rate=SAMPLE_RATE, num_channels=1))
        a = (start - lo) // hop
        parts.append(f[a:] if hi == len(audio) else f[a : a + size // hop])
        if hi == len(audio):
            break
    data = np.concatenate(parts)
    for processor in rest:
        data = processor(data)
    return data


def _viterbi_lowmem(hmm, observations):
    """HiddenMarkovModel.viterbi (madmom 0.16.1, ml/hmm.pyx) with the same
    arithmetic and tie-breaking, so the same path and log probability. Only
    the states with more than one way in (beat starts, ~240 of ~15k) make a
    choice; every other state has exactly one predecessor, so only the former
    keep back-pointers (one byte per frame each)."""
    tm, om = hmm.transition_model, hmm.observation_model
    states, pointers, log_trans = tm.states, tm.pointers, tm.log_probabilities
    num_states, num_trans = tm.num_states, len(tm.states)
    count = np.diff(pointers).astype(np.int64)
    multi = np.nonzero(count > 1)[0]
    single = np.nonzero(count == 1)[0]
    single_ptr = pointers[single].astype(np.int64)
    # Each multi-in state's transitions in pointer order, padded with an index
    # one past the end (always -inf). argmax takes the first maximum, as
    # madmom's strict `>` scan does.
    width = int(count.max()) if len(count) else 1
    choices = np.full((len(multi), width), num_trans, dtype=np.int64)
    for row, state in enumerate(multi):
        choices[row, : count[state]] = np.arange(pointers[state], pointers[state + 1])
    om_ptr = om.pointers[np.repeat(np.arange(num_states), count)]
    densities = om.log_densities(observations)
    num_obs = len(observations)

    previous = np.log(hmm.initial_distribution)
    current = np.full(num_states, -np.inf)
    trans = np.empty(num_trans + 1)
    trans[-1] = -np.inf
    bt = np.zeros((num_obs, len(multi)), dtype=np.uint8 if width < 256 else np.uint16)
    rows = np.arange(len(multi))
    for frame in range(num_obs):
        # previous[prev_state] + tm_probabilities[pointer] + density, in that
        # order (float sums aren't associative).
        np.add(previous[states], log_trans, out=trans[:-1])
        trans[:-1] += densities[frame][om_ptr]
        # madmom's `>` never picks a NaN candidate.
        trans[np.isnan(trans)] = -np.inf
        current[single] = trans[single_ptr]
        cand = trans[choices]
        best = cand.argmax(axis=1)
        current[multi] = cand[rows, best]
        bt[frame] = best
        previous, current = current, previous

    state = int(previous.argmax())
    log_probability = previous[state]
    if np.isinf(log_probability):
        warnings.warn("-inf log probability during Viterbi decoding cannot find a valid path", RuntimeWarning)
        return np.empty(0, dtype=np.uint32), log_probability
    row_of = np.full(num_states, -1, dtype=np.int64)
    row_of[multi] = rows
    single_prev = np.zeros(num_states, dtype=np.int64)
    single_prev[single] = states[single_ptr]
    path = np.empty(num_obs, dtype=np.uint32)
    for frame in range(num_obs - 1, -1, -1):
        path[frame] = state
        row = row_of[state]
        state = int(single_prev[state] if row < 0 else states[choices[row, bt[frame, row]]])
    return path, log_probability


def _dbn(act, beats_per_bar=(3, 4), **kwargs):
    """DBNDownBeatTrackingProcessor(beats_per_bar=[3, 4], fps=100, **kwargs)
    on `act`; past DBN_BUDGET_BYTES of back-pointers its HMMs decode with
    _viterbi_lowmem (same result). Returns [[time, position]]."""
    dbn = DBNDownBeatTrackingProcessor(beats_per_bar=list(beats_per_bar), fps=FPS, **kwargs)
    for hmm in dbn.hmms:
        if len(act) * hmm.transition_model.num_states * 4 > DBN_BUDGET_BYTES:
            hmm.viterbi = functools.partial(_viterbi_lowmem, hmm)
    return dbn(act)


def _dominant_tempo(beats):
    """BPM most beats of a free pass sit at (log histogram, 3% bins)."""
    bpm = 60.0 / np.diff(beats)
    bpm = bpm[(bpm > 40) & (bpm < 250)]
    if len(bpm) == 0:
        return None
    logs = np.log(bpm)
    bins = np.arange(np.log(40), np.log(250) + 0.03, 0.03)
    hist, edges = np.histogram(logs, bins=bins)
    # Smooth over neighbours so a tempo on a bin edge isn't split in two.
    smooth = np.convolve(hist, [1, 2, 1], mode="same")
    i = int(smooth.argmax())
    near = logs[(logs >= edges[max(0, i - 1)]) & (logs < edges[min(len(edges) - 1, i + 2)])]
    return float(np.exp(np.median(near))) if len(near) else float(np.exp((edges[i] + edges[i + 1]) / 2))


def _agreement(free, held, tolerance=AGREE_SEC):
    """Share of first-pass beats on the held grid: on a beat, or halfway
    between two (a first pass at double tempo); a first pass at half tempo
    lands on every other beat. 1.0 when the first pass has no beats there."""
    if len(free) == 0 or len(held) < 2:
        return 1.0
    mids = (held[:-1] + held[1:]) / 2
    grid = np.sort(np.concatenate([held, mids]))
    idx = np.clip(np.searchsorted(grid, free), 1, len(grid) - 1)
    dist = np.minimum(np.abs(free - grid[idx - 1]), np.abs(free - grid[idx]))
    return float(np.mean(dist <= tolerance))


def _track_grid(act):
    """(held grid [[time, position]], free-pass beat times)."""
    free = _dbn(act)
    if len(free) < 16:
        return free, free[:, 0] if len(free) else np.array([])
    tempo = _dominant_tempo(free[:, 0])
    if tempo is None:
        return free, free[:, 0]
    held = _dbn(
        act,
        min_bpm=max(40.0, tempo / TEMPO_WINDOW),
        max_bpm=min(250.0, tempo * TEMPO_WINDOW),
    )
    return (held if len(held) >= 16 else free), free[:, 0]


def _steady_runs(held, free):
    """Runs of even bars the free pass agrees with: [(first, last downbeat)]."""
    down = held[held[:, 1] == 1][:, 0]
    if len(down) <= RUN_BARS:
        return []
    beats, lengths = held[:, 0], np.diff(down)
    local = np.array([np.median(lengths[max(0, i - 4) : i + 5]) for i in range(len(lengths))])
    good = np.abs(lengths / local - 1) < 0.04
    # At fast tempi AGREE_SEC spans most of a half beat and any tempo would
    # "agree": here it scales with the beat, and the free pass must also be at
    # the same tempo (or its double / half) around the bar.
    beat = float(np.median(np.diff(beats)))
    tolerance = min(AGREE_SEC, 0.15 * beat)
    gaps, mids = np.diff(free), (free[:-1] + free[1:]) / 2
    for i, (a, b) in enumerate(zip(down[:-1], down[1:])):
        inside = free[(free >= a - AGREE_SEC) & (free < b - AGREE_SEC)]
        near = gaps[(mids >= a - 2 * beat) & (mids <= b + 2 * beat)]
        ratio = float(np.median(near)) / beat if len(near) else 0.0
        good[i] &= min(abs(ratio / x - 1) for x in (0.5, 1, 2)) < 0.05
        good[i] &= len(inside) > 0 and _agreement(inside, beats, tolerance) >= 0.75
    runs, idx = [], np.nonzero(good)[0]
    if len(idx) == 0:
        return []
    for part in np.split(idx, np.nonzero(np.diff(idx) > RUN_GAP_BARS)[0] + 1):
        a, b = part[0], part[-1] + 1
        if (
            b - a >= RUN_BARS
            and down[b] - down[a] >= RUN_SEC
            and len(part) >= STABLE_SHARE * (b - a)
            and _agreement(free[(free >= down[a]) & (free <= down[b])], beats, tolerance) >= STABLE_SHARE
        ):
            runs.append((float(down[a]), float(down[b])))
    return runs


def _edge_grid(act, free, tempo, beats_per_bar, edge):
    """The steady run nearest to the track's start / end on its own tempo:
    (grid [[time, position]] of the run, (from, to)), or None."""
    first, last = free[0], free[-1]
    if edge == "start":
        lo, hi = first, min(last, first + EDGE_REACH_SEC)
        zone = (first, min(last, first + EDGE_ZONE_SEC))
    else:
        lo, hi = max(first, last - EDGE_REACH_SEC), last
        zone = (max(first, last - EDGE_ZONE_SEC), last)
    tempi = []
    for t in np.arange(zone[0], max(zone[0], zone[1] - EDGE_WINDOW_SEC) + 0.1, EDGE_WINDOW_SEC / 4):
        near = free[(free >= t) & (free <= t + EDGE_WINDOW_SEC)]
        local = _dominant_tempo(near) if len(near) >= 8 else None
        if local is None:
            continue
        # The same tempo heard double or half: keep the track's octave.
        for octave in (0.5, 2.0):
            if abs(np.log(local * octave / tempo)) < np.log(EDGE_TEMPO_WINDOW):
                local *= octave
        if all(abs(np.log(local / x)) > 0.03 for x in tempi):
            tempi.append(local)
    frame0 = max(0, int((lo - 1) * FPS))
    part = act[frame0 : int((hi + 1) * FPS)]
    best = None
    for local in tempi:
        held = _dbn(
            part,
            beats_per_bar=[beats_per_bar],
            min_bpm=max(40.0, local / EDGE_TEMPO_WINDOW),
            max_bpm=min(250.0, local * EDGE_TEMPO_WINDOW),
        )
        if len(held) < 16:
            continue
        held = held + [frame0 / FPS, 0]
        for a, b in _steady_runs(held, free):
            away = a - first if edge == "start" else last - b
            inside = min(b, zone[1]) - max(a, zone[0])
            if inside < RUN_SEC:
                continue
            # Nearest to the edge; about as near (2 s): the longer one.
            key = (round(away / 2), a - b)
            if best is None or key < best[0]:
                best = (key, held[(held[:, 0] >= a - 0.01) & (held[:, 0] <= b + 0.01)], (a, b))
    return None if best is None else best[1:]


def _drop_bar(mix):
    """The bar a transition into the track lands on: dropPoint in
    mobile/src/player/automix.ts (keep the two in step)."""
    down, e = np.array(mix["downbeats"]), mix["energy"]
    nearest = lambda t: int(np.argmin(np.abs(down - t)))
    first = int(np.searchsorted(down, mix["contentStart"] - 0.05))
    first = first if first < len(down) else 0
    body = max(first, nearest(mix["introEnd"]))
    limit = min(mix["duration"] * 0.4, down[min(len(down) - 1, body + 8)])
    starts = sorted({nearest(p) + k for p in mix["phrases"] for k in (0, 4)})
    found, best = None, None
    for i in starts:
        if i <= first or i >= len(e) - 4 or down[i] > limit:
            continue
        after = float(np.mean(e[i : i + 4]))
        jump = after - float(np.mean(e[max(first, i - 4) : i]))
        if after >= 0.55 and jump >= 0.2:
            found = i
            break
        if after >= 0.55 and jump > 0.1 and (best is None or jump > best[1]):
            best = (i, jump)
    if found is None:
        found = best[0] if best else body
    if found - first < MIN_LEAD_BARS:
        found = next((i for i in starts if i >= first + PUSH_BARS), first + PUSH_BARS)
    return min(found, len(down) - 1)


def _covers(mix, run, edge):
    """Whether the steady `run` holds where a transition plays: LEAD_BARS
    before its drop (or from the first sound) to TAIL_BARS after (or the end)."""
    down = mix["downbeats"]
    if edge == "start":
        i = _drop_bar(mix)
    else:
        # swapIndex in automix.ts: the first phrase from the outro on.
        i = int(np.argmin(np.abs(np.array(down) - mix["outroStart"])))
    bar = float(np.median(np.diff(down)))
    lo = max(down[max(0, i - LEAD_BARS)], mix["contentStart"])
    hi = min(down[min(len(down) - 1, i + TAIL_BARS)], mix["contentEnd"] - bar)
    return run[0] <= lo + bar / 2 and run[1] >= max(hi, down[i]) - bar / 2


def _splice(grid, run):
    """`grid` with the beats of `run` in place of its own there."""
    half = float(np.median(np.diff(run[:, 0]))) / 2
    before = grid[grid[:, 0] < run[0, 0] - half]
    after = grid[grid[:, 0] > run[-1, 0] + half]
    return np.concatenate([before, run, after])


def _r(x):
    return round(float(x), 3)


def _frame_features(audio):
    """Per frame: energy (dB), low band (<150 Hz) share, 12 MFCCs."""
    window = es.Windowing(type="hann", size=FRAME)
    spectrum = es.Spectrum(size=FRAME)
    mfcc = es.MFCC(inputSize=FRAME // 2 + 1, sampleRate=SAMPLE_RATE, numberCoefficients=13)
    low = es.EnergyBand(sampleRate=SAMPLE_RATE, startCutoffFrequency=20, stopCutoffFrequency=150)
    total = es.Energy()
    db, bass, coeffs = [], [], []
    for frame in es.FrameGenerator(audio, frameSize=FRAME, hopSize=HOP, startFromZero=True):
        spec = spectrum(window(frame))
        e = float(total(spec)) + 1e-12
        db.append(10 * np.log10(float(np.mean(frame ** 2)) + 1e-12))
        bass.append(float(low(spec)) / e)
        coeffs.append(mfcc(spec)[1][1:])
    return np.array(db), np.array(bass), np.array(coeffs)


def _novelty(features):
    """Foote novelty at each bar start: how much the sound changes there."""
    n = len(features)
    if n < 2 * KERNEL_BARS + 1:
        return np.zeros(n)
    z = (features - features.mean(axis=0)) / (features.std(axis=0) + 1e-9)
    norm = np.linalg.norm(z, axis=1, keepdims=True) + 1e-9
    ssm = (z / norm) @ (z / norm).T
    k = KERNEL_BARS
    sign = np.ones((2 * k, 2 * k))
    sign[:k, k:] = -1
    sign[k:, :k] = -1
    g = np.exp(-0.5 * (np.linspace(-1, 1, 2 * k) / 0.5) ** 2)
    kernel = sign * np.outer(g, g)
    out = np.zeros(n)
    for i in range(k, n - k + 1):
        out[i] = float(np.sum(ssm[i - k : i + k, i - k : i + k] * kernel))
    out = np.maximum(out, 0)
    peak = out.max()
    return out / peak if peak > 0 else out


def analyze_mix(audio):
    """`audio`: mono float32 @ 44.1 kHz. Returns None for very short tracks or no beats."""
    duration = len(audio) / float(SAMPLE_RATE)
    if duration < MIN_DURATION_SEC:
        return None
    act = _activations(audio)
    grid, free = _track_grid(act)
    if len(grid) < 16:
        return None
    beats = grid[:, 0]
    positions = grid[:, 1].astype(int)
    downbeats = beats[positions == 1]
    if len(downbeats) < 2 * PHRASE_BARS:
        return None
    beats_per_bar = int(np.bincount(np.diff(np.where(positions == 1)[0])).argmax())
    beat_sec = float(np.median(np.diff(beats)))
    bpm = 60.0 / beat_sec

    # Stable tempo: nearly every bar is as long as the typical one. (Beat
    # intervals jitter by a frame, 10 ms, so their spread says little.)
    def regularity(lengths):
        return float(np.mean(np.abs(lengths / np.median(lengths) - 1) < 0.04))

    def local_bpm(lengths):
        return round(60.0 * beats_per_bar / float(np.median(lengths)), 2)

    # The held grid is regular by construction; whether it is *right* is how
    # well the free pass agrees with it (live drift, rubato and wrong grids
    # disagree).
    def agree(a, b):
        return _agreement(free[(free >= a) & (free <= b)], beats[(beats >= a - 1) & (beats <= b + 1)])

    # What a transition meets: the tempo over the bars where the track starts
    # and ends (it may change in between).
    bar_lengths = np.diff(downbeats)
    edge = min(EDGE_BARS, len(bar_lengths))
    start_bpm, end_bpm = local_bpm(bar_lengths[:edge]), local_bpm(bar_lengths[-edge:])
    start_stable = regularity(bar_lengths[:edge]) >= 0.9 and agree(downbeats[0], downbeats[edge]) >= STABLE_SHARE
    end_stable = regularity(bar_lengths[-edge:]) >= 0.9 and agree(downbeats[-1 - edge], beats[-1]) >= STABLE_SHARE

    # An edge off the track's grid gets its own (see version 3 above).
    start_steady = None if start_stable else _edge_grid(act, free, bpm, beats_per_bar, "start")
    end_steady = None if end_stable else _edge_grid(act, free, bpm, beats_per_bar, "end")
    frames = _frame_features(audio)

    def build(start_steady, end_steady):
        return _describe(
            duration, grid, free, frames, beats_per_bar, bpm, regularity, local_bpm,
            (start_bpm, start_stable, start_steady), (end_bpm, end_stable, end_steady),
        )

    mix = build(start_steady, end_steady)
    keep_start = start_steady if start_steady and _covers(mix, start_steady[1], "start") else None
    keep_end = end_steady if end_steady and _covers(mix, end_steady[1], "end") else None
    if keep_start is not start_steady or keep_end is not end_steady:
        mix = build(keep_start, keep_end)
    return mix


def _describe(duration, grid, free, frames, beats_per_bar, bpm, regularity, local_bpm, start, end):
    """The analysis on `grid`, with the re-tracked edges (if any) spliced in."""
    start_bpm, start_stable, start_steady = start
    end_bpm, end_stable, end_steady = end
    downbeats = grid[grid[:, 1].astype(int) == 1][:, 0]
    seams = []
    for name, found in (("start", start_steady), ("end", end_steady)):
        if found is None:
            continue
        run, (a, b) = found
        run_down = run[run[:, 1] == 1][:, 0]
        # The track's own grid stays where it says the same.
        own = downbeats[(downbeats >= a - AGREE_SEC) & (downbeats <= b + AGREE_SEC)]
        same = len(own) == len(run_down) and np.mean(np.abs(own - run_down) <= AGREE_SEC) >= 0.9
        if not same:
            grid = _splice(grid, run)
            seams += [a, b]
        lengths = np.diff(run_down)
        if name == "start":
            start_bpm, start_stable = local_bpm(lengths[:EDGE_BARS]), True
        else:
            end_bpm, end_stable = local_bpm(lengths[-EDGE_BARS:]), True
    beats = grid[:, 0]
    downbeats = beats[grid[:, 1].astype(int) == 1]
    regular = regularity(np.diff(downbeats))
    agree_all = _agreement(free, beats)

    db, bass, coeffs = frames
    frame_t = (np.arange(len(db)) * HOP + FRAME / 2) / SAMPLE_RATE
    bar_len = float(np.median(np.diff(downbeats)))
    bar_edges = np.append(downbeats, min(duration, downbeats[-1] + bar_len))

    bar_db, bar_bass, bar_feat = [], [], []
    for a, b in zip(bar_edges[:-1], bar_edges[1:]):
        idx = (frame_t >= a) & (frame_t < b)
        if not idx.any():
            idx = [int(np.argmin(np.abs(frame_t - a)))]
        bar_db.append(float(np.mean(db[idx])))
        bar_bass.append(float(np.mean(bass[idx])))
        bar_feat.append(np.append(np.mean(coeffs[idx], axis=0), np.mean(db[idx]) / 10))
    bar_db = np.array(bar_db)
    lo, hi = np.percentile(bar_db, 5), np.percentile(bar_db, 95)
    energy = np.clip((bar_db - lo) / max(hi - lo, 1e-6), 0, 1)
    bass_hi = np.percentile(bar_bass, 95)
    bass_level = np.clip(np.array(bar_bass) / max(bass_hi, 1e-6), 0, 1)
    novelty = _novelty(np.array(bar_feat))

    loud = np.where(db > db.max() - 40)[0]
    content_start = frame_t[loud[0]] - FRAME / 2 / SAMPLE_RATE if len(loud) else 0.0
    content_end = frame_t[loud[-1]] + FRAME / 2 / SAMPLE_RATE if len(loud) else duration

    n_bars = len(downbeats)
    # Phrase grid: songs are built in 8-bar phrases from their first downbeat
    # (or after a 4-bar intro). Another offset wins only when its phrase
    # starts sit on clearly bigger changes; novelty alone is noisy.
    # Where a re-tracked edge begins or ends, the count starts anew.
    base = int(np.searchsorted(downbeats, content_start - 0.05))
    base = min(base, n_bars - 1)
    bias = {0: OFFSET_BIAS, 4: OFFSET4_BIAS}
    cut_bars = sorted({int(np.searchsorted(downbeats, t - AGREE_SEC)) for t in seams})
    cut_bars = [0] + [c for c in cut_bars if base < c <= n_bars - PHRASE_BARS] + [n_bars]
    phrase_bars = []
    for lo_bar, hi_bar in zip(cut_bars[:-1], cut_bars[1:]):
        origin = max(base, lo_bar)
        score = {}
        for o in range(min(PHRASE_BARS, hi_bar - lo_bar)):
            starts = list(range(lo_bar + (origin - lo_bar + o) % PHRASE_BARS, hi_bar, PHRASE_BARS))
            score[o] = float(np.mean(novelty[starts])) if starts else 0.0
        offset = max(score, key=lambda o: score[o] * bias.get(o, 1.0))
        phrase_bars += range(lo_bar + (origin - lo_bar + offset) % PHRASE_BARS, hi_bar, PHRASE_BARS)
    phrase_energy = [float(np.mean(energy[p : p + PHRASE_BARS])) for p in phrase_bars]

    # Sections: phrase starts where the sound changes clearly.
    nov_at = np.array([novelty[p] for p in phrase_bars])
    threshold = float(np.mean(nov_at) + 0.25 * np.std(nov_at)) if len(nov_at) else 1.0
    cuts = [0] + [i for i in range(1, len(phrase_bars)) if nov_at[i] >= threshold]
    sections = []
    for j, start in enumerate(cuts):
        stop = cuts[j + 1] if j + 1 < len(cuts) else len(phrase_bars)
        a_bar = 0 if start == 0 else phrase_bars[start]
        b_bar = phrase_bars[stop] if stop < len(phrase_bars) else n_bars
        sections.append(
            {
                "start": _r(bar_edges[a_bar]),
                "end": _r(bar_edges[b_bar]),
                "energy": round(float(np.mean(energy[a_bar:b_bar])), 2),
            }
        )

    # Intro / outro on the phrase grid, against the body level.
    body = float(np.percentile(phrase_energy, 70)) * BODY_SHARE
    intro_end = bar_edges[phrase_bars[0]]
    for p, e in zip(phrase_bars, phrase_energy):
        if bar_edges[p] > duration * EDGE_SHARE:
            break
        if e >= body:
            intro_end = bar_edges[p]
            break
    outro_start = bar_edges[phrase_bars[-1]]
    for i, (p, e) in reversed(list(enumerate(zip(phrase_bars, phrase_energy)))):
        if bar_edges[p] < duration * (1 - EDGE_SHARE):
            break
        if e >= body:
            outro_start = bar_edges[phrase_bars[i + 1]] if i + 1 < len(phrase_bars) else bar_edges[p]
            break

    return {
        "version": MIX_VERSION,
        "duration": _r(duration),
        "bpm": round(bpm, 2),
        "beatsPerBar": beats_per_bar,
        "tempoStable": regular >= 0.9 and agree_all >= STABLE_SHARE,
        "barRegularity": round(regular, 3),
        "gridAgreement": round(agree_all, 3),
        "startBpm": start_bpm,
        "startStable": bool(start_stable),
        "startSteady": [_r(t) for t in start_steady[1]] if start_steady else None,
        "endBpm": end_bpm,
        "endStable": bool(end_stable),
        "endSteady": [_r(t) for t in end_steady[1]] if end_steady else None,
        "beats": [_r(t) for t in beats],
        "downbeats": [_r(t) for t in downbeats],
        "phraseBars": PHRASE_BARS,
        "phrases": [_r(bar_edges[p]) for p in phrase_bars],
        "sections": sections,
        "introEnd": _r(intro_end),
        "outroStart": _r(outro_start),
        "contentStart": _r(max(0.0, content_start)),
        "contentEnd": _r(min(duration, content_end)),
        "energy": [round(float(e), 2) for e in energy],
        "bass": [round(float(b), 2) for b in bass_level],
    }
