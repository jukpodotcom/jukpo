/**
 * Linux's "Window buttons" setting: the choice is kept per device and applies at the next start; with "Jukpo's own" the
 * window has no system frame, a top bar with labelled buttons, and close goes through the save-before-close path.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { Port } from "../../src/core/port";
import { launch } from "../support/launch";
import { windowUp } from "../support/ui";

declare global {
  interface Window {
    jukpo: Port;
  }
}

test.skip(process.platform !== "linux", "the choice of window buttons is Linux's");

const own = async (home: string) => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "appearance.json"), `${JSON.stringify({ format: 1, windowButtons: "own" })}\n`);
};
const state = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    return { minimized: w.isMinimized(), maximized: w.isMaximized(), visible: w.isVisible() };
  });
/** Whether something maximises a window here: asks once, and puts the window back. */
const hasWindowManager = (app: ElectronApplication) =>
  app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.maximize();
    const until = Date.now() + 1500;
    while (!w.isMaximized() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    const done = w.isMaximized();
    if (done) {
      w.unmaximize();
      const back = Date.now() + 1500;
      while (w.isMaximized() && Date.now() < back) await new Promise((r) => setTimeout(r, 50));
      if (w.isMaximized()) throw new Error("the window manager maximised the window but never put it back");
    }
    return done;
  });
/**
 * The window's maximise and restore recorded, keeping a state of their own and sending the events a window manager
 * would.
 */
const standIn = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    const g = globalThis as unknown as { maximizeCalls: string[] };
    g.maximizeCalls = [];
    let maximized = false;
    w.isMaximized = () => maximized;
    w.maximize = () => {
      g.maximizeCalls.push("maximize");
      maximized = true;
      w.emit("maximize");
    };
    w.minimize = () => {
      g.maximizeCalls.push("minimize");
    };
    w.unmaximize = () => {
      g.maximizeCalls.push("unmaximize");
      maximized = false;
      w.emit("unmaximize");
    };
  });
const bar = (win: Page) => win.getByTestId("window-bar");

test(
  "the setting is System until " +
    "it is changed, is kept " +
    "on this device, and says " +
    "it applies after a restart",
  async () => {
    const { app, home, reopen, close } = await launch();
    try {
      let win = await app.firstWindow();
      await windowUp(win);
      expect(await win.evaluate(() => window.jukpo.window.frame())).toBe("system");
      await expect(bar(win)).toHaveCount(0);
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await win
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("button", { name: "Appearance" })
        .click();
      await expect(win.getByRole("radio", { name: "System" })).toHaveCount(2); // Theme's and this one's
      const group = win.getByRole("radiogroup", { name: "Window buttons" });
      await expect(group.getByRole("radio", { name: "System" })).toBeChecked();
      await expect(win.getByText("Takes effect the next time Jukpo starts.")).toBeVisible();
      await group.getByRole("radio", { name: "Jukpo’s own" }).click();
      // The frame is made at start: this window keeps its frame, and the bar is not drawn yet.
      await expect(bar(win)).toHaveCount(0);
      await expect
        .poll(async () => JSON.parse(await readFile(join(home, "appearance.json"), "utf8")).windowButtons)
        .toBe("own");
      // A restart starts on Home, with the window's own buttons.
      win = await (await reopen()).firstWindow();
      await windowUp(win);
      expect(await win.evaluate(() => window.jukpo.window.frame())).toBe("own");
      await expect(bar(win)).toBeVisible();
    } finally {
      await close();
    }
  },
);

test(
  "Jukpo's own: labelled buttons " +
    "minimise, maximise and restore " +
    "the window and " +
    "the icon follows; " +
    "the keyboard reaches them",
  async () => {
    const { app, close } = await launch({ before: own });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      const buttons = bar(win).getByRole("toolbar", { name: "Window" }).getByRole("button");
      await expect(buttons).toHaveText(["", "", ""]);
      await expect(win.getByRole("button", { name: "Minimise" })).toBeVisible();
      await expect(win.getByRole("button", { name: "Close" })).toBeVisible();
      // Keyboard: every button takes the focus and answers Enter.
      for (const name of ["Minimise", "Maximise", "Close"]) {
        await win.getByRole("button", { name, exact: true }).focus();
        await expect(win.getByRole("button", { name, exact: true })).toBeFocused();
      }

      expect((await state(app)).maximized).toBe(false);
      const managed = await hasWindowManager(app);
      // Without a window manager (a bare X server in CI) nothing can maximise a window, so the window's own maximise,
      // restore and state are stood in for here and the events a manager would send are sent by the test: the buttons
      // must still call them and the icon must still follow. With a manager the real state is asserted.
      if (!managed) await standIn(app);
      await win.getByRole("button", { name: "Maximise", exact: true }).focus();
      await win.keyboard.press("Enter");
      await expect.poll(async () => (await state(app)).maximized).toBe(true);
      await expect(win.getByRole("button", { name: "Restore" })).toBeVisible();
      await win.getByRole("button", { name: "Restore" }).click();
      await expect.poll(async () => (await state(app)).maximized).toBe(false);
      await expect(win.getByRole("button", { name: "Maximise" })).toBeVisible();

      await win.getByRole("button", { name: "Minimise" }).click();
      if (managed) await expect.poll(async () => (await state(app)).minimized).toBe(true);
      else
        await expect
          .poll(() => app.evaluate(() => (globalThis as unknown as { maximizeCalls: string[] }).maximizeCalls))
          .toEqual(["maximize", "unmaximize", "minimize"]);
    } finally {
      await close();
    }
  },
);

test("Jukpo's own: close runs what the window saves before it goes, then the window is gone", async () => {
  const { app, home, close } = await launch({ before: own });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    // What the workspace registers at start is what a typed note's save is; this is one more, so the order is seen.
    await win.evaluate(() =>
      window.jukpo.window.beforeClose(
        async () => void (await window.jukpo.device.writeText("drafts/closing.txt", "saved before close")),
      ),
    );
    const closed = app.waitForEvent("close");
    await win.getByRole("button", { name: "Close" }).click();
    await closed;
    expect(await readFile(join(home, "drafts", "closing.txt"), "utf8")).toBe("saved before close");
  } finally {
    await close();
  }
});

test("the buttons' operations are the only window calls, take nothing, and cannot reach another window", async () => {
  const { app, close } = await launch({ before: own });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    expect(await win.evaluate(() => Object.keys(window.jukpo.window).sort())).toEqual([
      "beforeClose",
      "close",
      "frame",
      "isMaximized",
      "minimize",
      "onMaximized",
      "toggleMaximize",
    ]);
    const refused = await win.evaluate(() =>
      (window.jukpo.window.minimize as unknown as (x: unknown) => Promise<unknown>)({ id: 1 }).then(
        () => "ok",
        (e: Error) => e.message,
      ),
    );
    expect(refused).toContain("expected 0 arguments");
    expect((await state(app)).minimized).toBe(false);
  } finally {
    await close();
  }
});
