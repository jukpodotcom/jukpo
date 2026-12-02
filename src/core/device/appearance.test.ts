import { describe, expect, it } from "vitest";
import {
  DEFAULT_APPEARANCE,
  windowFrame,
  parseAppearance,
  resolveMotion,
  resolveTheme,
  serializeAppearance,
} from "./appearance";

describe("appearance", () => {
  it("a missing or unreadable file is the defaults: System, Default, Default, motion as the system says", () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("{ torn")).toEqual(DEFAULT_APPEARANCE);
    expect(DEFAULT_APPEARANCE).toEqual({
      theme: "system",
      textSize: "default",
      width: "default",
      reduceMotion: null,
      windowButtons: "system",
      thinkingOpen: false,
      activityPill: true,
      leaves: true,
    });
  });
  it("a value that is not a choice is the default for that one only", () => {
    expect(
      parseAppearance(
        JSON.stringify({
          theme: "dark",
          textSize: "huge",
          width: "wide",
          reduceMotion: "yes",
          windowButtons: "mine",
          activityPill: "off",
        }),
      ),
    ).toEqual({
      theme: "dark",
      textSize: "default",
      width: "wide",
      reduceMotion: null,
      windowButtons: "system",
      thinkingOpen: false,
      activityPill: true,
      leaves: true,
    });
  });
  it("what is written reads back", () => {
    const a = {
      theme: "light",
      textSize: "large",
      width: "narrow",
      reduceMotion: true,
      windowButtons: "own",
      thinkingOpen: true,
      activityPill: false,
      leaves: false,
    } as const;
    expect(parseAppearance(serializeAppearance(a))).toEqual(a);
  });
  it("reduced motion follows the operating system until the learner chooses, then their choice wins", () => {
    expect([
      resolveMotion(null, true),
      resolveMotion(null, false),
      resolveMotion(false, true),
      resolveMotion(true, false),
    ]).toEqual([true, false, false, true]);
    expect(parseAppearance(JSON.stringify({ reduceMotion: false })).reduceMotion).toBe(false);
  });
  it("System follows the operating system", () => {
    expect([
      resolveTheme("system", true),
      resolveTheme("system", false),
      resolveTheme("light", true),
      resolveTheme("dark", false),
    ]).toEqual(["dark", "light", "light", "dark"]);
  });
  it("the window's own buttons are for Linux only, and only when chosen", () => {
    expect(parseAppearance(JSON.stringify({ windowButtons: "own" })).windowButtons).toBe("own");
    expect(windowFrame("linux", "own")).toBe("own");
    expect(windowFrame("linux", "system")).toBe("system");
    expect(windowFrame("macos", "own")).toBe("system");
    expect(windowFrame("windows", "own")).toBe("system");
  });
});
