import { describe, expect, it } from "vitest";
import { newPasswordProblems, normalizeUsernameInput, waitWords } from "./credentials";

describe("credentials", () => {
  it("validates new password length and confirmation match", () => {
    expect(newPasswordProblems("short", "short")).toEqual({ password: "Use at least 10 characters." });
    expect(newPasswordProblems("long-enough", "different")).toEqual({ confirmation: "The passwords don't match." });
    expect(newPasswordProblems("long-enough", "long-enough")).toEqual({});
  });

  it("normalizes usernames by trimming, stripping leading @, and lowercasing", () => {
    expect(normalizeUsernameInput("  @Alex  ")).toBe("alex");
    expect(normalizeUsernameInput("@@ADA")).toBe("ada");
  });

  it("formats singular and plural rate-limit wait durations", () => {
    expect(waitWords(1)).toBe("Too many wrong tries. Try again in 1 second.");
    expect(waitWords(0)).toBe("Too many wrong tries. Try again in 1 second.");
    expect(waitWords(15)).toBe("Too many wrong tries. Try again in 15 seconds.");
  });
});
