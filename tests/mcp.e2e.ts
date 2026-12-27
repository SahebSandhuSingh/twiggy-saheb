import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

test("external Python MCP client reconnects and uses two isolated accounts", async ({
  baseURL,
}) => {
  test.setTimeout(60000);
  const { stdout } = await promisify(execFile)(
    ".local/py/bin/python",
    ["-m", "backend.deploy_check", "--base", String(baseURL), "--idle", "1"],
    { timeout: 55000 },
  );
  expect(stdout).toContain("MCP authentication and OAuth discovery passed");
  expect(stdout).toContain("MCP journey passed");
});

test("public MCP route rejects missing credentials and foreign origins", async ({ request }) => {
  const data = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const headers = { Accept: "application/json, text/event-stream" };
  const anonymous = await request.post("/mcp", { headers, data, maxRedirects: 0 });
  expect(anonymous.status()).toBe(401);
  expect(anonymous.headers()["www-authenticate"]).toContain("Bearer");
  const foreign = await request.post("/mcp", {
    headers: { ...headers, Origin: "https://untrusted.invalid" },
    data,
  });
  expect(foreign.status()).toBe(403);
});
