import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

/**
 * Packages that ship a native addon or an executable. They cannot be bundled: they are
 * loaded from node_modules at runtime and unpacked from the asar (see electron-builder.yml).
 * Everything else the main process imports — including the workspace packages, which are
 * TypeScript source — is bundled into out/main.
 */
const RUNTIME_PACKAGES = ["node-pty", "@anthropic-ai/claude-agent-sdk"];
const runtimeExternals = RUNTIME_PACKAGES.flatMap((name) => [name, new RegExp(`^${name}/`)]);

export default defineConfig({
  main: {
    build: {
      // Off: it would externalize every dependency in package.json, most of which belong
      // to the renderer and must not be required at runtime.
      externalizeDeps: false,
      rolldownOptions: { external: runtimeExternals },
    },
  },
  preload: {
    build: {
      // A sandboxed preload script has no module loader: it must be one CommonJS file with
      // everything but `electron` bundled in.
      externalizeDeps: false,
      rolldownOptions: { output: { format: "cjs" } },
    },
  },
  renderer: {
    root: "src/renderer",
    build: {
      // Vite's polyfill for `<link rel="modulepreload">` works by calling `fetch`. Electron's
      // Chromium supports module preload natively, and the app ships no `fetch` call.
      modulePreload: { polyfill: false },
    },
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": resolve(import.meta.dirname, "src/renderer/src") },
    },
  },
});
