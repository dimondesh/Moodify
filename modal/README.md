# Moodify Demucs (Modal)

POST JSON `{ "secret", "audio_url" }` — `audio_url` is a public HTTPS file (deemix MP3 staged on Bunny, or the song .m4a). Returns the instrumental as 24-bit FLAC (float through demucs, peak-limited to −1 dBFS); the backend encodes it once to AAC 192k .m4a. Redeploy after changing this file.

## Setup

1. `pipx install modal` / `modal setup`
2. Secret `moodify-demucs` with `MODAL_DEMUCS_SECRET`
3. `modal deploy modal/demucs_app.py`
4. Backend `.env`: `MODAL_DEMUCS_URL`, `MODAL_DEMUCS_SECRET`, plus `DEEZER_ARL` / deemix for the API worker

# Moodify MuQ (audio features v2)

`modal/muq_app.py`: POST JSON `{ "secret", "audio_url" }` → `{ "emb", "windows" }` (MuQ-MuLan vector of the song). Same secret as Demucs.

1. `modal run modal/muq_app.py` — 20-song check against the phase 2 vectors (needs `docs/`)
2. `modal deploy modal/muq_app.py`
3. Backend `.env`: `MODAL_MUQ_URL` (the URL printed by the deploy); `RECS_V2=1` computes the features on ingest

# Moodify analyzer + embedding

`modal/services_app.py`: the `analyzer/` and `embedding/` services on CPU containers that scale to zero, built from their Dockerfiles. Redeploy after changing either service.

1. `modal deploy modal/services_app.py` (same secret as Demucs)
2. Backend `.env`: `ANALYSIS_SERVICE_URL`, `EMBEDDING_SERVICE_URL` (the URLs printed by the deploy), `MODAL_DEMUCS_SECRET`

Without the two URLs the backend keeps calling the local Docker services.
