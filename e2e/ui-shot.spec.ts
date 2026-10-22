import { test, expect } from "./support/fixtures";
import { passwordLogin, TEST_PASS, TEST_USER } from "./support/homeserver";

// Verify tab active-state tracks content (regression check for highlight lag).
// Tabs only exist once signed in (ADR 0012), so enter via the token fixture.
test("tab active state", async ({ page }) => {
  const s = await passwordLogin(TEST_USER, TEST_PASS);
  const frag = new URLSearchParams({ restore: "1", token: s.accessToken, user: s.userId, device: s.deviceId });
  await page.goto(`/#${frag.toString()}`);
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });
  await expect(page.getByTestId("tab-apps")).toBeVisible({ timeout: 45_000 });

  await page.getByTestId("tab-apps").click();
  await expect(page.getByTestId("apps-tab")).toBeVisible();
  await expect(page.getByTestId("tab-apps")).toHaveClass(/is-active/);
  await expect(page.getByTestId("tab-rooms")).not.toHaveClass(/is-active/);

  await page.getByTestId("tab-wishes").click();
  await expect(page.getByTestId("wishes-tab")).toBeVisible();
  await expect(page.getByTestId("tab-wishes")).toHaveClass(/is-active/);
});
