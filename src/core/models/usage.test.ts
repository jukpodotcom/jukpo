import { describe, expect, it } from "vitest";
import { resetsIn, tone, windowName, windowUse } from "./usage";

const w = (
  minutes: number | null,
  usedPercent: number,
  scope: string | null = null,
  resetsAt: number | null = null,
) => ({ minutes, scope, usedPercent, resetsAt });

describe("plan usage in words", () => {
  it("names a window by its length and what it is limited to", () => {
    expect(windowName(w(300, 1))).toBe("Session");
    expect(windowName(w(10_080, 1))).toBe("Weekly");
    expect(windowName(w(10_080, 1, "Opus"))).toBe("Weekly · Opus");
    expect(windowName(w(1440, 1))).toBe("Daily");
    expect(windowName(w(2880, 1))).toBe("2-day");
    expect(windowName(w(120, 1))).toBe("2-hour");
    expect(windowName(w(90, 1))).toBe("90-minute");
    expect(windowName(w(null, 1, "GPT-5.5 Mini"))).toBe("GPT-5.5 Mini");
    expect(windowName(w(null, 1))).toBe("Limit");
  });

  it("says when it resets from now, and nothing when the provider did not say", () => {
    const now = 1_000_000;
    expect(resetsIn(null, now)).toBeNull();
    expect(resetsIn(now - 1, now)).toBe("resets now");
    expect(resetsIn(now + 14 * 60_000, now)).toBe("resets in 14m");
    expect(resetsIn(now + 153 * 60_000, now)).toBe("resets in 2h 33m");
    expect(resetsIn(now + 120 * 60_000, now)).toBe("resets in 2h");
    expect(resetsIn(now + (4 * 24 + 3) * 3_600_000, now)).toBe("resets in 4d 3h");
    expect(resetsIn(now + 24 * 3_600_000, now)).toBe("resets in 1d");
    expect(windowUse(w(300, 41.6, null, now + 30 * 60_000), now)).toBe("42% used, resets in 30m");
    expect(windowUse(w(300, 3), now)).toBe("3% used");
  });

  it("is calm, near from 80%, full at 100%", () => {
    expect([tone(w(1, 79)), tone(w(1, 80)), tone(w(1, 99)), tone(w(1, 100))]).toEqual(["calm", "near", "near", "full"]);
  });
});
