# Moodify for macOS

Electron: a window with the site, the app and Dock menus, and Google sign-in
through the system browser. The audio engine (AutoMix, crossfade, gapless) is in
the page, `frontend/src/audio`; it is used only when `src/preload.cjs` has put
its bridge there (`frontend/src/lib/desktopApp.ts`).

```bash
npm install
npm run dev     # the site from http://localhost:5173 (start it with `npm run dev` in the root)
npm run build   # dist/Moodify-<version>-arm64.dmg and -mac.zip, opens https://open.moodify-music.com
```

- The built app shows the deployed site: a change in `frontend/` reaches it with
  the deploy, a change in `desktop/` needs a new build.
- `MOODIFY_URL` overrides the site's address, in the built app too.
- The build is signed ad hoc. On another Mac Gatekeeper blocks the first start
  (System Settings → Privacy & Security → Open Anyway); without that it needs a
  Developer ID certificate and notarization.
- Updates (`src/updater.js`): the page shows an "Update" button when `releases.json` has a newer version; the app downloads the .zip, checks its SHA-512, replaces itself and restarts. `MOODIFY_RELEASES_URL` overrides the address, for tests. Releasing: see AGENTS.md.
- The icon is `build/icon.icon` (Icon Composer); building it needs Xcode 26+.
- The Dock icon can be changed in the settings (`src/dockIcon.js`, images in `icons/`). macOS keeps it only while the app runs; Finder always shows `build/icon.icon`.
