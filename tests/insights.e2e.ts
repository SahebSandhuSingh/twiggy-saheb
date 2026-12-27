import { expect, test } from "@playwright/test";

test("public evaluation explorer and private log", async ({ page }, info) => {
  await page.goto("/insights");
  await expect(page.locator(".ix-grid button")).toHaveCount(40);
  await page.getByRole("button", { name: /Intent 1,/ }).click();
  await expect(page.locator(".ix-detail")).toContainText("Intent 01");
  await expect(page.locator(".ix-detail")).toContainText("search_restaurants");
  await page.screenshot({ path: info.outputPath("insights.png"), fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("button", { name: "Alternatives" }).click();
  await expect(page.locator(".ix-detail")).toContainText("selected a suggested alternative");
  expect(
    await page.locator(".ix-nav").evaluate((el) => el.clientWidth === innerWidth),
  ).toBeTruthy();
  await page.screenshot({ path: info.outputPath("mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
  await page.getByRole("link", { name: "Security log" }).click();
  await expect(page.locator(".ix-body").getByRole("alert")).toContainText("Sign in");
  const refresh = page.waitForResponse((r) => r.url().endsWith("/api/audit") && r.status() === 401);
  await page.getByRole("button", { name: "Refresh" }).click();
  await refresh;
});
