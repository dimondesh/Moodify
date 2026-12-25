"""Phase 2 model comparison: MuQ-MuLan vectors of the fixed song pool on a Modal T4.

Cuts the same audio windows as embedding/candidates.py. Also embeds the taxonomy
audioPrompts and the mood axis prompts, for the zero-shot check of part 2B.
Nothing is deployed and nothing is written to the database. Resumable.

  modal run modal/muq_candidates.py [--limit N]

The weights (~3 GB with the text encoder) are cached in the Modal volume "muq-models".
MuQ-MuLan weights are CC-BY-NC 4.0: non-commercial use only.
"""

from __future__ import annotations

import json
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

import modal

app = modal.App("moodify-muq-candidates")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    # muq breaks on transformers 5 (no _attn_implementation in its config).
    .pip_install("muq", "torch", "torchaudio", "numpy", "transformers<5")
    .env({"HF_HOME": "/models"})
)
model_cache = modal.Volume.from_name("muq-models", create_if_missing=True)

SAMPLE_RATE = 24000

# Low and high end of every mood axis (reference.md, section 4).
AXES = {
    "energy": ["quiet, slow, low energy music", "loud, fast, high energy music"],
    "valence": ["sad, dark, gloomy music", "happy, cheerful, bright music"],
    "aggressive": ["gentle, soft, peaceful music", "aggressive, angry, violent music"],
    "danceability": ["music without a steady beat", "danceable music with a strong groove"],
    "acoustic": ["electronic music made with synthesizers and drum machines", "acoustic music played on real instruments"],
    "party": ["introspective music for being alone", "party music for a club"],
    "relaxed": ["tense, nervous music", "relaxed, laid-back music"],
}


@app.cls(image=image, gpu="T4", cpu=4, timeout=900, volumes={"/models": model_cache}, max_containers=1)
# Downloads and decoding run in parallel, so the GPU doesn't wait for them.
@modal.concurrent(max_inputs=8)
class Muq:
    @modal.enter()
    def load(self):
        from muq import MuQMuLan

        self.gpu = threading.Lock()
        self.model = MuQMuLan.from_pretrained("OpenMuQ/MuQ-MuLan-large").to("cuda").eval()
        model_cache.commit()

    @modal.method()
    def audio(self, track: dict) -> dict:
        import numpy as np
        import torch

        try:
            request = urllib.request.Request(track["url"], headers={"User-Agent": "moodify-eval"})
            with tempfile.NamedTemporaryFile(suffix=".m4a") as file:
                with urllib.request.urlopen(request, timeout=120) as response:
                    file.write(response.read())
                file.flush()
                pcm = subprocess.run(
                    ["ffmpeg", "-v", "error", "-i", file.name, "-f", "f32le", "-ac", "1", "-ar", str(SAMPLE_RATE), "-"],
                    check=True,
                    capture_output=True,
                ).stdout
            audio = np.frombuffer(pcm, dtype=np.float32)
            clip = np.concatenate(
                [
                    audio[int(start * SAMPLE_RATE) : int(start * SAMPLE_RATE) + int(length * SAMPLE_RATE)]
                    for start, length in track["windows"]
                ]
            )
            with self.gpu, torch.no_grad():
                vector = self.model(wavs=torch.from_numpy(clip.copy()).unsqueeze(0).to("cuda"))
            return {"id": track["id"], "muq": vector[0].float().cpu().tolist()}
        except Exception as error:  # one broken song must not stop the run
            return {"id": track["id"], "error": str(error)[:300]}

    @modal.method()
    def texts(self, prompts: list[str]) -> list[list[float]]:
        import torch

        with torch.no_grad():
            return self.model(texts=prompts).float().cpu().tolist()


@app.local_entrypoint()
def main(limit: int = 0):
    root = Path(__file__).resolve().parent.parent
    data = root / "docs" / "recs-eval" / "phase2"
    urls = {t["id"]: t["url"] for t in json.loads((data / "pool.json").read_text())}
    windows = {
        row["id"]: row["windows"]
        for row in map(json.loads, (data / "vectors-local.jsonl").read_text().splitlines())
    }
    out_file = data / "vectors-muq.jsonl"
    done = set()
    if out_file.exists():
        done = {json.loads(line)["id"] for line in out_file.read_text().splitlines()}
    todo = [{"id": i, "url": urls[i], "windows": w} for i, w in windows.items() if i not in done]
    if limit:
        todo = todo[:limit]
    print(f"{len(todo)} songs to process, {len(done)} already done")

    muq = Muq()
    started = time.time()
    failed = []
    with out_file.open("a") as out:
        for row in muq.audio.map(todo, order_outputs=False):
            if "error" in row:
                failed.append(row)
                continue
            out.write(json.dumps(row) + "\n")
            out.flush()

    taxonomy = json.loads((root / "backend" / "src" / "lib" / "recommendations" / "taxonomy.json").read_text())
    groups = {
        "nodes": {n["slug"]: n["audioPrompts"] for n in taxonomy["nodes"]},
        "contexts": {c["slug"]: c["audioPrompts"] for c in taxonomy["contexts"]},
        "axes": AXES,
    }
    prompts = [p for group in groups.values() for ps in group.values() for p in ps]
    vectors = dict(zip(prompts, muq.texts.remote(prompts)))
    (data / "text-muq.json").write_text(
        json.dumps({g: {slug: [vectors[p] for p in ps] for slug, ps in entries.items()} for g, entries in groups.items()})
    )

    print(f"done: {len(todo) - len(failed)} ok, {len(failed)} failed, {time.time() - started:.0f} s")
    for row in failed[:10]:
        print(row["id"], row["error"])
