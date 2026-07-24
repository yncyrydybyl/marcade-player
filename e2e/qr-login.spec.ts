import { expect, test } from "@playwright/test";

/**
 * Step 2 verification: QR login initiates against the live MAS (MSC4108) and
 * reaches the "QR ready" phase — i.e. the Player built a client, registered as
 * an OIDC client, opened the rendezvous, and produced a QR for an existing
 * device to scan. Completing the grant needs a second (granting) device, which
 * the M1 spec drives; this asserts the Player side works end-to-end up to QrReady.
 */
test("QR login reaches QrReady against the live homeserver", async ({ page }) => {
  test.setTimeout(120_000); // wasm load + OIDC registration + rendezvous
  await page.goto("/");
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
  await page.getByTestId("qr-login").click();
  // Either the QR becomes ready, or a phase past "starting" is reached.
  await expect(page.getByTestId("qr-ready")).toBeVisible({ timeout: 30_000 });
});
