import { describe, expect, it } from "vitest";
import { DEFAULT_WORK_SETTINGS, isWorkSettings, parseWorkSettings, serializeWorkSettings } from "./model-work-settings";

describe("per-device model work settings", () => {
  it("uses defaults for missing, malformed and non-object files", () => {
    for (const text of [null, "", "{", "[]", "null", "3"]) expect(parseWorkSettings(text)).toEqual(DEFAULT_WORK_SETTINGS);
  });

  it("validates each field independently", () => {
    for (const callsAtOnce of [1, 7, 2.5, "4", null]) {
      expect(parseWorkSettings(JSON.stringify({ callsAtOnce, background: false }))).toEqual({ callsAtOnce: 4, background: false });
    }
    expect(parseWorkSettings('{"callsAtOnce":2,"background":"false"}')).toEqual({ callsAtOnce: 2, background: true });
    expect(parseWorkSettings('{"callsAtOnce":6,"background":false}')).toEqual({ callsAtOnce: 6, background: false });
  });

  it("validates writes and reads back serialized settings", () => {
    const settings = { callsAtOnce: 3, background: false };
    expect(isWorkSettings(settings)).toBe(true);
    expect(isWorkSettings({ callsAtOnce: 3, background: 0 })).toBe(false);
    expect(isWorkSettings({ callsAtOnce: 7, background: true })).toBe(false);
    expect(parseWorkSettings(serializeWorkSettings(settings))).toEqual(settings);
  });
});
