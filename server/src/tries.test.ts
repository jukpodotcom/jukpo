import { describe, expect, it } from "vitest";
import { perNetwork, perUsername, secondsToWait } from "./tries";

describe("secondsToWait", () => {
  const base = new Date("2026-12-12T12:00:00Z");
  const at = (seconds: number) => new Date(base.getTime() + seconds * 1000);

  it("allows freeTries wrong attempts with zero wait", () => {
    expect(secondsToWait([], base, perUsername)).toBe(0);
    expect(secondsToWait([at(0), at(1), at(2), at(3)], at(3), perUsername)).toBe(0);
    expect(
      secondsToWait(
        Array.from({ length: 19 }, (_, i) => at(i)),
        at(19),
        perNetwork,
      ),
    ).toBe(0);
  });

  it("doubles wait from 2s up to 60s cap and drops to 0 once elapsed", () => {
    const expectedWaits = [2, 4, 8, 16, 32, 60, 60];
    for (const [extra, wait] of expectedWaits.entries()) {
      const tries = Array.from({ length: perUsername.freeTries + extra }, () => base);
      expect(secondsToWait(tries, base, perUsername)).toBe(wait);
      expect(secondsToWait(tries, at(wait - 1), perUsername)).toBe(1);
      expect(secondsToWait(tries, at(wait), perUsername)).toBe(0);
    }
  });
});
