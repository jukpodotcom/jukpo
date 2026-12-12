// Captures light and dark Desktop and Mobile screenshots into app/test-results/screenshots/.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { launchApp } from "./launch";
import { startMobileBundleServer } from "./mobile-server";

const outDir = path.resolve(import.meta.dirname, "../test-results/screenshots");

test("captures Connect screen on Desktop and Mobile in light and dark mode", async () => {
  await mkdir(outDir, { recursive: true });

  // Desktop Electron captures
  const app = await launchApp();
  try {
    await expect(app.page.getByRole("heading", { name: "Welcome to Jukpo" })).toBeVisible();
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

  // Mobile viewport captures (390x844 iPhone 14)
  const bundle = await startMobileBundleServer();
  try {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const errors: string[] = [];
      try {
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
        });
        await page.goto(bundle.origin);
        await expect(page.getByRole("heading", { name: "Welcome to Jukpo" })).toBeVisible();
        await page.waitForTimeout(1_600);

        for (const theme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: theme });
          await page.waitForTimeout(100);
          await page.screenshot({ path: path.join(outDir, `connect-mobile-${theme}.png`) });
        }
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    await bundle.stop();
  }
});
