import { defineConfig } from "vitest/config";

/**
 * Node-side tests only (main process and preload). Renderer tests need a DOM and run from
 * vitest.renderer.config.ts.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/main/**/*.test.ts", "src/preload/**/*.test.ts"],
  },
});
