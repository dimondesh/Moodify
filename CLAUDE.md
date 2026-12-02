# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Repo layout, gotchas, verification commands and deploy rules live in AGENTS.md (kept as the single source for all agents):

@AGENTS.md

## Self-check scripts (the closest thing to tests)

There is no test runner, but a few modules have standalone assertion scripts named `*.selfcheck.js` / `*.check.js` (and `frontend/src/stores/ensureSongDataGuard.selfcheck.mjs`). Each guards one past regression; run the one next to the code you touch with plain node, e.g.:

```bash
cd backend && node src/controller/search.selfcheck.js
node frontend/src/stores/ensureSongDataGuard.selfcheck.mjs   # from repo root
```

The run command is in each file's header comment. Some import models/services, so they need backend deps installed. When fixing a regression, adding a sibling selfcheck in this style matches the codebase.

## Architecture

### Backend (`backend/src`)

- `index.js` is the API entry: Express routes under `/api/*`, Socket.IO (`lib/core/socket.js`, chat + friend activity), and OG/sitemap routes at `/`. On boot it connects Mongo + Redis, then starts BullMQ workers **inside the API process**: album ingest (after recovering orphaned ingests), instrumental generation, and, only when `NODE_ENV=development`, the home-feed worker. On SIGTERM/SIGINT it flushes buffered listening activity to Mongo before closing workers.
- `cron/index.js` is a separate process (`moodify-cron` in prod). `cron/schedules.js` regenerates smart playlists (On Repeat, Discover Weekly, Rewind, personal/genre/mood mixes), home feeds, category embeddings + hubs, embedding maps, the trending cache, and temp-dir cleanup.
- Layering: `routes/` is thin wiring, `controller/` holds the HTTP handlers, and business logic lives in `lib/<domain>/*.service.js` (`home`, `playlists`, `recommendations`, `embeddings`, `media`, `integrations`, `activity`, `users`, `core`). `models/hooks/` has Mongoose hooks (for example, entity-embedding maintenance).
- Recommendations: the analyzer/embedding Python services are only called during **catalog ingestion** (admin upload, Spotify-URL→deemix ingest, maintenance scripts). Track embeddings are stored in Mongo; playlists, hubs, home feed and taste profiles are computed from the stored vectors, not by calling the services at request time.
- Media pipeline: ingest → FFmpeg transcode to HLS → upload to Bunny CDN (`lib/media/bunny.service.js`), image variants generated server-side. Instrumentals come from a Demucs app on Modal (`modal/`, called via `lib/integrations/modalDemucs.service.js`).

### Frontend (`frontend/src`)

- Zustand stores in `stores/` hold client state. `usePlayerStore.ts` (~2.3k lines) owns the queue, HLS source swaps, lyrics/data hydration (`ensureSongData`) and persisted playback state, and drives `lib/webAudio.ts` (EQ/reverb/normalization/rate) via `lib/audioBridge.ts`. Regressions here tend to be subtle; check the selfcheck and recent `git log` before changing it.
- Server data: React Query hooks in `hooks/queries/` call `lib/api/*.ts`, which use `lib/axios.ts` (base `VITE_API_URL`, Bearer token from `useAuthStore`). Query keys are centralized in `lib/queryKeys.ts`; invalidation helpers are in `lib/invalidateQueries.ts`.
- Offline: `useOfflineStore` + `lib/offline-db.ts` (IndexedDB) store downloaded albums and playlists. The Workbox service worker (vite-plugin-pwa) caches HLS segments and covers.
- i18n: `lib/i18n.ts` with locales in `lib/locales/` (en, ru, uk). Add new UI strings to all three.
