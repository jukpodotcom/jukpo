// Launches the built Electron Desktop app with an isolated user-data directory for Playwright E2E tests.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { _electron, type ElectronApplication, type Page } from "@playwright/test";

export type LaunchedApp = {
  electron: ElectronApplication;
  page: Page;
  userData: string;
  errors: string[];
  close: (options?: { keepUserData?: boolean }) => Promise<void>;
};

const appDir = path.resolve(import.meta.dirname, "..");

export async function launchApp(existingUserData?: string): Promise<LaunchedApp> {
  const userData = existingUserData ?? (await mkdtemp(path.join(os.tmpdir(), "jukpo-e2e-")));
  const owned = existingUserData === undefined;
  const errors: string[] = [];

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env.JUKPO_ALLOW_PLAINTEXT_VAULT = "1";

  const args = [
    appDir,
    `--user-data-dir=${userData}`,
    ...(process.platform === "linux" ? ["--ozone-platform=x11"] : []),
  ];
  let electron: ElectronApplication | undefined;
  try {
    electron = await _electron.launch({ args, env });
    const page = await electron.firstWindow();
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
    });
    await page.waitForLoadState("domcontentloaded");

    let closed = false;
    return {
      electron,
      page,
      userData,
      errors,
      async close(options = {}) {
        if (closed) return;
        closed = true;
        try {
          await electron?.close();
        } finally {
          if (owned && !options.keepUserData) {
            await rm(userData, { recursive: true, force: true });
          }
        }
      },
    };
  } catch (error: unknown) {
    await electron?.close().catch(() => undefined);
    if (owned) await rm(userData, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}
