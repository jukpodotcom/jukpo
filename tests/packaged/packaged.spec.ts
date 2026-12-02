import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { recordNames, windowUp } from "../support/ui";
import { packagedExecutable } from "../support/exe";

test("the packaged app starts and shows the round trip", async () => {
  const executablePath = packagedExecutable();
  const { app, close } = await launch({ executablePath });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    expect(await recordNames(win)).toEqual(["hello.txt", "jukpo-record.json", "notes"]);
    await win.screenshot({ path: "test-results/packaged.png" });
  } finally {
    await close();
  }
});

test(
  "the packaged app's renderer " +
    "is sandboxed, as the " +
    "system and Chromium see it, " +
    "not as our own settings say",
  async () => {
    const { app, close } = await launch({ executablePath: packagedExecutable() });
    try {
      await windowUp(await app.firstWindow());
      // Chromium's own list of its processes, and the operating system process each window's page runs in.
      const seen = await app.evaluate(({ app: electron, webContents }) => ({
        pages: webContents.getAllWebContents().map((c) => c.getOSProcessId()),
        processes: electron.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, sandboxed: m.sandboxed })),
        args: process.argv,
      }));
      expect(seen.args).not.toContain("--no-sandbox");
      const pages = seen.processes.filter((p) => p.type === "Tab" && seen.pages.includes(p.pid));
      expect(pages.length).toBeGreaterThan(0);
      for (const page of pages) {
        if (process.platform === "linux") {
          // Chromium's renderer sandbox on Linux is a seccomp filter (mode 2) in a namespace of its own; with
          // --no-sandbox the mode is 0.
          const status = await readFile(`/proc/${page.pid}/status`, "utf8");
          expect(status).toMatch(/^Seccomp:\s+2$/m);
        } else {
          // Electron reports it itself on macOS and Windows.
          expect(page.sandboxed).toBe(true);
        }
      }
    } finally {
      await close();
    }
  },
);
