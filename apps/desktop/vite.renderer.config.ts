import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The UI on its own in a browser, against the mock engine (`pnpm dev:ui`). No Electron and no
 * engine: `window.omega` is absent, so the renderer installs the mock bridge. Mirrors the
 * renderer section of electron.vite.config.ts so both builds see the same module graph.
 */
const root = resolve(import.meta.dirname, "src/renderer");

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": resolve(root, "src") },
  },
  // A fixed port that does not collide with electron-vite's dev server.
  server: { host: "127.0.0.1", port: 5273, strictPort: true },
  build: {
    outDir: resolve(import.meta.dirname, "out/renderer-ui"),
    emptyOutDir: true,
    // Vite's modulepreload polyfill is a `fetch()` call. Chromium preloads natively, and the
    // renderer's policy is "no fetch anywhere", so the polyfill is left out.
    modulePreload: { polyfill: false },
  },
});
