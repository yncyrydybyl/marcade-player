import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import topLevelAwait from "vite-plugin-top-level-await";
import { defineConfig } from "vite";

// @bindings → the generated rust-sdk WASM bindings (built into vendor/src/generated
// by Step 1). Single-threaded wasm build, so no COOP/COEP isolation headers are
// needed — which is what keeps widget iframes working (see hosting discussion).
export default defineConfig({
  plugins: [react(), topLevelAwait()],
  resolve: {
    alias: {
      // The initialized entry (loads wasm + initializes each crate).
      "@bindings": fileURLToPath(new URL("./vendor/src/index.web.ts", import.meta.url)),
    },
  },
  test: {
    // Pure-logic unit tests run in node; DOM-driven pump tests use jsdom when added.
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
