import { expect, test } from "./support/fixtures";
import { passwordLogin, registerTestRoom, TEST_PASS, TEST_USER } from "./support/homeserver";

/**
 * Adding an app from the catalog ends in the room, not back on the catalog.
 * "Add and open" writes the widget state event and then opens that widget —
 * the same ending the deep-link path already had. Regression guard for the
 * version that silently closed the dialog and left the user on the grid.
 *
 * Session comes from a token (test fixture; production is QR-only, ADR 0008).
 * The widget is the local test bundle on a separate origin (localhost:5273).
 */
test("adding an app opens the room's new widget", async ({ page }) => {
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
  // Firefox on a cold profile needs the longer budget the restore spec uses.
  await expect(page.getByTestId("session-user")).toHaveText(s.userId, { timeout: 75_000 });

  await page.getByTestId("tab-apps").click();
  await expect(page.getByTestId("apps-tab")).toBeVisible();

  // "Custom URL" takes an arbitrary widget URL, so the test drives its own
  // widget origin instead of a third-party one.
  await page.getByTestId("apps-search").fill("Custom URL");
  await page.getByTestId("app-card").first().click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder("https://").fill("http://localhost:5273/#widgetId=$matrix_widget_id");
  // Fresh room: the Apps tab does not trigger the room scan, so "New room" is
  // the target that needs no loaded list.
  await dialog.getByRole("button", { name: "New room" }).click();
  await dialog.getByRole("button", { name: "Add and open" }).click();

  // The point of the change: the widget view takes over, for the room just made.
  await expect(page.getByTestId("widget-host")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("widget-frame")).toBeAttached({ timeout: 60_000 });

  // The open widget's deep-link is the address bar, so the room the app just
  // created names itself here — register it so teardown does not leave the test
  // user a new room per run.
  const roomId = new URL(page.url()).searchParams.get("room");
  expect(roomId).toBeTruthy();
  registerTestRoom(roomId!);

  // The widget is live enough to negotiate: strict mode pops the capability
  // consent dialog (G4, ADR 0006). Approve it so it stops covering the bar.
  await page.getByTestId("consent-allow").click({ timeout: 45_000 });

  // Leaving that view lands on Rooms, where the new widget now lives.
  await page.getByTestId("widget-close").click();
  await expect(page.getByTestId("rooms-tab")).toBeVisible();
});
