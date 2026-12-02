import { describe, expect, it } from "vitest";
import { parseWindow, serializeWindow, windowToStart, type Rect } from "./reopen";

const screen: Rect = { x: 0, y: 0, width: 1920, height: 1080 };

describe("the window file", () => {
  it("anything unusable is no window", () => {
    for (const text of [
      null,
      "",
      "{ torn",
      "[]",
      "7",
      JSON.stringify({ width: 900 }),
      JSON.stringify({ x: 0, y: 0, width: "9", height: 5 }),
      JSON.stringify({ x: 0, y: 0, width: 1 / 0, height: 5 }),
    ])
      expect(parseWindow(text)).toBeNull();
  });
  it("what is written reads back", () => {
    const w = { x: 10, y: -4, width: 800, height: 600, maximized: true, fullscreen: false };
    expect(parseWindow(serializeWindow(w))).toEqual(w);
  });
  it("a state that is not true or false is false", () => {
    expect(
      parseWindow(JSON.stringify({ x: 0, y: 0, width: 800, height: 600, maximized: "yes", fullscreen: 1 })),
    ).toMatchObject({ maximized: false, fullscreen: false });
  });
});

describe("the window to open", () => {
  const saved = { x: 200, y: 100, width: 1000, height: 700, maximized: false, fullscreen: false };
  it("nothing saved is the default size, placed by the system", () => {
    expect(windowToStart(null, [screen], true)).toEqual({
      width: 960,
      height: 640,
      at: null,
      maximized: false,
      fullscreen: false,
    });
  });
  it("a place on a screen is kept", () => {
    expect(windowToStart(saved, [screen], true).at).toEqual({ x: 200, y: 100 });
  });
  it("a place on a screen that is gone is the centre of the primary", () => {
    expect(windowToStart({ ...saved, x: 2500, y: 100 }, [screen], true).at).toEqual({ x: 460, y: 190 });
    expect(windowToStart({ ...saved, x: -3000, y: 100 }, [screen], true).at).toEqual({ x: 460, y: 190 });
  });
  it("a place with only a sliver on a screen, or its title bar above the screen, is not kept", () => {
    expect(windowToStart({ ...saved, x: 1900, y: 100 }, [screen], true).at).toEqual({ x: 460, y: 190 });
    expect(windowToStart({ ...saved, y: -300 }, [screen], true).at).toEqual({ x: 460, y: 190 });
  });
  it("a place on a second screen is kept while it is there", () => {
    const second: Rect = { x: 1920, y: 0, width: 1280, height: 1024 };
    expect(windowToStart({ ...saved, x: 2000 }, [screen, second], true).at).toEqual({ x: 2000, y: 100 });
    expect(windowToStart({ ...saved, x: 2000 }, [screen], true).at).toEqual({ x: 460, y: 190 });
  });
  it("where the platform does not place windows, only size and state are kept", () => {
    expect(windowToStart({ ...saved, maximized: true }, [screen], false)).toEqual({
      width: 1000,
      height: 700,
      at: null,
      maximized: true,
      fullscreen: false,
    });
  });
  it("a size is within the screen and above a floor", () => {
    expect(windowToStart({ ...saved, width: 9000, height: 9000, x: 0, y: 0 }, [screen], true)).toMatchObject({
      width: 1920,
      height: 1080,
    });
    expect(windowToStart({ ...saved, width: 10, height: 10 }, [screen], true)).toMatchObject({
      width: 480,
      height: 360,
    });
  });
});
