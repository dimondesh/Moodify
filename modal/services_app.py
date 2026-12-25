"""The analyzer and embedding services on Modal CPU containers, scaled to zero.

Built from the same Dockerfiles as local Docker. Those images run Python 3.8 and
3.9, older than Modal supports, so Modal gets its own 3.12 (add_python) and the
service is started as a subprocess of the image's Python.

Same secret as moodify-demucs; the backend sends it in a header.

Deploy (from the repo root):
  modal deploy modal/services_app.py
"""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

import modal

# In the container this file sits elsewhere; the images are already built there.
ROOT = Path(__file__).resolve().parent.parent if modal.is_local() else Path("/")
PORT = 8000

app = modal.App("moodify-services")
secrets = [modal.Secret.from_name("moodify-demucs", required_keys=["MODAL_DEMUCS_SECRET"])]


def modal_dockerfile(context: Path) -> Path:
    """The service Dockerfile, ready for add_python: python:3.9-slim already has
    /usr/local/bin/python, and Modal fails to link its own over it."""
    if not modal.is_local():
        return context / "Dockerfile"
    path = Path(tempfile.gettempdir()) / f"moodify-{context.name}.Dockerfile"
    path.write_text((context / "Dockerfile").read_text() + "\nRUN rm -f /usr/local/bin/python\n")
    return path


def service_image(name: str) -> modal.Image:
    context = ROOT / name
    return modal.Image.from_dockerfile(
        modal_dockerfile(context), context_dir=context, add_python="3.12"
    ).add_local_file(ROOT / "modal" / "serve.py", "/app/serve.py")


def serve(python: str) -> None:
    subprocess.Popen(
        [python, "-m", "uvicorn", "serve:app", "--host", "0.0.0.0", "--port", str(PORT)],
        cwd="/app",
    )


# ~3.4 GB with 4 busy workers locally; 2 workers fit in 4 GB.
@app.function(
    image=service_image("analyzer"),
    secrets=secrets,
    cpu=2,
    memory=4096,
    timeout=600,
    max_containers=2,
    env={"ANALYZER_WORKERS": "2"},
)
@modal.concurrent(max_inputs=2)
@modal.web_server(PORT, startup_timeout=120)
def analyzer():
    serve("/usr/bin/python3")


@app.function(
    image=service_image("embedding"),
    secrets=secrets,
    cpu=1,
    memory=2048,
    timeout=600,
    max_containers=1,
)
@modal.concurrent(max_inputs=4)
@modal.web_server(PORT, startup_timeout=120)
def embedding():
    serve("/usr/local/bin/python3.9")
