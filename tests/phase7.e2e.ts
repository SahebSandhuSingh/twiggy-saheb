import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { testUrl } from "./env";

test("voice drafts, personalised picks, group guests, safety and streamed delivery", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(65000);
  const pool = new Pool({ connectionString: testUrl });
  const email = `${randomUUID()}@example.com`;
  const headers = { origin: String(baseURL) };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    expect(
      (
        await page.request.post("/api/auth/sign-up/email", {
          headers,
          data: { name: "Leela", email, password: randomUUID() },
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await page.request.put("/api/profile", {
          headers,
          data: {
            city: "Bengaluru",
            diet: "veg",
            allergens: ["peanut"],
            budget: 1200,
            address: "Flat 1, Example Road",
          },
        })
      ).ok(),
    ).toBeTruthy();
    // Stub only the browser's audio device APIs. No microphone access or external speech calls.
    await page.addInitScript(() => {
      Object.defineProperty(window, "SpeechRecognition", {
        value: class {
          onresult?: (event: unknown) => void;
          start() {
            this.onresult?.({ results: [[{ transcript: "order D0001" }]] });
          }
          abort() {}
        },
      });
      Object.defineProperty(window, "speechSynthesis", {
        value: {
          getVoices: () => [],
          cancel() {},
          speak(line: SpeechSynthesisUtterance) {
            document.body.dataset.read = line.text;
          },
        },
      });
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto("/");
    await button("Ask Genie").click();
    await button("Recommend for me").click();
    await expect(page.getByRole("heading", { name: /picks for you/ })).toBeVisible({
      timeout: 10000,
    });
    await button("Read aloud").click();
    await expect(page.locator("body")).toHaveAttribute("data-read", /rupees/);
    await button("Safety demo").click();
    await button("Hidden instruction").click();
    await expect(page.locator(".guard-report")).toContainText("Blocked");
    await page.screenshot({ path: info.outputPath("safety.png") });
    await button("Close safety demo").click();
    await button("Voice ordering").click();
    await button("Start listening").click();
    await expect(page.getByLabel("Meal request")).toHaveValue("order D0001");
    expect((await (await page.request.get("/api/cart")).json()).lines).toHaveLength(0);
    await button("Send message").click();
    await page.getByRole("button", { name: /Start a group order/ }).click();
    await button("Create invite link").click();
    const invite = await page.getByLabel("Private invite link").inputValue();
    await guest.goto(invite);
    await expect(guest.getByRole("heading", { name: /Chaat Hub 1/ })).toBeVisible();
    await guest.getByLabel("First name or nickname").fill("Ria");
    await guest.getByRole("combobox").selectOption("veg");
    await guest.getByLabel("Dairy").check();
    await guest.screenshot({ path: info.outputPath("guest.png") });
    expect(await guest.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
    await guest.getByRole("button", { name: /Add ·/ }).first().click();
    await expect(guest.getByRole("status")).toContainText("added");
    await expect(page.locator(".group-log")).toContainText("Ria", { timeout: 8000 });
    await expect(page.getByText("Your cart changed. Ask for a new preview.")).toBeVisible();
    await button("Close invite").click();
    await expect(page.getByRole("button", { name: /Start a group order/ })).toBeVisible();
    await guest.getByRole("button", { name: "Refresh menu" }).click();
    await expect(guest.locator(".join-order").getByRole("alert")).toContainText("ended");
    await button("Review cart").click();
    const opened = page.waitForResponse((r) => r.url().endsWith("/events") && r.status() === 200);
    await page.getByRole("button", { name: /Place order/ }).click();
    expect((await opened).headers()["content-type"]).toContain("text/event-stream");
    const [order] = await (await page.request.get("/api/orders")).json();
    expect(
      (await page.request.post(`/api/orders/${order.id}/cancel`, { headers, data: {} })).ok(),
    ).toBeTruthy();
    await expect(page.getByRole("heading", { name: "Order cancelled" })).toBeVisible();
    await page.goto("/insights#audit");
    await expect(page.getByRole("heading", { name: /Security log/ })).toBeVisible();
    await button("Checkout").click();
    await expect(
      page.locator(".ix-event").filter({ hasText: "Simulated order placed" }),
    ).toHaveCount(1);
    await expect(page.locator(".ix-body")).not.toContainText(email);
    await page.screenshot({ path: info.outputPath("security.png") });
  } finally {
    await guest.close();
    await pool.query("DELETE FROM users WHERE email=$1", [email]);
    await pool.end();
  }
});
