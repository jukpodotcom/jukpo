/**
 * Launches the app for a test with a throwaway user-data folder and a
 * throwaway home, so a test can never touch the developer's real settings or
 * record (~/.config/Jukpo). `executablePath` set means the packaged app.
 */
import { _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Launched {
  app: ElectronApplication;
  home: string;
  close(): Promise<void>;
}

export async function launch(opts: { executablePath?: string } = {}): Promise<Launched> {
  const root = await mkdtemp(join(tmpdir(), "jukpo-e2e-"));
  const home = join(root, "home");
  await mkdir(join(home, "notes"), { recursive: true });
  await writeFile(join(home, "hello.txt"), "hi");
  // Chromium's sandbox needs unprivileged user namespaces; some CI images forbid them (see CONTRIBUTING).
  const sandboxArgs = process.env["CI"] ? ["--no-sandbox"] : [];
  const userData = `--user-data-dir=${join(root, "user-data")}`;
  const app = await electron.launch({
    ...(opts.executablePath ? { executablePath: opts.executablePath, args: [userData, ...sandboxArgs] } : { args: [".", userData, ...sandboxArgs] }),
    env: { ...process.env, JUKPO_HOME: home },
  });
  return { app, home, close: async () => { await app.close(); await rm(root, { recursive: true, force: true }); } };
}
