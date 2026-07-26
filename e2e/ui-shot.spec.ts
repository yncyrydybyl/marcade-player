import { test, expect } from "@playwright/test";

// Verify tab active-state tracks content (regression check for highlight lag).
test("tab active state", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("bindings-status")).toHaveText("ready", { timeout: 60_000 });

  await page.getByTestId("tab-apps").click();
  await expect(page.getByTestId("apps-tab")).toBeVisible();
  await expect(page.getByTestId("tab-apps")).toHaveClass(/is-active/);
  await expect(page.getByTestId("tab-rooms")).not.toHaveClass(/is-active/);

  await page.getByTestId("tab-wishes").click();
  await expect(page.getByTestId("wishes-tab")).toBeVisible();
  await expect(page.getByTestId("tab-wishes")).toHaveClass(/is-active/);
});
