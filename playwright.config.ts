import { defineConfig } from "@playwright/test";

export default defineConfig({
  outputDir: "test-results/artifacts",
  timeout: 30_000,
  reporter: "list",
  projects: [
    { name: "main", testDir: "tests/e2e" },
    // The mouse-drag test runs on its own, one worker (`npm run test:e2e` gives the flag): see its file.
    { name: "drag", testDir: "tests/drag" },
  ],
});
