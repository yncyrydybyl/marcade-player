import { expect, test } from "./support/fixtures";
import { passwordLogin, TEST_PASS, TEST_USER } from "./support/homeserver";

/**
 * Step 5 foundation: a real matrix-rust-sdk session comes up in-browser from an
 * access token (test fixture; production is QR-only per ADR 0008). Proves crypto
 * + store init + sync work against the live homeserver — the prerequisite for
 * rendering a widget in an encrypted room.
 */
test("restore a rust-sdk session in-browser from a token", async ({ page }) => {
  test.setTimeout(120_000);
  const s = await passwordLogin(TEST_USER, TEST_PASS);
  const frag = new URLSearchParams({
    restore: "1",
    token: s.accessToken,
    user: s.userId,
    device: s.deviceId,
  });
  await page.goto(`/#${frag.toString()}`);
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
  await expect(page.getByTestId("session-user")).toHaveText(s.userId, { timeout: 75_000 });
});
