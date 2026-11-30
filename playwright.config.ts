import { defineConfig } from "@playwright/test";

/**
 * Every Playwright run, one project each; the npm scripts name the project.
 * - main: the e2e tests (`npm run test:e2e`, part of verify).
 * - drag: the mouse-drag tests, on their own with one worker (`npm run test:e2e` gives the flag): see their file.
 * - screens: the main screens, both themes, into test-results/screens/ (`npm run screens`, not part of verify).
 * - packaged: the packaged app's round trip (`npm run verify:package`, and the release workflow).
 * The last two are opt-in (`default: false`): a bare `playwright test` runs only the first two, and `--project=screens` or
 * `--project=packaged` still selects them.
 */
export default defineConfig({
  outputDir: "test-results/artifacts",
  // A failed test keeps its trace and screenshots, taken on its retry (see tests/support/launch.ts); a passed one keeps nothing.
  preserveOutput: "failures-only",
  // On CI a failed test runs once more, traced, so its trace can be read; one that then passes is reported flaky, not hidden. A
  // local run does not retry: what it reports is what happened (JUKPO_TRACE=1 traces every test).
  retries: process.env["CI"] ? 1 : 0,
  // A shared CI machine (a Mac above all) is several times slower than a desk: see `patiently` in tests/support/ui.ts, whose waits this leaves room for.
  timeout: process.env["CI"] ? 90_000 : 30_000,
  reporter: "list",
  // At most 4 workers on any machine: each is a whole Electron app.
  workers: 4,
  projects: [
    { name: "main", testDir: "tests/e2e" },
    { name: "drag", testDir: "tests/drag" },
    { name: "screens", default: false, testDir: "tests/screens", outputDir: "test-results/artifacts-screens", timeout: 120_000 },
    { name: "packaged", default: false, testDir: "tests/packaged", outputDir: "test-results/artifacts-packaged", timeout: 60_000 },
  ],
});
