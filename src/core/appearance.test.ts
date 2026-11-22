import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, parseAppearance, resolveTheme, serializeAppearance } from "./appearance";

describe("appearance", () => {
  it("a missing or unreadable file is the defaults: System, Default, Default, motion on", () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("{ torn")).toEqual(DEFAULT_APPEARANCE);
    expect(DEFAULT_APPEARANCE).toEqual({ theme: "system", textSize: "default", width: "default", reduceMotion: false });
  });
  it("a value that is not a choice is the default for that one only", () => {
    expect(parseAppearance(JSON.stringify({ theme: "dark", textSize: "huge", width: "wide", reduceMotion: "yes" }))).toEqual({ theme: "dark", textSize: "default", width: "wide", reduceMotion: false });
  });
  it("what is written reads back", () => {
    const a = { theme: "light", textSize: "large", width: "narrow", reduceMotion: true } as const;
    expect(parseAppearance(serializeAppearance(a))).toEqual(a);
  });
  it("System follows the operating system", () => {
    expect([resolveTheme("system", true), resolveTheme("system", false), resolveTheme("light", true), resolveTheme("dark", false)]).toEqual(["dark", "light", "light", "dark"]);
  });
});
