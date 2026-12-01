import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** Renderer tests: pure state/selectors plus component tests in jsdom against the mock engine. */
const root = resolve(import.meta.dirname, "src/renderer");

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": resolve(root, "src") },
  },
  test: {
    environment: "jsdom",
    include: ["src/renderer/**/*.test.{ts,tsx}"],
    setupFiles: ["src/renderer/src/test/setup.ts"],
    css: false,
    restoreMocks: true,
  },
});
