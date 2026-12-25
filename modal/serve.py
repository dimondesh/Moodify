"""Serves a service's `app`, answering only requests with the MODAL_DEMUCS_SECRET
header (backend/src/lib/integrations/modalAuth.js), so only the backend can call it.

Runs inside the service image with its own Python (3.8 / 3.9), see services_app.py.
"""

import hmac
import os

from fastapi.responses import JSONResponse

from app import app

secret = os.environ["MODAL_DEMUCS_SECRET"].encode()
if not secret:
    raise RuntimeError("MODAL_DEMUCS_SECRET is empty")


@app.middleware("http")
async def require_secret(request, call_next):
    provided = request.headers.get("x-modal-secret", "").encode("latin-1")
    if not hmac.compare_digest(provided, secret):
        return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    return await call_next(request)
