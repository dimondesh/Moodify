"""
Self-check for the edge tempi of the AutoMix analysis (mix.py): a track in
parts of different tempo must get each end's own tempo, and the tempo nearest
to the edge when it also changes within the last minute; a track at one tempo
keeps its single grid. A steady run the transition wouldn't play over (the
music gets loud right where the tempo changes) must not count.

Run: docker exec -w /app moodify-analyzer python3 -W ignore mix_edges.check.py
"""
import numpy as np

import mix


def track(parts, quiet=16):
    """Kick + snare + hats, `parts`: [(bpm, seconds)], the first and last
    `quiet` seconds at a lower level."""
    rng = np.random.default_rng(1)
    sr = mix.SAMPLE_RATE
    out = []
    for bpm, sec in parts:
        beat = 60.0 / bpm
        n = int(round(sec / beat / 4)) * 4
        audio = np.zeros(int(n * beat * sr) + sr)
        t = np.arange(int(0.2 * sr)) / sr
        kick = np.sin(2 * np.pi * 55 * t) * np.exp(-t * 18)
        snare = rng.standard_normal(len(t)) * np.exp(-t * 25) * 0.5
        hat = rng.standard_normal(len(t)) * np.exp(-t * 90) * 0.15
        for i in range(n):
            at = int(i * beat * sr)
            audio[at : at + len(t)] += (kick * (1.3 if i % 4 == 0 else 0.8) if i % 2 == 0 else snare) + hat
            half = at + int(beat / 2 * sr)
            audio[half : half + len(t)] += hat
        out.append(audio[: int(n * beat * sr)])
    # A constant bed: with silence between the beats a slower part measures quieter.
    whole = np.concatenate(out) * 0.5
    whole += rng.standard_normal(len(whole)) * 0.05
    if quiet:
        whole[: quiet * sr] *= 0.3
        whole[-quiet * sr :] *= 0.3
    return whole.astype(np.float32)


def close(got, want):
    """Within 2%, at any octave."""
    return min(abs(got * m / want - 1) for m in (0.5, 1, 2)) < 0.02


CASES = [
    ("one tempo", [(120, 150)], 120, 120),
    ("two parts", [(90, 70), (140, 110)], 90, 140),
    ("three parts", [(100, 60), (128, 100), (84, 60)], 100, 84),
    ("change inside the last minute", [(120, 130), (92, 45)], 120, 92),
    ("change inside the first minute", [(92, 45), (120, 130)], 92, 120),
]
failed = 0
for name, parts, start, end in CASES:
    m = mix.analyze_mix(track(parts))
    ok = close(m["startBpm"], start) and close(m["endBpm"], end) and m["startStable"] and m["endStable"]
    ok = ok and bool(np.all(np.diff(m["beats"]) > 0.1)) and bool(np.all(np.diff(m["phrases"]) > 0))
    # A re-tracked run stays inside its own part (2 s of slack).
    if m["startSteady"]:
        ok = ok and m["startSteady"][1] <= parts[0][1] + 2
    if m["endSteady"]:
        ok = ok and m["endSteady"][0] >= m["duration"] - parts[-1][1] - 2
    if len(parts) == 1:
        ok = ok and m["startSteady"] is None and m["endSteady"] is None
    failed += not ok
    print("ok  " if ok else "FAIL", name, {k: m[k] for k in ("bpm", "startBpm", "startStable", "startSteady", "endBpm", "endStable", "endSteady", "duration")})
# Loud from the tempo change on: the next track would drop right there.
m = mix.analyze_mix(track([(90, 40), (140, 120)], quiet=40))
ok = m["startSteady"] is None and not m["startStable"]
failed += not ok
print("ok  " if ok else "FAIL", "drop on the tempo change", {k: m[k] for k in ("startBpm", "startStable", "startSteady", "introEnd")})
assert not failed, f"{failed} failed"
print("mix_edges: all ok")
