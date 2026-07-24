import { defineConfig, devices } from "@playwright/test";

/**
 * E2E harness for Marcade (Step 5). Runs the app against the local ESS cluster
 * (Synapse + MAS on https://*.ess.localhost, MSC4108 QR login confirmed).
 *
 * The dev server is started automatically. `ignoreHTTPSErrors` handles the
 * cluster's self-signed CA. Cross-browser: Chromium + Firefox (the M1 "Stable"
 * bar per CONTEXT.md).
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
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
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
