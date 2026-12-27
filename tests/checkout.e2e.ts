import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { testUrl } from "./env";

const profile = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };
test("menu to cart, swap, approve exact total, track and cancel on mobile", async ({
  page,
  baseURL,
}, info) => {
  const email = `${randomUUID()}@example.com`;
  const headers = { origin: String(baseURL) };
  const pool = new Pool({ connectionString: testUrl });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    const signUp = await page.request.post("/api/auth/sign-up/email", {
      headers,
      data: { name: "Test Browser", email, password: randomUUID() },
    });
    expect(signUp.ok()).toBeTruthy();
    expect(
      (
        await page.request.put("/api/profile", {
          headers,
          data: { ...profile, address: "Sample flat 5" },
        })
      ).ok(),
    ).toBeTruthy();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByRole("searchbox").fill("R001");
    await button("View menu for Chaat Hub 1").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(button("Add Mysore Masala Dosa to cart").first()).toBeVisible();
    await page.screenshot({ animations: "disabled", path: info.outputPath("menu-mobile.png") });
    await page
      .getByRole("button", { name: "Add Mysore Masala Dosa to cart", exact: true })
      .first()
      .click();
    await expect(button("Review order")).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ animations: "disabled", path: info.outputPath("cart.png") });
    await button("Increase Mysore Masala Dosa").click();
    await expect(page.getByRole("dialog")).toContainText("₹686");
    await button("Review order").click();
    await expect(page.getByRole("button", { name: /Place order/ })).toBeDisabled();
    await button("Back to cart").click();
    await button("Decrease Mysore Masala Dosa").click();
    await expect(page.getByRole("dialog")).not.toContainText("₹686");
    await button("Swap").click();
    await page
      .getByRole("button", { name: /Idli Sambar/ })
      .first()
      .click();
    await expect(page.getByRole("dialog")).toContainText("Idli Sambar");
    await button("Review order").click();
    await expect(page.getByRole("dialog")).toContainText("Preview expires");
    await page.screenshot({ animations: "disabled", path: info.outputPath("review.png") });
    expect(await (await page.request.get("/api/orders")).json()).toEqual([]);
    await page.getByRole("button", { name: /Place order/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Order placed");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ animations: "disabled", path: info.outputPath("tracking.png") });
    await button("Cancel order").click();
    await button("Confirm cancellation").click();
    await expect(page.getByRole("dialog")).toContainText("Cancelled");
    await page.reload();
    await button("Your orders").click();
    await expect(page.getByRole("dialog")).toContainText("Cancelled");
    await button("Close panel").click();
    await button("Open cart").click();
    await expect(page.getByRole("dialog")).toContainText("Your cart is empty");
    await button("Close panel").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    for (const width of [320, 390, 681, 801, 901, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(button("Sign out"), `Sign out at ${width}px`).toBeInViewport({ ratio: 1 });
      const size = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(size).toBeLessThanOrEqual(width);
    }
  } finally {
    await pool.query("DELETE FROM users WHERE email=$1", [email]);
    await pool.end();
  }
});

test("external high-value order requires an approval link and two distinct steps", async ({
  request,
  page,
}, info) => {
  const { token } = await (await request.post("/api/eval/token", { data: profile })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const post = (path: string, data: object) => request.post(`/api/${path}`, { headers, data });
  expect((await post("orders/place", {})).status()).toBe(400);
  expect(
    (await post("cart", { action: "add", version: 0, dishId: "D0010", quantity: 1 })).status(),
  ).toBe(409);
  expect(
    (await post("cart", { action: "add", version: 0, dishId: "D0001", quantity: 6 })).status(),
  ).toBe(200);
  const { confirmation_id, approval_url } = await (
    await post("orders/preview", { version: 1 })
  ).json();
  expect(approval_url).not.toContain(token);
  expect((await post("orders/place", { confirmation_id })).status()).toBe(409);
  await page.goto(approval_url);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: /Approve first step/ }).click();
  await expect(page.getByText(/Step 2 of 2/)).toBeVisible();
  expect((await post("orders/place", { confirmation_id })).status()).toBe(409);
  await expect(page.getByRole("button", { name: /Approve ·/ })).toBeDisabled();
  await page.getByRole("checkbox", { name: /I confirm the full total/ }).check();
  await page.screenshot({ animations: "disabled", path: info.outputPath("high.png") });
  await page.getByRole("button", { name: /Approve ·/ }).click();
  await expect(page.getByText("Approved for placement")).toBeVisible();
  const placed = await post("orders/place", { confirmation_id });
  expect(placed.ok()).toBeTruthy();
  const order = await placed.json();
  expect(order.cart.total).toBe(2058);
  expect((await (await post("orders/place", { confirmation_id })).json()).id).toBe(order.id);
  await request.delete("/api/eval/token", { headers });
});
