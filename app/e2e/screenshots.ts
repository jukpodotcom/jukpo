// Captures light and dark desktop screenshots of onboarding screens into app/test-results/screenshots/.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchApp } from "./launch";

const outDir = path.resolve(import.meta.dirname, "../test-results/screenshots");

test("captures Connect screen in light and dark mode", async () => {
  await mkdir(outDir, { recursive: true });
  const app = await launchApp();
  try {
    await expect(app.page.getByRole("heading", { name: "Welcome to Jukpo" })).toBeVisible();
    // Wait for the BrandHeader nib ink-draw animation to settle before snapping.
    await app.page.waitForTimeout(1_600);

    for (const theme of ["light", "dark"] as const) {
      await app.page.emulateMedia({ colorScheme: theme });
      await app.page.waitForTimeout(100);
      await app.page.screenshot({ path: path.join(outDir, `connect-${theme}.png`) });
    }
    expect(app.errors).toEqual([]);
  } finally {
    await app.close();
  }
});
