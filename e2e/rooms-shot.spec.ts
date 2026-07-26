import { test, expect } from "@playwright/test";

// Restores a session (RESTORE_FRAG env = hash fragment) and screenshots the
// Rooms tab. Tolerant: always screenshots so we can see the actual state.
test("rooms list", async ({ page }) => {
  const frag = process.env.RESTORE_FRAG;
  test.skip(!frag, "RESTORE_FRAG not set");
  const logs: string[] = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
  await page.setViewportSize({ width: 1000, height: 860 });
  await page.goto("/#" + frag);
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
  // Give restore + sync + room load time.
  await page.waitForTimeout(20_000);
  const rooms = await page.locator(".mc-room").count();
  const sessionUser = (await page.getByTestId("session-user").count())
    ? await page.getByTestId("session-user").textContent()
    : "(none)";
  const err = (await page.getByTestId("bindings-error").count())
    ? await page.getByTestId("bindings-error").textContent()
    : "(none)";
  await page.screenshot({ path: "e2e/.shots/rooms-list.png" });
  console.log("ROOMS_COUNT=", rooms, "SESSION_USER=", sessionUser);
  console.log("APP_ERROR=", err);
  console.log("CONSOLE:\n" + logs.slice(-15).join("\n"));
});
