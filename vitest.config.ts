import { configDefaults, defineConfig } from "vitest/config";

const exclude = [...configDefaults.exclude];

export default defineConfig({
  test: { exclude, testTimeout: 15_000, benchmark: { exclude } },
});
