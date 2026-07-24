import { expect, test } from "@playwright/test";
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

  // The widget iframe reports its status; "sent:<event_id>" means the driver
  // encrypted + delivered the message to the room.
  const frame = page.frameLocator("[data-testid=widget-frame]");
  await expect(frame.getByTestId("widget-status")).toContainText("sent:", { timeout: 45_000 });
});
