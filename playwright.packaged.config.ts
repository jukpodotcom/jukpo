import { defineConfig } from "@playwright/test";

export default defineConfig({ testDir: "tests/packaged", outputDir: "test-results/artifacts-packaged", timeout: 60_000, reporter: "list", workers: 4 });
