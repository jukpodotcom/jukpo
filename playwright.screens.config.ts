import { defineConfig } from "@playwright/test";

/** `npm run screens`: the main screens, both themes, into test-results/screens/ (not part of verify). */
export default defineConfig({
  testDir: "tests/screens",
  outputDir: "test-results/artifacts-screens",
  timeout: 120_000,
  reporter: "list",
  workers: 4,
});
