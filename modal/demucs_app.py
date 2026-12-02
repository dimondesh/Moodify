"""Demucs instrumental separation on Modal (T4).

POST JSON: { "secret": "...", "audio_url": "https://..." }
(audio_url = deemix MP3 on Bunny, or any ffmpeg-readable URL)

Returns the instrumental as 24-bit FLAC. The chain stays float until the
final peak limiter so nothing clips, and there is no lossy step here: the
backend does the single AAC encode for HLS.

Deploy:
  modal deploy modal/demucs_app.py
"""

from __future__ import annotations

import os
import subprocess
import tempfile
from pathlib import Path

import modal

app = modal.App("moodify-demucs")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "numpy",
        "torch",
        "torchaudio",
        "demucs",
        "fastapi[standard]",
        "httpx",
    )
)

model_cache = modal.Volume.from_name("demucs-models", create_if_missing=True)
CACHE_DIR = "/models"


def _run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True)


@app.function(
    image=image,
    gpu="T4",
    timeout=600,
    memory=8192,
    volumes={CACHE_DIR: model_cache},
    secrets=[modal.Secret.from_name("moodify-demucs")],
)
@modal.fastapi_endpoint(method="POST")
def separate(item: dict):
    from fastapi import HTTPException
    from fastapi.responses import Response

    expected = os.environ.get("MODAL_DEMUCS_SECRET", "")
    provided = (item or {}).get("secret") or ""
    if not expected or provided != expected:
        raise HTTPException(status_code=401, detail="Unauthorized")

    audio_url = (item or {}).get("audio_url") or (item or {}).get("hls_url")
    if not audio_url or not isinstance(audio_url, str):
        raise HTTPException(status_code=400, detail="audio_url required")

    os.environ.setdefault("TORCH_HOME", CACHE_DIR)
    os.environ.setdefault("XDG_CACHE_HOME", CACHE_DIR)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        in_wav = tmp_path / "input.wav"
        out_dir = tmp_path / "out"

        try:
            _run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    audio_url,
                    "-vn",
                    "-ac",
                    "2",
                    "-ar",
                    "44100",
                    # float: decoded MP3 of loud masters overshoots 0 dBFS;
                    # s16 would hard-clip it before demucs sees it.
                    "-c:a",
                    "pcm_f32le",
                    str(in_wav),
                ]
            )
        except subprocess.CalledProcessError as err:
            raise HTTPException(
                status_code=502, detail=f"ffmpeg failed: {err}"
            ) from err

        try:
            _run(
                [
                    "python",
                    "-m",
                    "demucs",
                    "--two-stems=vocals",
                    "-n",
                    "htdemucs",
                    "--float32",
                    "--clip-mode",
                    "none",
                    "-o",
                    str(out_dir),
                    str(in_wav),
                ]
            )
        except subprocess.CalledProcessError as err:
            raise HTTPException(
                status_code=500, detail=f"demucs failed: {err}"
            ) from err

        instrumental = out_dir / "htdemucs" / "input" / "no_vocals.wav"
        if not instrumental.is_file():
            matches = list(out_dir.rglob("no_vocals.wav"))
            if not matches:
                raise HTTPException(
                    status_code=500, detail="no_vocals.wav not found"
                )
            instrumental = matches[0]

        out_flac = tmp_path / "instrumental.flac"
        try:
            _run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(instrumental),
                    "-vn",
                    # Peak limit to -1 dBFS (0.891) for AAC headroom;
                    # level=disabled keeps it from adding makeup gain.
                    # Run at 4x rate so inter-sample (true) peaks are caught
                    # too: ~1 dB lower true peak after AAC, ~1 s per track.
                    "-af",
                    "aresample=176400,"
                    "alimiter=limit=0.891:attack=5:release=50:level=disabled,"
                    "aresample=44100",
                    "-c:a",
                    "flac",
                    "-sample_fmt",
                    "s32",
                    "-bits_per_raw_sample",
                    "24",
                    "-ar",
                    "44100",
                    "-ac",
                    "2",
                    str(out_flac),
                ]
            )
        except subprocess.CalledProcessError as err:
            raise HTTPException(
                status_code=500, detail=f"flac encode failed: {err}"
            ) from err

        data = out_flac.read_bytes()

    model_cache.commit()
    return Response(content=data, media_type="audio/flac")
