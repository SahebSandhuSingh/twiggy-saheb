import { defineConfig } from "@playwright/test";
import { testUrl } from "./tests/env";

const baseURL = "http://localhost:3157";
export default defineConfig({
  testDir: "tests",
  testMatch: "*.e2e.ts",
  workers: 1,
  outputDir: ".local/reports",
  use: { baseURL, channel: "chrome" },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3157",
    url: baseURL,
    env: { TWIGGY_API_PORT: "8157", DATABASE_URL: testUrl, BETTER_AUTH_URL: baseURL },
  },
});
