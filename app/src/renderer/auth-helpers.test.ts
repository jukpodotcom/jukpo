import { describe, expect, it } from "vitest";
import {
  isSetupCodeShape,
  newPasswordProblems,
  normalizeSetupCode,
  normalizeUsernameInput,
  pickConfirmationPositions,
  waitWords,
} from "./auth-helpers";

describe("auth-helpers", () => {
  it("validates new password length and confirmation match", () => {
    expect(newPasswordProblems("short", "short")).toEqual({ password: "Use at least 10 characters." });
    expect(newPasswordProblems("long-enough", "different")).toEqual({ confirmation: "The passwords don't match." });
    expect(newPasswordProblems("long-enough", "long-enough")).toEqual({});
  });

  it("formats singular and plural wait durations", () => {
    expect(waitWords(1)).toBe("Too many wrong tries. Try again in 1 second.");
    expect(waitWords(0)).toBe("Too many wrong tries. Try again in 1 second.");
    expect(waitWords(15)).toBe("Too many wrong tries. Try again in 15 seconds.");
  });

  it("normalizes usernames and setup codes", () => {
    expect(normalizeUsernameInput("  @Alex  ")).toBe("alex");
    expect(normalizeSetupCode("7q4k - m2xd")).toBe("7Q4KM2XD");
    expect(isSetupCodeShape("7q4k-m2xd")).toBe(true);
    expect(isSetupCodeShape("7q4k")).toBe(false);
  });

  it("picks 3 distinct sorted 1-based word positions within 1..12", () => {
    const positions = pickConfirmationPositions();
    expect(positions).toHaveLength(3);
    expect(new Set(positions).size).toBe(3);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions.every((n) => n >= 1 && n <= 12)).toBe(true);
  });
});
