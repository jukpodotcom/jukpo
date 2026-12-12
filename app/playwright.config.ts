import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  projects: [
    { name: "e2e", testMatch: "**/*.e2e.ts" },
    { name: "screenshots", testMatch: "**/screenshots.ts" },
  ],
});
