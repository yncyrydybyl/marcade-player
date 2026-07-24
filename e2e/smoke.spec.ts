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
  await expect(page.getByText(/rust-sdk WASM bindings:/)).toBeVisible();
});
