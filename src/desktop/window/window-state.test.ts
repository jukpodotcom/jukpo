import { describe, expect, it } from "vitest";
import { parseWindow } from "../../core/workspace/reopen";
import { canPlaceWindows, SETTLE_MS, startFrom, watchWindow, type WatchedWindow } from "./window-state";

function fake(bounds = { x: 10, y: 20, width: 900, height: 600 }) {
  const w = { bounds, maximized: false, fullscreen: false, minimized: false, destroyed: false };
  const win: WatchedWindow = {
    getBounds: () => w.bounds,
    isMaximized: () => w.maximized,
    isFullScreen: () => w.fullscreen,
    isMinimized: () => w.minimized,
    isDestroyed: () => w.destroyed,
  };
  const written: string[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const watch = watchWindow(win, { write: (t) => written.push(t), later: (run, ms) => timers.push({ run, ms }) }, null);
  return { w, watch, written, timers, fire: () => timers.splice(0).forEach((t) => t.run()) };
}

describe("the platform", () => {
  it("only Wayland does not let an app place its window, and an X11 request is honoured", () => {
    expect(canPlaceWindows("linux", { XDG_SESSION_TYPE: "wayland" }, "")).toBe(false);
    expect(canPlaceWindows("linux", { WAYLAND_DISPLAY: "wayland-0" }, "")).toBe(false);
    expect(canPlaceWindows("linux", { XDG_SESSION_TYPE: "wayland" }, "x11")).toBe(true);
    expect(canPlaceWindows("linux", { XDG_SESSION_TYPE: "x11" }, "")).toBe(true);
    expect(canPlaceWindows("darwin", { XDG_SESSION_TYPE: "wayland" }, "")).toBe(true);
    expect(canPlaceWindows("win32", {}, "")).toBe(true);
  });
});

describe("the start", () => {
  it("is the file's window on the screens there are", () => {
    const text = JSON.stringify({ x: 100, y: 80, width: 1000, height: 700, maximized: true, fullscreen: false });
    expect(startFrom(text, [{ x: 0, y: 0, width: 1920, height: 1080 }], true)).toEqual({
      width: 1000,
      height: 700,
      at: { x: 100, y: 80 },
      maximized: true,
      fullscreen: false,
    });
  });
});

describe("watching a window", () => {
  it("writes once when moving settles, not at every step", () => {
    const t = fake();
    t.watch.changed();
    t.w.bounds = { x: 30, y: 40, width: 900, height: 600 };
    t.watch.changed();
    expect(t.timers.map((x) => x.ms)).toEqual([SETTLE_MS, SETTLE_MS]);
    t.fire();
    expect(t.written).toHaveLength(1);
    expect(parseWindow(t.written[0]!)).toEqual({
      x: 30,
      y: 40,
      width: 900,
      height: 600,
      maximized: false,
      fullscreen: false,
    });
  });
  it("keeps the normal size under a maximised or full-screen window", () => {
    const t = fake();
    t.watch.changed();
    t.fire();
    t.w.maximized = true;
    t.w.bounds = { x: 0, y: 0, width: 1920, height: 1080 };
    t.watch.changed();
    t.fire();
    expect(parseWindow(t.written.at(-1)!)).toEqual({
      x: 10,
      y: 20,
      width: 900,
      height: 600,
      maximized: true,
      fullscreen: false,
    });
    t.w.maximized = false;
    t.w.fullscreen = true;
    t.watch.changed();
    t.fire();
    expect(parseWindow(t.written.at(-1)!)).toMatchObject({
      width: 900,
      height: 600,
      maximized: false,
      fullscreen: true,
    });
  });
  it("writes at once when closing, and a later timer writes nothing more", () => {
    const t = fake();
    t.watch.changed();
    t.watch.closing();
    expect(t.written).toHaveLength(1);
    t.fire();
    expect(t.written).toHaveLength(1);
  });
  it("writes once however many close events a close takes", () => {
    const t = fake();
    t.watch.closing();
    t.watch.closing();
    expect(t.written).toHaveLength(1);
  });
  it("writes nothing for a window that is gone", () => {
    const t = fake();
    t.watch.changed();
    t.w.destroyed = true;
    t.fire();
    t.watch.closing();
    expect(t.written).toEqual([]);
  });
});
