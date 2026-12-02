import { describe, expect, it } from "vitest";
import { CHANNELS } from "../bridge";
import { createWindowControls, frameFor, platformOf } from "./window-controls";

const own = JSON.stringify({ windowButtons: "own" });

describe("which frame the window is made with", () => {
  it("is Jukpo's own only on Linux, only when chosen", () => {
    expect(frameFor("linux", own)).toBe("own");
    expect(frameFor("linux", JSON.stringify({ windowButtons: "system" }))).toBe("system");
    expect(frameFor("darwin", own)).toBe("system");
    expect(frameFor("win32", own)).toBe("system");
  });
  it("is the system's when the file is missing, torn or says something else", () => {
    expect(frameFor("linux", null)).toBe("system");
    expect(frameFor("linux", "{ torn")).toBe("system");
    expect(frameFor("linux", JSON.stringify({ windowButtons: "frameless" }))).toBe("system");
  });
  it("names the operating systems as the core does", () => {
    expect([platformOf("darwin"), platformOf("win32"), platformOf("linux"), platformOf("freebsd")]).toEqual([
      "macos",
      "windows",
      "linux",
      "linux",
    ]);
  });
});

describe("the buttons' operations", () => {
  const fake = () => {
    const log: string[] = [];
    let max = false;
    return {
      log,
      win: {
        minimize: () => void log.push("minimize"),
        maximize: () => ((max = true), void log.push("maximize")),
        unmaximize: () => ((max = false), void log.push("unmaximize")),
        isMaximized: () => max,
        close: () => void log.push("close"),
      },
    };
  };
  it("minimise, toggle maximise and close act on the window, and say which frame it has", async () => {
    const { log, win } = fake();
    const c = createWindowControls(win, "own");
    expect(await c.frame()).toBe("own");
    await c.minimize();
    await c.toggleMaximize();
    expect(await c.isMaximized()).toBe(true);
    await c.toggleMaximize();
    expect(await c.isMaximized()).toBe(false);
    await c.close();
    expect(log).toEqual(["minimize", "maximize", "unmaximize", "close"]);
  });
  it("every operation is a channel of the bridge's table, with no arguments", () => {
    for (const m of Object.keys(createWindowControls(fake().win, "own"))) expect(CHANNELS[`window:${m}`]).toEqual([]);
  });
});
