"""Audio features v2: the MuQ-MuLan vector of a track on a Modal T4.

POST JSON: { "secret": "...", "audio_url": "https://..." }
Returns    { "emb": [512 floats, unit length], "windows": [[start_sec, length_sec]] }

Only the vector is computed here. The backend turns it into nodes, mood axes and
flags with backend/src/lib/recommendations/heads.v2.json, so the heads can be
retrained without another GPU run. Same secret as moodify-demucs.

Check (20 pool songs against the phase 2 vectors, time and GPU memory; needs docs/):
  modal run modal/muq_app.py
Deploy:
  modal deploy modal/muq_app.py

MuQ-MuLan weights are CC-BY-NC 4.0: non-commercial use only.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

import modal

app = modal.App("moodify-muq")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    # muq breaks on transformers 5 (no _attn_implementation in its config).
    .pip_install("muq", "torch", "torchaudio", "numpy", "transformers<5", "fastapi[standard]")
    .env({"HF_HOME": "/models"})
)
model_cache = modal.Volume.from_name("muq-models", create_if_missing=True)

SAMPLE_RATE = 24000
# The windows of embedding/app.py (load_sampled_audio): the heads were trained on them.
WINDOW_SEC = 15.0
NUM_WINDOWS = 3
MAX_INTRO_SKIP_SEC = 15.0
BUDGET_SEC = WINDOW_SEC * NUM_WINDOWS
MIN_WINDOW_GAP_SEC = WINDOW_SEC * 0.5


def _intro_skip_sec(audio, duration: float) -> float:
    """Length of the leading low-energy region, capped at MAX_INTRO_SKIP_SEC."""
    import numpy as np

    probe_end = min(MAX_INTRO_SKIP_SEC, max(0.0, duration - WINDOW_SEC))
    if probe_end < 0.5:
        return 0.0
    probe = audio[: int(probe_end * SAMPLE_RATE)]
    frame = int(0.1 * SAMPLE_RATE)
    n = len(probe) // frame
    if n == 0:
        return 0.0
    rms = np.sqrt(np.mean(probe[: n * frame].astype(np.float64).reshape(n, frame) ** 2, axis=1))
    peak = float(rms.max())
    if peak <= 0:
        return 0.0
    loud = np.nonzero(rms >= peak * 0.1)[0]
    return float(loud[0]) * 0.1 if len(loud) else 0.0


def sample_windows(audio) -> list[tuple[float, float]]:
    """(start, length) in seconds: the whole track up to 45 s, else early / middle / late."""
    duration = len(audio) / SAMPLE_RATE
    if duration <= BUDGET_SEC:
        return [(0.0, duration)]
    max_start = duration - WINDOW_SEC
    early = min(_intro_skip_sec(audio, duration), max_start)
    kept: list[float] = []
    for start in sorted({early, max_start / 2.0, max_start}):
        if not kept or start - kept[-1] >= MIN_WINDOW_GAP_SEC:
            kept.append(start)
    return [(start, WINDOW_SEC) for start in kept[:NUM_WINDOWS]]


@app.cls(
    image=image,
    gpu="T4",
    cpu=4,
    timeout=900,
    volumes={"/models": model_cache},
    secrets=[modal.Secret.from_name("moodify-demucs")],
    max_containers=1,
)
# Downloads and decoding run in parallel, so the GPU doesn't wait for them.
@modal.concurrent(max_inputs=8)
class Muq:
    @modal.enter()
    def load(self):
        from muq import MuQMuLan

        self.gpu = threading.Lock()
        self.model = MuQMuLan.from_pretrained("OpenMuQ/MuQ-MuLan-large").to("cuda").eval()
        model_cache.commit()

    def _vector(self, url: str, windows: list | None = None) -> dict:
        import numpy as np
        import torch

        request = urllib.request.Request(url, headers={"User-Agent": "moodify-recs"})
        with tempfile.NamedTemporaryFile(suffix=".audio") as file:
            with urllib.request.urlopen(request, timeout=120) as response:
                file.write(response.read())
            file.flush()
            pcm = subprocess.run(
                ["ffmpeg", "-v", "error", "-i", file.name, "-vn", "-f", "f32le", "-ac", "1", "-ar", str(SAMPLE_RATE), "-"],
                check=True,
                capture_output=True,
            ).stdout
        audio = np.frombuffer(pcm, dtype=np.float32)
        if not len(audio):
            raise ValueError("no audio decoded")
        windows = windows or sample_windows(audio)
        clip = np.concatenate(
            [audio[int(s * SAMPLE_RATE) : int(s * SAMPLE_RATE) + int(n * SAMPLE_RATE)] for s, n in windows]
        )
        with self.gpu, torch.no_grad():
            vector = self.model(wavs=torch.from_numpy(clip.copy()).unsqueeze(0).to("cuda"))[0].float()
        vector = torch.nn.functional.normalize(vector, dim=0)
        return {"emb": vector.cpu().tolist(), "windows": [[round(s, 2), round(n, 2)] for s, n in windows]}

    @modal.method()
    def embed(self, url: str, windows: list | None = None) -> dict:
        import torch

        torch.cuda.reset_peak_memory_stats()
        out = self._vector(url, windows)
        return {**out, "gpuPeakMb": round(torch.cuda.max_memory_allocated() / 1e6)}

    @modal.fastapi_endpoint(method="POST")
    def extract(self, item: dict):
        from fastapi import HTTPException

        expected = os.environ.get("MODAL_DEMUCS_SECRET", "")
        if not expected or (item or {}).get("secret") != expected:
            raise HTTPException(status_code=401, detail="Unauthorized")
        url = (item or {}).get("audio_url")
        if not isinstance(url, str) or not url.startswith("https://"):
            raise HTTPException(status_code=400, detail="audio_url (https) required")
        try:
            return self._vector(url)
        except Exception as error:
            raise HTTPException(status_code=500, detail=str(error)[:300]) from error


@app.local_entrypoint()
def main(count: int = 20):
    """With the windows of phase 2 the vectors must be the ones the model was chosen on.
    With its own windows they differ a little: ffmpeg and essentia (phase 2) decode AAC
    slightly differently, so the intro skip and the duration don't match exactly. The heads
    are trained on the vectors of this app, so that only has to stay small."""
    data = Path(__file__).resolve().parent.parent / "docs" / "recs-eval" / "phase2"
    pool = json.loads((data / "pool.json").read_text())
    reference = {
        row["id"]: row["muq"] for row in map(json.loads, (data / "vectors-muq.jsonl").read_text().splitlines())
    }
    songs = [s for s in pool if s["id"] in reference][:: max(1, len(pool) // count)][:count]

    old = {
        row["id"]: row["windows"]
        for row in map(json.loads, (data / "vectors-local.jsonl").read_text().splitlines())
    }
    model = Muq()
    urls = [s["url"] for s in songs]

    def cosines_of(rows):
        out = []
        for song, row in zip(songs, rows):
            ref = reference[song["id"]]
            norm = sum(v * v for v in ref) ** 0.5
            out.append(sum(a * b for a, b in zip(row["emb"], ref)) / norm)
        return out

    started = time.time()
    rows = list(model.embed.map(urls))
    seconds = time.time() - started
    own = cosines_of(rows)
    same = cosines_of(model.embed.map(urls, [old[s["id"]] for s in songs]))

    print(f"{len(songs)} songs in {seconds:.0f} s (cold start included)")
    print(f"cosine to phase 2, its windows: min {min(same):.4f}, mean {sum(same) / len(same):.4f}")
    print(f"cosine to phase 2, own windows: min {min(own):.4f}, mean {sum(own) / len(own):.4f}")
    print(f"peak GPU memory: {max(r['gpuPeakMb'] for r in rows)} MB")
    if min(same) < 0.999 or min(own) < 0.98:
        raise SystemExit("FAIL: vectors differ from phase 2")
    print("OK")
