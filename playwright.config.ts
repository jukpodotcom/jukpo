import { defineConfig } from "@playwright/test";

export default defineConfig({
  outputDir: "test-results/artifacts",
  // A shared CI machine (a Mac above all) is several times slower than a desk: see `patiently` in tests/support/ui.ts, whose waits this leaves room for.
  timeout: process.env["CI"] ? 90_000 : 30_000,
  reporter: "list",
  // At most 4 workers on any machine: each is a whole Electron app.
  workers: 4,
  projects: [
    { name: "main", testDir: "tests/e2e" },
    // The mouse-drag test runs on its own, one worker (`npm run test:e2e` gives the flag): see its file.
    { name: "drag", testDir: "tests/drag" },
  ],
});
