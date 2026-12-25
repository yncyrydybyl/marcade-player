import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import topLevelAwait from "vite-plugin-top-level-await";
import { defineConfig, type Plugin } from "vite";

// What this bundle was built from (#27): stamped into the app (__BUILD__, shown
// in Help) and published as /version.json, so prod is traceable to a commit.
function git(args: string): string {
  try {
    return execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}
const BUILD = {
  commit: process.env.VITE_COMMIT || git("rev-parse HEAD") || "unknown",
  branch: git("rev-parse --abbrev-ref HEAD") || "unknown",
  dirty: git("status --porcelain --untracked-files=no") !== "",
  builtAt: new Date().toISOString(),
};

const versionJson = (): Plugin => ({
  name: "marcade-version-json",
  apply: "build",
  // The startup fallback in index.html reports the build it belongs to (ADR 0036).
  transformIndexHtml(html) {
    return html.replace(/%MARCADE_COMMIT%/g, BUILD.commit);
  },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(BUILD, null, 2) + "\n" });
  },
});

// @bindings → the generated rust-sdk WASM bindings (built into vendor/src/generated
// by Step 1). Single-threaded wasm build, so no COOP/COEP isolation headers are
// needed — which is what keeps widget iframes working (see hosting discussion).
export default defineConfig({
  plugins: [react(), topLevelAwait(), versionJson()],
  define: { __BUILD__: JSON.stringify(BUILD) },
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
