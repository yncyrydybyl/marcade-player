import { defineConfig, devices } from "@playwright/test";

/**
 * E2E harness for Marcade (Step 5). Runs the app against the local ESS cluster
 * (Synapse + MAS on https://*.ess.test, MSC4108 QR login confirmed).
 *
 * The dev server is started automatically. `ignoreHTTPSErrors` handles the
 * cluster's self-signed CA. Cross-browser: Chromium + Firefox (the M1 "Stable"
 * bar per CONTEXT.md).
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // One worker: the login-based tests authenticate as the same test user, and
  // MAS rejects concurrent compat logins for one user across parallel workers.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    ignoreHTTPSErrors: true,
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
  webServer: [
    {
      command: "npm run dev",
      url: "http://localhost:5173",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      // The app defaults to the production homeserver (matrix.datanauten.de); the
      // e2e fixture provisions its session on the local dev cluster, so point the
      // dev bundle back at it (config.ts reads VITE_HOMESERVER). Must match
      // e2e/support/homeserver.ts HS_BASE.
      env: { VITE_HOMESERVER: "https://synapse.ess.test" },
    },
    {
      // The test widget, served on a distinct origin (exercises origin handling).
      command: "npx http-server widget-test -p 5273 -c-1 --cors",
      url: "http://localhost:5273",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
