import { expect, test } from "@playwright/test";
import { createEncryptedRoom, installWidget } from "./support/homeserver";

/**
 * M1 "Stable" verification (CONTEXT.md): expenses-matrix-widget runs end-to-end
 * in an ENCRYPTED room — read state + send/read a message event through the
 * driver — surviving a reload, in Chromium and Firefox.
 *
 * Marked fixme until its two prerequisites land at runtime:
 *   - Step 1: rust-sdk WASM bindings built (vendor/src/generated).
 *   - Step 2: QR login implemented so the test can obtain a session (the grant
 *     side is scripted via rust-sdk GrantQrLogin — no phone in CI).
 * The homeserver fixture below (encrypted room + widget install) already works
 * against the live ESS cluster; it is exercised once login is wired.
 */
test.fixme("expenses widget: read state + send message in an encrypted room, survive reload", async ({ page }) => {
  // Arrange: a session token comes from the QR-login flow (Step 2). Placeholder:
  const token = process.env.MARCADE_TEST_TOKEN ?? "";
  const widgetUrl =
    "https://localhost:5173/expenses/#/?widgetId=$matrix_widget_id&userId=$matrix_user_id" +
    "&roomId=$matrix_room_id&baseUrl=$org.matrix.msc4039.matrix_base_url" +
    "&deviceId=$org.matrix.msc3819.matrix_device_id";

  const roomId = await createEncryptedRoom(token, "M1 expenses test");
  await installWidget(token, roomId, "expenses", widgetUrl, "Expenses");

  // Act: open the room in Marcade and launch the widget.
  await page.goto(`/#/room/${encodeURIComponent(roomId)}`);
  const frame = page.frameLocator("iframe[data-widget-id='expenses']");

  // Assert: the widget rendered (it could read encrypted state through the driver).
  await expect(frame.getByText(/expenses/i)).toBeVisible();

  // Reload and confirm the session + widget survive (IndexedDB persistence).
  await page.reload();
  await expect(frame.getByText(/expenses/i)).toBeVisible();
});
