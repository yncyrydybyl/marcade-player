import { expect, test } from "./support/fixtures";
import { createEncryptedRoom, installWidget, passwordLogin, TEST_PASS, TEST_USER } from "./support/homeserver";

/**
 * M1 "Stable" verification: a widget runs in an ENCRYPTED room and sends a
 * message event through the driver. Proves the rust-sdk widget driver +
 * Marcade's clean-room pump bridge a widget capability into an encrypted room,
 * in Chromium and Firefox.
 *
 * Session comes from a token (test fixture; production is QR-only, ADR 0008).
 * The widget is served on a separate origin (localhost:5273).
 */
test("widget sends a message through the driver in an encrypted room", async ({ page }) => {
  test.setTimeout(120_000);
  const s = await passwordLogin(TEST_USER, TEST_PASS);
  const roomId = await createEncryptedRoom(s.accessToken, "M1 widget test");
  const widgetUrl = "http://localhost:5273/#widgetId=$matrix_widget_id";
  await installWidget(s.accessToken, roomId, "m1-widget", widgetUrl, "M1 test widget");

  const frag = new URLSearchParams({
    restore: "1",
    token: s.accessToken,
    user: s.userId,
    device: s.deviceId,
    roomId,
    widgetUrl,
  });
  await page.goto(`/#${frag.toString()}`);

  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
  await expect(page.getByTestId("session-user")).toHaveText(s.userId, { timeout: 45_000 });

  // Strict-mode capability consent (G4, ADR 0006): the driver denies capabilities
  // until the user approves. The widget's request pops the consent dialog; approve
  // it so the widget gets its caps and can send.
  await page.getByTestId("consent-allow").click({ timeout: 45_000 });

  // The widget iframe reports its status; "sent:<event_id>" means the driver
  // encrypted + delivered the message to the room.
  const frame = page.frameLocator("[data-testid=widget-frame]");
  await expect(frame.getByTestId("widget-status")).toContainText("sent:", { timeout: 45_000 });
});

/**
 * G1 — the session survives a reload. The first load uses the token fixture,
 * which now also persists the session to localStorage. Reloading the BARE URL
 * (no #restore token) can only bring the session back via the localStorage
 * restore path — so seeing the user signed in, with no login card, proves G1.
 */
test("session survives a reload, restored from persisted storage", async ({ page }) => {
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
  await expect(page.getByTestId("session-user")).toHaveText(s.userId, { timeout: 45_000 });

  // Reload without the token in the URL — only a successful persisted-session
  // restore can re-establish the client.
  await page.goto("/");
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
  await expect(page.getByTestId("session-user")).toHaveText(s.userId, { timeout: 45_000 });
  await expect(page.getByTestId("login-card")).toHaveCount(0);
});
