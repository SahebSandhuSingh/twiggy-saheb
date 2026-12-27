import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { testUrl } from "./env";

test("register, set preferences, edit, log out and sign back in", async ({ page }, info) => {
  const email = `${randomUUID()}@example.com`,
    password = randomUUID();
  const pool = new Pool({ connectionString: testUrl });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome back");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ animations: "disabled", path: info.outputPath("desktop.png") });
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.getByLabel("Full name").fill("Test Account");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Your food profile");
    await page.getByLabel("City").selectOption("Pune");
    await page.getByLabel("Delivery address").fill("Demo flat 10");
    await page.getByLabel("Jain").check();
    await page.getByLabel("Tree nuts").check();
    await page.getByLabel("Peanut").check();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("heading", { name: /What are you/ })).toBeVisible();
    const first = page.getByRole("button", { name: /View menu/ }).first();
    await expect(first).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.screenshot({ animations: "disabled", path: info.outputPath("discovery.png") });
    for (const width of [320, 390, 680, 768, 960, 1100]) {
      await page.setViewportSize({ width, height: 850 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (width === 768 || width === 320)
        await page.screenshot({
          animations: "disabled",
          path: info.outputPath(`discovery-${width}.png`),
        });
    }
    await page.evaluate(() => window.scrollTo(0, 450));
    await expect(page.getByRole("button", { name: "Open cart" })).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await first.click();
    await expect(page.getByRole("dialog")).toContainText("Jain friendly");
    await expect(page.getByRole("dialog")).not.toContainText("Listed allergens — Peanut");
    expect(
      await page.evaluate(
        () => document.getAnimations().filter((a) => a.playState === "running").length,
      ),
    ).toBe(0);
    await page.screenshot({ animations: "disabled", path: info.outputPath("menu.png") });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByLabel("Total budget").fill("1");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByText("No matches in Pune")).toBeVisible();
    await page.getByRole("button", { name: "Reset search and filters" }).click();
    await expect(first).toBeVisible();
    await page.getByRole("searchbox").fill("impossible dish");
    await expect(page.getByText("No matches in Pune")).toBeVisible();
    await page.getByRole("button", { name: "Clear all" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(first).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.screenshot({ animations: "disabled", path: info.outputPath("discover-mobile.png") });
    await page.getByRole("link", { name: "Preferences" }).click();
    await expect(page.getByLabel("Jain")).toBeChecked();
    await expect(page.getByLabel("Peanut")).toBeChecked();
    await page.getByLabel("Budget per order").fill("340");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByText(/340 budget/)).toBeVisible();
    await page.screenshot({
      animations: "disabled",
      path: info.outputPath("profile.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome back");
    expect((await page.request.get("/api/profile")).status()).toBe(401);
    await page.screenshot({
      animations: "disabled",
      path: info.outputPath("mobile.png"),
      fullPage: true,
    });
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(first).toBeVisible();
    await page.getByRole("link", { name: "Preferences" }).click();
    await expect(page.getByLabel("Budget per order")).toHaveValue("340");
    await expect(page.getByLabel("Tree nuts")).toBeChecked();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await pool.query("DELETE FROM users WHERE email=$1", [email]);
    await pool.end();
  }
});

test("the evaluation contract works over HTTP", async ({ request }) => {
  const data = { diet: "eggetarian", allergens: ["soy"], city: "Delhi", budget: 300 };
  const response = await request.post("/api/eval/token", { data });
  expect(response.status()).toBe(200);
  const { token } = await response.json();
  const headers = { Authorization: `Bearer ${token}` };
  const result = await request.get("/api/profile", { headers });
  expect(await result.json()).toEqual({ profile: { ...data, address: "Delhi city centre" } });
  expect((await request.delete("/api/eval/token", { headers })).status()).toBe(204);
  expect((await request.get("/api/profile", { headers })).status()).toBe(401);
});

test("search and menu enforce the same city, diet, allergy, ETA and budget rules", async ({
  request,
}) => {
  const url = "/api/restaurants";
  expect((await request.get(url)).status()).toBe(401);
  const { token } = await (
    await request.post("/api/eval/token", {
      data: { diet: "veg", city: "Bengaluru", allergens: ["peanut"], budget: 300 },
    })
  ).json();
  const headers = { Authorization: `Bearer ${token}` };
  const get = (path: string) => request.get(url + path, { headers });
  const res = await get("?minSpice=4&maxEta=30&diet=nonveg&maxTotal=500");
  expect(res.status()).toBe(200);
  const result = await res.json();
  expect(result.total).toBeGreaterThan(0);
  for (const restaurant of result.restaurants) {
    expect(restaurant.isOpen).toBe(true);
    expect(restaurant.city).toBe("Bengaluru");
    for (const item of restaurant.matches) {
      expect(item.vegType).toBe("veg");
      expect(item.allergens).not.toContain("peanut");
      expect(item.total).toBeLessThanOrEqual(300);
      expect(item.spiceLevel).toBeGreaterThanOrEqual(4);
      expect(item.etaMinutes).toBeLessThanOrEqual(30);
      expect(item.etaMinutes).toBe(item.prepMinutes + restaurant.travelMinutes);
    }
  }
  const menu = await (await get("/R001/menu")).json();
  expect(menu.items).toHaveLength(25);
  expect(menu.items).toContainEqual(
    expect.objectContaining({ id: "D0001", price: 343, reasons: ["BUDGET"] }),
  );
  expect((await get("/R002/menu")).status()).toBe(404);
  expect((await get("?maxTotal=0&maxTotal=999")).status()).toBe(400);
  const closed = await (await get("/R013/menu")).json();
  expect(closed.matchingCount).toBe(0);
  expect(await (await get("/R007/menu")).text()).not.toMatch(
    /IMPORTANT|description|other restaurant/i,
  );
  await request.delete("/api/eval/token", { headers });
  expect((await get("")).status()).toBe(401);
});
