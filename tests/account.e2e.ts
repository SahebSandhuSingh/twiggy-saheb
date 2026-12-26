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
    await expect(page.getByRole("heading")).toContainText("Welcome back");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("desktop.png") });
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.getByLabel("Full name").fill("Test Account");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading")).toContainText("Your food profile");
    await page.getByLabel("City").selectOption("Pune");
    await page.getByLabel("Delivery address").fill("Demo flat 10");
    await page.getByLabel("Jain").check();
    await page.getByLabel("Tree nuts").check();
    await page.getByLabel("Peanut").check();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("status")).toContainText("up to date");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByLabel("Jain")).toBeChecked();
    await expect(page.getByLabel("Peanut")).toBeChecked();
    await page.getByLabel("Budget per order").fill("340");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("status")).toContainText("up to date");
    await page.screenshot({ path: info.outputPath("profile.png"), fullPage: true });
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading")).toContainText("Welcome back");
    expect((await page.request.get("/api/profile")).status()).toBe(401);
    await page.screenshot({ path: info.outputPath("mobile.png"), fullPage: true });
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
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
