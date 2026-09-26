import { expect, test } from "@playwright/test";

/**
 * Smoke test (Step 5 harness foundation): the app shell renders in both
 * Chromium and Firefox. Runs without the rust-sdk bindings — it asserts the
 * shell and the bindings-status indicator, which reads "ready" once Step 1's
 * bindings are built and "not built yet" otherwise.
 */
test("app shell renders with bindings status", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Marcade" })).toBeVisible();
  // The status pill in the top bar ("ready" / "checking…" / "not built yet").
  await expect(page.getByTestId("bindings-status")).toBeVisible();
});

test("rust-sdk WASM bindings actually load in the browser", async ({ page }) => {
  await page.goto("/");
  // Waits for uniffiInitAsync() to load + initialize the (unoptimized ~53MB) wasm;
  // proves the trimmed matrix-rust-sdk (Step 1) runs in-browser. Generous timeout
  // because the unoptimized binary takes ~15-20s to compile in the browser.
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
});
