import { defineConfig } from "@playwright/test";
import { testUrl } from "./tests/env";

const baseURL = "http://localhost:3157";
export default defineConfig({
  testDir: "tests",
  testMatch: "*.e2e.ts",
  workers: 1,
  outputDir: ".local/reports",
  use: { baseURL, channel: "chrome" },
  webServer: [
    {
      command: ".local/py/bin/python -m backend.serve",
      url: "http://127.0.0.1:8157/api/health",
      env: {
        PORT: "8157",
        RENDER: "",
        DATABASE_URL: testUrl,
        BETTER_AUTH_URL: baseURL,
        TWIGGY_OAUTH: "on",
        TWIGGY_AVAILABILITY: "snapshot",
      },
    },
    {
      command: "node_modules/.bin/next start --hostname 127.0.0.1 --port 3157",
      url: baseURL,
      env: { TWIGGY_API_ORIGIN: "http://127.0.0.1:8157", VERCEL: "" },
    },
  ],
});
