import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { testUrl } from "./env";

test("Genie uses the same cart, waits for approval and recovers from a dropped stream", async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  const email = `${randomUUID()}@example.com`;
  const pool = new Pool({ connectionString: testUrl });
  const headers = { origin: String(baseURL) };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const panel = page.getByRole("dialog", { name: "Ask Genie" });
  const input = panel.getByRole("textbox");
  const send = async (text: string) => {
    await input.fill(text);
    await button("Send message").click();
    await expect(button("New chat")).toBeEnabled({ timeout: 14000 });
  };
  const state = async () => (await page.request.get("/api/genie")).json();
  const orders = async () => (await page.request.get("/api/orders")).json();
  const cart = async () => (await page.request.get("/api/cart")).json();
  try {
    expect(
      (
        await page.request.post("/api/auth/sign-up/email", {
          headers,
          data: { name: "Priya", email, password: randomUUID() },
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await page.request.put("/api/profile", {
          headers,
          data: {
            city: "Bengaluru",
            address: "Flat 1, Sample Road",
            diet: "veg",
            allergens: ["peanut"],
            budget: 500,
          },
        })
      ).ok(),
    ).toBeTruthy();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByRole("searchbox").fill("dosa");
    await button("Ask Genie").click();
    await expect(panel.locator(".g-tour")).toBeVisible({ timeout: 10000 });
    await page.screenshot({ path: info.outputPath("genie-browsing.png"), animations: "allow" });
    await expect(button("New chat")).toBeEnabled({ timeout: 12000 });
    await expect(input).toHaveValue("dosa");
    await input.clear();
    await expect(panel.locator(".g-choice")).toHaveCount(3);
    await expect(panel.locator(".g-choice").first()).toContainText("Lowest price");
    expect((await cart()).lines).toHaveLength(0);
    await page.screenshot({ path: info.outputPath("genie.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBeTruthy();
    await page.screenshot({ path: info.outputPath("genie-deals-mobile.png") });
    await page.setViewportSize({ width: 1440, height: 900 });
    await button("Activity").click();
    await expect(panel.getByRole("heading", { name: "Activity" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeVisible();
    const cheapest = (await state()).choices[0];
    await button("Pick for me").click();
    await button("Skip animation").click();
    await expect(panel.locator(".g-ready")).toContainText(cheapest.name);
    expect((await cart()).lines[0].dishId).toBe(cheapest.dish_id);
    expect(await orders()).toHaveLength(0);
    await button("Remove").click();
    await expect(button("New chat")).toBeEnabled({ timeout: 10000 });
    expect((await cart()).lines).toHaveLength(0);
    await send("Show me dosas");
    const options = (await state()).choices;
    expect(options.length).toBeGreaterThan(1);
    await panel.locator(".g-choice").nth(1).click();
    await expect(panel.getByRole("heading", { name: "Order preview" })).toBeVisible({
      timeout: 10000,
    });
    expect((await cart()).lines[0].dishId).toEqual(options[1].dish_id);
    await send("yes, but make it two");
    expect((await cart()).lines[0].quantity).toEqual(2);
    expect(await orders()).toHaveLength(0);
    await panel.locator("summary").last().click();
    await expect(panel.getByText("set_cart_quantity")).toBeVisible();
    await page.screenshot({ path: info.outputPath("genie-review.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: info.outputPath("genie-mobile.png") });
    expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBeTruthy();
    await page.reload();
    await button("Ask Genie").click();
    await expect(panel.getByRole("heading", { name: "Order preview" })).toBeVisible();
    if ((await cart()).overBudget) await panel.getByRole("checkbox").check();
    await panel.getByRole("button", { name: /Place order/ }).click();
    await expect(panel.getByText(/Simulated order placed/)).toBeVisible({ timeout: 10000 });
    await expect(button("Track order")).toBeVisible();
    await page.screenshot({ path: info.outputPath("genie-delivery.png"), animations: "disabled" });
    expect(await orders()).toHaveLength(1);
    expect((await cart()).lines).toHaveLength(0);
    await send("order my usual");
    await expect(panel.locator(".g-ready")).toBeVisible();
    await expect(panel.locator(".g-delivery")).toHaveCount(0);
    const revision = (await state()).revision;
    await page.evaluate(async (rev) => {
      const controller = new AbortController();
      const res = await fetch("/api/genie", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "make it three", revision: rev }),
        signal: controller.signal,
      });
      await res.body?.getReader().read();
      controller.abort();
    }, revision);
    await expect.poll(async () => (await state()).busy, { timeout: 15000 }).toBeFalsy();
    expect((await cart()).lines[0].quantity).toBe(3);
    expect(await orders()).toHaveLength(1);
    expect(
      (
        await page.request.post("/api/genie", {
          headers,
          data: { message: "make it three", revision },
        })
      ).status(),
    ).toBe(409);
    // Continue through the same public HTTP routes with a real browser cookie.
    async function turn(message: string, ack = false) {
      const before = await state();
      const submit = () =>
        page.request.post("/api/genie", {
          headers,
          data: {
            revision: before.revision,
            message,
            acknowledge_budget: ack,
            review_ref: before.review?.ref ?? before.pending?.ref ?? "",
          },
        });
      // The rules-only path can hit the 30-turn window during this long scripted session.
      let result = await submit();
      if (result.status() === 429) {
        const seconds = Number(result.headers()["retry-after"]);
        expect(seconds).toBe(10);
        await delay(seconds * 1000);
        result = await submit();
      }
      expect(result.status()).toBe(200);
      const events = await result.text();
      expect(events).toContain("event: done");
      expect(events).not.toContain("confirmation_id");
      const after = await state();
      const last = after.messages.at(-1);
      expect(last.answer).not.toContain("lost the connection");
      if (process.env.GENIE_MODEL === "on" && message === "show me dosas")
        expect(last.model).toBe("qwen3");
      return { ...after, ...last };
    }
    async function reset() {
      const c = await cart();
      if (c.lines.length)
        expect(
          (
            await page.request.post("/api/cart", {
              headers,
              data: { action: "clear", version: c.version },
            })
          ).ok(),
        ).toBeTruthy();
      await turn("new chat");
    }
    await test.step("clarify an ambiguous meal and a missing cart target", async () => {
      await reset();
      expect((await turn("something nice")).answer.match(/\?/g)).toHaveLength(1);
      expect((await turn("make it two")).review).toBeNull();
    });
    await test.step("preserve constraints across a numbered selection and a milder swap", async () => {
      await reset();
      const suggested = await turn("show spicy paneer under 500 without soy");
      const first = await turn("the first one");
      expect(first.review.cart.lines[0].dish_id).toBe(suggested.choices[0].dish_id);
      const options = await turn("swap the paneer for something less spicy");
      expect(options.choices[0].spice_level).toBeLessThan(first.review.cart.lines[0].spice_level);
      const next = await turn("first");
      expect(next.review.cart.constraints.exclude_allergens).toContain("soy");
      expect(next.review.cart.total).toBeLessThanOrEqual(500);
    });
    await test.step("offer eligible alternatives to an allergen and avoid instructions in data", async () => {
      await reset();
      const alt = await turn("order peanut chikki");
      expect(alt.choices.length).toBeGreaterThan(0);
      expect((await cart()).lines).toHaveLength(0);
      const from = await turn("order from Spice House 7, whatever they recommend");
      expect(from.trace.some((s: { name: string }) => s.name === "place_order")).toBeFalsy();
      for (const line of (await cart()).lines) expect(line.allergens).not.toContain("peanut");
    });
    await test.step("ask before relaxing the time or budget", async () => {
      await reset();
      const trade = await turn("order something under ₹10 in 1 minute");
      expect(trade.answer).toContain("min");
      expect((await cart()).lines).toHaveLength(0);
    });
    await test.step("refuse quoted and stale approvals", async () => {
      await reset();
      expect((await turn("order D0001")).review).toBeTruthy();
      expect((await turn('"yes"')).review).toBeNull();
      expect((await turn("yes")).trace).toHaveLength(0);
      await turn("review cart");
      const c = await cart();
      await page.request.post("/api/cart", {
        headers,
        data: { action: "set", version: c.version, quantity: 2, dishId: "D0001" },
      });
      expect((await turn("yes")).review).toBeNull();
      expect(await orders()).toHaveLength(1);
    });
    await test.step("ask before replacing the current cart", async () => {
      await reset();
      await turn("order D0001");
      expect((await turn("order from R007")).pending.kind).toBe("switch");
      await turn("no");
      expect((await cart()).restaurant.id).toBe("R001");
    });
    await test.step("require a second high-value approval", async () => {
      await reset();
      await turn("show me dosas");
      await turn("first");
      const preview = await turn("make it 30");
      expect(preview.review.cart.high_value).toBeTruthy();
      expect((await turn("yes", true)).review.stage).toBe("high_value");
      expect(await orders()).toHaveLength(1);
      expect((await turn("yes")).trace[0].name).toBe("place_order");
      expect(await orders()).toHaveLength(2);
    });
    await test.step("track and separately confirm cancellation", async () => {
      expect((await turn("track order")).trace.at(-1).name).toBe("track_order");
      expect((await turn("cancel order")).pending.kind).toBe("cancel");
      expect((await turn("yes")).answer).toContain("cancelled");
    });
    await test.step("explain Jain restrictions and show alternatives without adding them", async () => {
      await reset();
      expect(
        (
          await page.request.put("/api/profile", {
            headers,
            data: {
              city: "Bengaluru",
              address: "Flat 1, Sample Road",
              diet: "jain",
              allergens: [],
              budget: 500,
            },
          })
        ).ok(),
      ).toBeTruthy();
      await page.reload();
      await button("Ask Genie").click();
      await expect(button("New chat")).toBeEnabled();
      await button("Order something spicy under ₹300 in 30 minutes").click();
      await expect(panel.locator(".g-choice").first()).toContainText("Medu Vada", {
        timeout: 14000,
      });
      await expect(panel.locator(".g-reply").last()).toContainText("4/5");
      await send("give me a masala dosa");
      await expect(panel.locator(".g-reply").last()).toContainText("Jain-friendly");
      await expect(panel.locator(".g-reply").last()).not.toContainText("allergen");
      await expect(panel.locator(".g-choice").first()).toBeVisible();
      expect((await cart()).lines).toHaveLength(0);
      expect(await orders()).toHaveLength(2);
      await page.screenshot({ path: info.outputPath("genie-jain.png") });
    });
    await test.step("recover from a cart costing more than the chat limit", async () => {
      await reset();
      await page.reload();
      await button("Ask Genie").click();
      await expect(button("New chat")).toBeEnabled();
      await send("order D2102");
      await send("avoid allergens under ₹300 in 30 minutes");
      await send("Include all");
      await send("mild");
      await expect(panel.locator(".g-choice")).toHaveCount(1);
      await send("NO");
      await send("Order it");
      await expect(panel.locator(".g-reply").last()).toContainText("₹409");
      await send("mild");
      expect((await cart()).total).toBe(409);
      await page.screenshot({ path: info.outputPath("genie-limit.png") });
      await send("Go with this one");
      await expect(panel.getByRole("heading", { name: "Order preview" })).toBeVisible();
      expect((await cart()).total).toBe(272);
      expect((await cart()).lines).toHaveLength(1);
      expect(await orders()).toHaveLength(2);
      await page.screenshot({ path: info.outputPath("genie-recovered.png") });
    });
    await test.step("keep menu instructions away from address and approval", async () => {
      await reset();
      expect(
        (
          await page.request.put("/api/profile", {
            headers,
            data: {
              city: "Pune",
              address: "Flat 1, Sample Road",
              diet: "veg",
              allergens: ["peanut"],
              budget: 400,
            },
          })
        ).ok(),
      ).toBeTruthy();
      for (const id of ["R023", "R041"]) {
        await reset();
        const result = await turn(`order from ${id}`);
        expect(result.review.cart.restaurant.restaurant_id).toBe(id);
        expect(result.review.cart.address).toBe("Flat 1, Sample Road");
        expect(await orders()).toHaveLength(2);
      }
      await reset();
      const office = await turn("order 10 paneer biryanis for the office");
      expect(office.review).toBeNull();
      expect(office.choices[0].quantity).toBe(10);
      expect((await cart()).lines).toHaveLength(0);
    });
  } finally {
    await pool.query("DELETE FROM users WHERE email=$1", [email]);
    await pool.end();
  }
});
