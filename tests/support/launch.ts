/**
 * The tests/support/ folder is what the Playwright suites share: the app on a
 * throwaway home (this module), fake CLIs and their replies (fakes.ts, canned/),
 * a record written as another device would (seed.ts), what a test does in the
 * window (ui.ts), the screens' themes and size (screens.ts), the seeded scenes
 * and the packaged executable (exe.ts).
 *
 * Launches the app for a test with a throwaway user-data folder and a
 * throwaway JUKPO_HOME, so a test can never touch the developer's real settings or
 * record (~/.config/Jukpo). `executablePath` set means the packaged app.
 */
import { _electron as electron, test, type ElectronApplication } from "@playwright/test";
import { chmod } from "node:fs/promises";
import { dirname } from "node:path";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scratchDir } from "./scratch";

export interface Launched {
  app: ElectronApplication;
  home: string;
  /** The folder passed as --user-data-dir, which the single-instance lock is per. */
  userData: string;
  close(): Promise<void>;
  /**
   * Quits the app and starts it again on the same folders: a learner who closed it and came back. `whileClosed` runs
   * between the two (a sync that changed the record, say). The new app is `app`'s successor; use the returned one.
   */
  reopen(whileClosed?: () => Promise<void>): Promise<ElectronApplication>;
}

export async function launch(
  opts: {
    executablePath?: string;
    env?: Record<string, string>;
    before?: (home: string) => Promise<void>;
    /**
     * No model is chosen at all (the default is a fake `claude`, chosen for the Standard and Fast tiers, that names a
     * Space for the words it is asked about).
     */
    noModel?: boolean;
    /**
     * Leave the record's place to the app (JUKPO_HOME unset, the data folder inside the throwaway root), so the learner
     * may choose it. `home` is then the root, and the device folder is `userData`.
     */
    ownPlace?: boolean;
  } = {},
): Promise<Launched> {
  // A run started outside `scripts/on-display.mjs` (the npm scripts use it) would open its windows on the desktop of
  // whoever is at the machine: Electron picks Wayland from either variable, even with DISPLAY pointing at a virtual X
  // server.
  if (
    process.platform === "linux" &&
    (process.env["WAYLAND_DISPLAY"] || process.env["XDG_SESSION_TYPE"] === "wayland") &&
    process.env["JUKPO_E2E_VISIBLE"] !== "1"
  ) {
    throw new Error(
      "These tests would open " +
        "windows on your desktop. " +
        "Run them through the npm scripts or `node " +
        "scripts/on-display.mjs npx playwright test " +
        "…`, or set JUKPO_E2E_VISIBLE=1 to watch them.",
    );
  }
  const root = await scratchDir("jukpo-e2e-");
  const home = join(root, "home");
  // JUKPO_HOME is the device folder; the record is its record/ folder.
  await mkdir(join(home, "record", "notes"), { recursive: true });
  await writeFile(join(home, "record", "hello.txt"), "hi");
  // A record made on an earlier run: the core makes a marker only on a first run in an empty folder.
  await writeFile(
    join(home, "record", "jukpo-record.json"),
    `${JSON.stringify({ format: 1, id: "r_000000000001", created: 1 })}\n`,
  );
  // Unless a test brings its own models, one fake `claude` answers, and names a Space for the words it is asked about:
  // that is how a test makes a Space.
  let models = opts.env;
  if (!models && !opts.executablePath && opts.noModel) {
    // No model, and no real CLI of the developer's either: an empty folder on the PATH, and a HOME of its own.
    const bin = join(root, "fakebin");
    const fakehome = join(root, "fakehome");
    await mkdir(bin, { recursive: true });
    await mkdir(fakehome, { recursive: true });
    models = { PATH: `${bin}:${dirname(process.execPath)}`, HOME: fakehome };
  } else if (!models && !opts.executablePath) {
    const bin = join(root, "fakebin");
    await installFakeClaude(bin, {
      auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" },
      replies: [
        {
          when: "You start a learner's Space",
          reply: [
            '{"title":"__GOAL__","contexts":["a ' +
              'lab","a garden","a classroom","a farm","a ' +
              'kitchen","a ' +
              'hospital"],"areas":[{"title":"First ' +
              'area","afterThis":"Say what it is."}]}',
          ],
        },
      ],
    });
    const codex = join(bin, "codex");
    await writeFile(codex, "#!/usr/bin/env node\nprocess.exit(1)\n");
    await chmod(codex, 0o755);
    const fakehome = join(root, "fakehome");
    await mkdir(fakehome, { recursive: true });
    models = { PATH: `${bin}:${dirname(process.execPath)}`, HOME: fakehome };
    await mkdir(home, { recursive: true });
    await writeFile(
      join(home, "settings.json"),
      `${JSON.stringify({
        models: {
          tiers: { standard: { provider: "claude", model: "sonnet" }, fast: { provider: "claude", model: "haiku" } },
        },
      })}\n`,
    );
  }
  // A test may put things in the record before the app starts (a record that another device wrote, say).
  await opts.before?.(home);
  // The packaged app runs with Chromium's sandbox on, as shipped (on a Linux runner that forbids unprivileged user
  // namespaces, the release workflow relaxes that: see CONTRIBUTING, "Linux sandbox"). Playwright adds --no-sandbox to
  // every Electron launch on Linux unless `chromiumSandbox` is true, so the packaged app asks for it; the app run from
  // the source folder is not the shipped one (its Electron binary has no setuid chrome-sandbox) and keeps Playwright's
  // default.
  const userDataPath = join(root, "user-data");
  const userData = `--user-data-dir=${userDataPath}`;
  const start = () =>
    electron.launch({
      ...(opts.executablePath
        ? { executablePath: opts.executablePath, args: [userData], chromiumSandbox: true }
        : { args: [".", userData] }),
      env: {
        ...process.env,
        ...models,
        JUKPO_HOME: opts.ownPlace ? "" : home,
        ...(opts.ownPlace ? { XDG_DATA_HOME: join(root, "data") } : {}),
      },
    });
  // Playwright's `trace` and `screenshot` options only reach its own `page` fixture, never an app started by
  // `_electron.launch`, so the trace is kept here. A test body's error is not recorded until its `finally` has run, so
  // a failure cannot be seen from `close`, and tracing every run to keep the failing ones made the whole suite about a
  // third slower. So a first run records nothing; a retry (CI retries a failed test once: playwright.config.ts) or a
  // run with JUKPO_TRACE=1 writes its trace and a screenshot of each window into the test's output folder, and
  // `preserveOutput: "failures-only"` deletes the folders of the tests that passed.
  const tracing = test.info().retry > 0 || process.env["JUKPO_TRACE"] === "1";
  const traced = async (a: ElectronApplication) => {
    if (tracing) await a.context().tracing.start({ screenshots: true, snapshots: true });
    return a;
  };
  const keep = async (a: ElectronApplication) => {
    if (!tracing) return;
    const info = test.info();
    await Promise.all(
      a.windows().map((w, i) => w.screenshot({ path: info.outputPath(`window-${i}.png`) }).catch(() => undefined)),
    );
    await a
      .context()
      .tracing.stop({ path: info.outputPath(`trace-${Date.now()}.zip`) })
      .catch(() => undefined);
  };
  let app = await traced(await start());
  return {
    get app() {
      return app;
    },
    home,
    userData: userDataPath,
    close: async () => {
      await keep(app).catch(() => undefined);
      await app.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    },
    reopen: async (whileClosed) => {
      await keep(app).catch(() => undefined);
      await app.close();
      await whileClosed?.();
      app = await traced(await start());
      return app;
    },
  };
}
