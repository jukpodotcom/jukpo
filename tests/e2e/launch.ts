/**
 * Launches the app for a test with a throwaway user-data folder and a
 * throwaway JUKPO_HOME, so a test can never touch the developer's real settings or
 * record (~/.config/Jukpo). `executablePath` set means the packaged app.
 */
import { _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Launched {
  app: ElectronApplication;
  home: string;
  /** The folder passed as --user-data-dir, which the single-instance lock is per. */
  userData: string;
  close(): Promise<void>;
}

export async function launch(opts: { executablePath?: string; env?: Record<string, string>; before?: (home: string) => Promise<void>; /** Leave the record's place to the app (JUKPO_HOME unset, the data folder inside the throwaway root), so the learner may choose it. `home` is then the root, and the device folder is `userData`. */ ownPlace?: boolean } = {}): Promise<Launched> {
  const root = await mkdtemp(join(tmpdir(), "jukpo-e2e-"));
  const home = join(root, "home");
  // JUKPO_HOME is the device folder; the record is its record/ folder.
  await mkdir(join(home, "record", "notes"), { recursive: true });
  await writeFile(join(home, "record", "hello.txt"), "hi");
  // A record made on an earlier run: the core makes a marker only on a first run in an empty folder.
  await writeFile(join(home, "record", "jukpo-record.json"), `${JSON.stringify({ format: 1, id: "r_000000000001", created: 1 })}\n`);
  // A test may put things in the record before the app starts (a record that another device wrote, say).
  await opts.before?.(home);
  // Chromium's sandbox needs unprivileged user namespaces; some CI images forbid them (see CONTRIBUTING).
  const sandboxArgs = process.env["CI"] ? ["--no-sandbox"] : [];
  const userDataPath = join(root, "user-data");
  const userData = `--user-data-dir=${userDataPath}`;
  const app = await electron.launch({
    ...(opts.executablePath ? { executablePath: opts.executablePath, args: [userData, ...sandboxArgs] } : { args: [".", userData, ...sandboxArgs] }),
    env: { ...process.env, ...opts.env, JUKPO_HOME: opts.ownPlace ? "" : home, ...(opts.ownPlace ? { XDG_DATA_HOME: join(root, "data") } : {}) },
  });
  return { app, home, userData: userDataPath, close: async () => { await app.close(); await rm(root, { recursive: true, force: true }); } };
}
