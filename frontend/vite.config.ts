// frontend/vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

/** Keep in sync with src/lib/site-meta.ts */
const SITE_SLOGAN = "Your music — your vibe";

export default defineConfig({
  base: "/",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null,
      devOptions: {
        enabled: false,
      },
      // Hand-written SW (sw/sw.ts): separate never-expiring cache for
      // downloads, no opaque responses, ignoreVary lookups, Range support.
      strategies: "injectManifest",
      srcDir: "sw",
      filename: "sw.ts",
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,wav,mp3,woff2}"],
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
        rollupFormat: "iife",
      },
      includeAssets: [
        "silent.mp3",
        "Moodify.svg",
        "Moodify.png",
        "default-song-cover.png",
        "robots.txt",
        "ir/small-room.wav",
        "ir/medium-room.wav",
        "ir/large-hall.wav",
      ],
      manifest: {
        start_url: "/",
        scope: "/",
        name: "Moodify Music",
        short_name: "Moodify Music",
        description: SITE_SLOGAN,
        theme_color: "#8b5cf6",
        background_color: "#18181b",
        icons: [
          {
            src: "Moodify.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any maskable",
          },
          {
            src: "Moodify.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
          {
            src: "Moodify.svg",
            sizes: "192x192",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
          {
            src: "Moodify.svg",
            sizes: "512x512",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@moodify/shared": path.resolve(__dirname, "../packages/shared/src"),
    },
    // packages/shared has no node_modules of its own in the build: its bare
    // imports (axios) resolve from frontend/node_modules, one copy in the bundle.
    dedupe: ["axios"],
  },
});
