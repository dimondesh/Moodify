# Moodify Demucs (Modal)

POST JSON `{ "secret", "audio_url" }` — `audio_url` is a public HTTPS file (deemix MP3 staged on Bunny, or the song .m4a). Returns the instrumental as 24-bit FLAC (float through demucs, peak-limited to −1 dBFS); the backend encodes it once to AAC 192k .m4a. Redeploy after changing this file.

## Setup

1. `pipx install modal` / `modal setup`
2. Secret `moodify-demucs` with `MODAL_DEMUCS_SECRET`
3. `modal deploy modal/demucs_app.py`
4. Backend `.env`: `MODAL_DEMUCS_URL`, `MODAL_DEMUCS_SECRET`, plus `DEEZER_ARL` / deemix for the API worker
