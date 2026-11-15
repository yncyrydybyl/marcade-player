import { expect, test } from "./support/fixtures";
import { createEncryptedRoom, installWidget, passwordLogin, TEST_PASS, TEST_USER } from "./support/homeserver";

/**
 * MSC2974 — a RUNNING widget asking for capabilities it did not negotiate at
 * handshake time. NeoBoard does this when a feature needing new event types is
 * switched on; before the pump handled it, the request fell through to the
 * vendored 0.18 machine, which has no arm for the action, so the widget waited
 * forever and the feature silently never started.
 *
 * The flow under test, end to end against the real driver in an encrypted room:
 *   1. the widget asks mid-session       -> a consent dialog appears
 *   2. the user allows                    -> the widget reloads once, and the
 *                                            grant is folded into the handshake
 *   3. the widget asks again              -> no dialog, and the send SUCCEEDS,
 *                                            which only the machine can allow
 * Step 3 is the real proof: the event reaches the room, so the rust machine —
 * not just the widget's own belief — was actually widened.
 */
test("a running widget can obtain a capability it did not negotiate", async ({ page }) => {
  test.setTimeout(180_000);
  const s = await passwordLogin(TEST_USER, TEST_PASS);
  const roomId = await createEncryptedRoom(s.accessToken, "MSC2974 renegotiation");
  const widgetUrl = "http://localhost:5273/#widgetId=$matrix_widget_id";
  await installWidget(s.accessToken, roomId, "reneg-widget", widgetUrl, "Renegotiation test widget");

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

  // Initial handshake consent — the widget's declared capabilities only.
  await page.getByTestId("consent-allow").click({ timeout: 60_000 });
  const frame = page.frameLocator("[data-testid=widget-frame]");
  await expect(frame.getByTestId("widget-status")).toContainText("sent:", { timeout: 60_000 });

  // 1. Ask for an event type that was never part of the handshake.
  await frame.getByTestId("widget-request-extra").click();

  // 2. The host asks the user, and says this one costs a reload.
  const dialog = page.getByTestId("consent-dialog");
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("consent-note")).toContainText("already running");
  await page.getByTestId("consent-allow").click();

  // The widget is reloaded once so the machine can be told; it comes back and
  // replays its original send.
  await expect(frame.getByTestId("widget-status")).toContainText("sent:", { timeout: 60_000 });
  await expect(frame.getByTestId("widget-extra-status")).toHaveText("idle");

  // 3. Second attempt: no dialog this time, and the send goes through — the
  // capability is now one the rust machine itself grants.
  await frame.getByTestId("widget-request-extra").click();
  await expect(frame.getByTestId("widget-extra-status")).toContainText("sent:", { timeout: 60_000 });
  await expect(page.getByTestId("consent-dialog")).toHaveCount(0);
});
