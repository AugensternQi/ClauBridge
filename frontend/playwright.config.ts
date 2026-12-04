import { defineConfig } from "@playwright/test";

// End-to-end journey against a running stack (dev servers or docker compose).
// Uses the locally installed Google Chrome, so no browser download is needed.
//   E2E_BASE_URL=http://localhost:8080 npm run test:e2e   # against docker compose
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    channel: "chrome",
    headless: true,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 860 } } },
    { name: "mobile", use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  ],
});
