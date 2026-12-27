# Moodify for macOS and Windows

Electron: a window with the site, the app, Dock and tray menus, and Google sign-in
through the system browser. The audio engine (AutoMix, crossfade, gapless) is in
the page, `frontend/src/audio`; it is used only when `src/preload.cjs` has put
its bridge there (`frontend/src/lib/desktopApp.ts`).

```bash
npm install
npm run dev     # the site from http://localhost:5173 (start it with `npm run dev` in the root)
npm run build   # dist/Moodify-<version>-arm64.dmg and -mac.zip, opens https://open.moodify-music.com
npm run build:win   # dist/Moodify-<version>-x64.exe, on a Mac too
```

- The built app shows the deployed site: a change in `frontend/` reaches it with
  the deploy, a change in `desktop/` needs a new build.
- `MOODIFY_URL` overrides the site's address, in the built app too.
- The build is signed ad hoc. On another Mac Gatekeeper blocks the first start
  (System Settings → Privacy & Security → Open Anyway); without that it needs a
  Developer ID certificate and notarization.
- The Windows installer isn't signed: SmartScreen warns about it (More info →
  Run anyway). It installs for one user, without administrator rights.
- On Windows closing the window leaves the app in the tray (`src/tray.js`); the
  window's buttons are drawn over the page's top bar (`src/window.win.css`).
- Updates (`src/updater.js`): the page shows an "Update" button when `releases.json` has a newer version; the app downloads the .zip, checks its SHA-512, replaces itself and restarts; on Windows it downloads the installer and runs it silently. `MOODIFY_RELEASES_URL` overrides the address, for tests. Releasing: see AGENTS.md.
- The icon is `build/icon.icon` (Icon Composer); building it needs Xcode 26+.
- The Dock icon can be changed in the settings (`src/appIcon.js`, images in `icons/`). macOS keeps it only while the app runs; Finder always shows `build/icon.icon`. On Windows the same setting changes the taskbar and tray icons; the .exe has `icons/default.png`.
