#!/usr/bin/env python3
"""Phase 2 model comparison: vectors of the local candidates for the fixed song pool.

Every model hears the same audio: the windows the production /embed takes (app.py).
Their starts are saved too, so the Modal candidate (modal/muq_candidates.py) cuts the same.
Downloads each song to a temp file and deletes it. Resumable: finished ids are skipped.

  docker run --rm -v "$PWD/embedding:/app" -v "$PWD/docs/recs-eval/phase2:/data" \
    moodify-embedding python candidates.py [--limit N] [--workers N]
"""

from __future__ import annotations

import argparse
import json
import os
import tempfile
import time
import urllib.request
from multiprocessing import get_context

import numpy as np

POOL_FILE = "/data/pool.json"
OUT_FILE = "/data/vectors-local.jsonl"
EFFNET_PATH = "models/discogs-effnet-bs64-1.pb"

_models = None


def _load_models():
    """Per worker: TensorFlow graphs don't survive a fork."""
    global _models
    import app
    import essentia.standard as es

    _models = {
        "app": app,
        "es": es,
        "musicnn200": es.TensorflowPredictMusiCNN(
            graphFilename=app.MODEL_PATH, output="model/dense/BiasAdd"
        ),
        "effnet": es.TensorflowPredictEffnetDiscogs(
            graphFilename=EFFNET_PATH, output="PartitionedCall:1"
        ),
    }


def windows_of(audio: np.ndarray) -> list[list[float]]:
    """[start, length] in seconds of what app.load_sampled_audio keeps."""
    app = _models["app"]
    rate = app.SAMPLE_RATE
    duration = len(audio) / float(rate)
    if duration <= app.BUDGET_SEC:
        return [[0.0, duration]]
    skip = app.intro_skip_samples(audio, duration) / float(rate)
    return [[start, app.WINDOW_SEC] for start in app._window_starts(duration, skip)]


def hybrid(frames: np.ndarray) -> list[float]:
    """The pooling of app.embedding_from_audio."""
    vector = np.mean(frames, axis=0) * 0.7 + np.max(frames, axis=0) * 0.3
    norm = np.linalg.norm(vector)
    return (vector / norm if norm > 0 else vector).tolist()


def process(track: dict) -> dict:
    app, es = _models["app"], _models["es"]
    try:
        request = urllib.request.Request(track["url"], headers={"User-Agent": "moodify-eval"})
        with tempfile.NamedTemporaryFile(suffix=".m4a") as file:
            with urllib.request.urlopen(request, timeout=120) as response:
                file.write(response.read())
            file.flush()
            audio = es.MonoLoader(filename=file.name, sampleRate=app.SAMPLE_RATE)()

        windows = windows_of(audio)
        rate = app.SAMPLE_RATE
        clip = np.concatenate(
            [audio[int(s * rate) : int(s * rate) + int(length * rate)] for s, length in windows]
        )
        return {
            "id": track["id"],
            "windows": windows,
            "musicnn50": app.embedding_from_audio(clip),
            "musicnn200": hybrid(_models["musicnn200"](clip)),
            "effnet": np.mean(_models["effnet"](clip), axis=0).tolist(),
        }
    except Exception as error:  # one broken song must not stop the run
        return {"id": track["id"], "error": str(error)[:300]}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()

    with open(POOL_FILE) as file:
        pool = json.load(file)
    done = set()
    if os.path.exists(OUT_FILE):
        with open(OUT_FILE) as file:
            done = {json.loads(line)["id"] for line in file if line.strip()}
    todo = [t for t in pool if t["id"] not in done][: args.limit]
    print(f"{len(todo)} songs to process, {len(done)} already done", flush=True)

    started = time.time()
    failed = []
    with get_context("spawn").Pool(args.workers, initializer=_load_models) as workers:
        with open(OUT_FILE, "a") as out:
            for count, row in enumerate(workers.imap_unordered(process, todo), 1):
                if "error" in row:
                    failed.append(row)
                else:
                    out.write(json.dumps(row) + "\n")
                    out.flush()
                if count % 100 == 0:
                    print(f"{count}/{len(todo)}, {(time.time() - started) / count:.1f} s/song", flush=True)

    print(f"done: {len(todo) - len(failed)} ok, {len(failed)} failed, {time.time() - started:.0f} s")
    for row in failed[:10]:
        print(row["id"], row["error"])


if __name__ == "__main__":
    main()
