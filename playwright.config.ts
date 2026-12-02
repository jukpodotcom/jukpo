import { defineConfig } from "@playwright/test";

/**
 * Every Playwright run, one project each; the npm scripts name the project.
 * - main: the e2e tests (`npm run test:e2e`, part of verify).
 * - drag: the mouse-drag tests, on their own with one worker (`npm run test:e2e` gives the flag): see their file.
 * - screens: the main screens, both themes, into test-results/screens/ (`npm run screens`, not part of verify).
 * - packaged: the packaged app's round trip (`npm run verify:package`, and the release workflow).
 * The last two are opt-in (`default: false`): a bare `playwright test` runs only the first two, and `--project=screens`
 * or `--project=packaged` still selects them.
 */
export default defineConfig({
  outputDir: "test-results/artifacts",
  // A failed test keeps its trace and screenshots, taken on its retry (see tests/support/launch.ts); a passed one keeps
  // nothing.
  preserveOutput: "failures-only",
  // On CI a failed test runs once more, traced, so its trace can be read; one that then passes is reported flaky, not
  // hidden. A local run does not retry: what it reports is what happened (JUKPO_TRACE=1 traces every test).
  retries: process.env["CI"] ? 1 : 0,
  // A shared CI machine (a Mac above all) is several times slower than a desk: see `patiently` in tests/support/ui.ts,
  // whose waits this leaves room for.
  timeout: process.env["CI"] ? 90_000 : 30_000,
  reporter: "list",
  // Tests, not files, are shared out to the workers, so one long spec file does not hold the run back.
  fullyParallel: true,
  // Each worker is a whole Electron app. On a 12-thread desk with tracing off, the main project took 194–208 s on 4
  // workers, 129–162 s on 6 and 112–131 s on 8, but 8 failed a test under the load in 2 of 3 runs: half the threads (6
  // there) was the fastest that passed 3 runs in a row. CI's ubuntu-latest for a private repository has 2 vCPUs: pinned
  // to 2 threads, 2 workers took 397 s and passed; 3 took 346 s with 2 flaky.
  workers: process.env["CI"] ? 2 : "50%",
  projects: [
    { name: "main", testDir: "tests/e2e" },
    { name: "drag", testDir: "tests/drag" },
    {
      name: "screens",
      default: false,
      testDir: "tests/screens",
      outputDir: "test-results/artifacts-screens",
      timeout: 120_000,
    },
    {
      name: "packaged",
      default: false,
      testDir: "tests/packaged",
      outputDir: "test-results/artifacts-packaged",
      timeout: 60_000,
    },
  ],
});
