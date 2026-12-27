import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { testUrl } from "./env";

test("connect an assistant via the public proxy, approve and revoke", async ({
  page,
  baseURL,
  request,
}, info) => {
  const pool = new Pool({ connectionString: testUrl });
  const email = `${randomUUID()}@example.com`;
  const password = randomUUID();
  const headers = { origin: String(baseURL) };
  const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
  // Only a local callback stub handles the redirect. Never send test credentials off the machine.
  await page.route("https://**/*", (route) =>
    route.fulfill({ status: 200, body: "Simulated OAuth callback" }),
  );
  const resource = `${baseURL}/mcp`;
  const registration = await request.post("/register", {
    data: {
      redirect_uris: [callback],
      token_endpoint_auth_method: "client_secret_post",
      scope: "mcp",
    },
  });
  expect(registration.status()).toBe(201);
  const { client_id, client_secret } = await registration.json();
  try {
    expect(
      (await request.get("/.well-known/oauth-protected-resource/mcp").then((r) => r.json()))
        .resource,
    ).toBe(resource);
    expect(
      (await request.get("/.well-known/oauth-authorization-server").then((r) => r.json())).issuer,
    ).toBe(baseURL);
    const verifier = randomBytes(48).toString("base64url");
    const params = new URLSearchParams({
      client_id,
      response_type: "code",
      redirect_uri: callback,
      state: randomUUID(),
      resource,
      scope: "mcp",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    const signup = await request.post("/api/auth/sign-up/email", {
      headers,
      data: { name: "Test account", email, password },
    });
    expect(signup.ok()).toBeTruthy();
    const saved = await request.put("/api/profile", {
      headers,
      data: {
        city: "Bengaluru",
        address: "Sample flat 1",
        diet: "veg",
        allergens: ["peanut"],
        budget: 500,
      },
    });
    expect(saved.ok()).toBeTruthy();
    await page.goto(`/authorize?${params}`);
    await page.getByRole("link", { name: "Continue to Twiggy" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading")).toContainText("Connect ChatGPT");
    await page.screenshot({ path: info.outputPath("consent.png") });
    await page.getByRole("button", { name: "Allow access" }).click();
    await page.waitForURL(`${callback}?**`);
    const url = new URL(page.url());
    expect(url.searchParams.get("state")).toBe(params.get("state"));
    const response = await request.post("/token", {
      form: {
        grant_type: "authorization_code",
        client_id,
        client_secret,
        redirect_uri: callback,
        code_verifier: verifier,
        resource,
        code: url.searchParams.get("code") ?? "",
      },
    });
    expect(response.ok()).toBeTruthy();
    const { access_token } = await response.json();
    const list = () =>
      request.post("/mcp", {
        headers: {
          Authorization: `Bearer ${access_token}`,
          Accept: "application/json, text/event-stream",
        },
        data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
    expect((await (await list()).json()).result.tools.length).toBeGreaterThanOrEqual(8);
    await page.goto("/connect");
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.locator(".connect-sheet")).toContainText("haven’t connected");
    expect((await list()).status()).toBe(401);
  } finally {
    await pool.query("DELETE FROM users WHERE email=$1", [email]);
    await pool.query("DELETE FROM assistant_clients WHERE id=$1", [client_id]);
    await pool.end();
  }
});
