# @moodify/shared

Code used by both `frontend/` (web) and `mobile/` (Expo): API modules, types, React Query keys, locales and pure logic.

- No build step and no workspaces: each app imports the TypeScript source through the `@moodify/shared/*` alias (`frontend`: `tsconfig.json` + `vite.config.ts`; `mobile`: `tsconfig.json` + `metro.config.js`).
- Bare imports (only `axios`) resolve from the consuming app's `node_modules`. Don't add runtime dependencies without adding them to both apps and to their resolver config.
- Each app calls `configureApi()` (`src/api/platform.ts`) and `configureStorage()` (`src/storage.ts`) once at startup.
- Locales live in `src/locales/{en,ru,uk}`; add new UI strings to all three.

```bash
npm install          # only for the standalone checks below
npm run typecheck && npm run lint && npm run check
```
