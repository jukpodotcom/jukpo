import { describe, expect, it } from "vitest";
import { isNewcomer, isOrigin, isRecoveryWords, isServerSetup, isWebAddress } from "./bridge";

const twelveWords = [
  "amber",
  "anchor",
  "apple",
  "arrow",
  "aspen",
  "basil",
  "beacon",
  "birch",
  "bramble",
  "breeze",
  "brook",
  "cabin",
];

describe("bridge validators", () => {
  it("accepts allowed server origins and rejects non-origins or insecure remote HTTP", () => {
    expect(isOrigin("https://notes.example.com")).toBe(true);
    expect(isOrigin("https://notes.example.com:8443")).toBe(true);
    expect(isOrigin("http://localhost:3000")).toBe(true);
    expect(isOrigin("http://127.0.0.1:4123")).toBe(true);
    expect(isOrigin("http://[::1]:4123")).toBe(true);

    expect(isOrigin("http://notes.example.com")).toBe(false);
    expect(isOrigin("https://notes.example.com/")).toBe(false);
    expect(isOrigin("https://notes.example.com/path")).toBe(false);
    expect(isOrigin("ftp://notes.example.com")).toBe(false);
    expect(isOrigin(123)).toBe(false);
  });

  it("allows only https:// URLs in isWebAddress", () => {
    expect(isWebAddress("https://github.com/jukpodotcom/jukpo")).toBe(true);
    expect(isWebAddress("http://github.com/jukpodotcom/jukpo")).toBe(false);
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("file:///etc/passwd")).toBe(false);
    expect(isWebAddress(42)).toBe(false);
  });

  it("validates 12-word recovery keys", () => {
    expect(isRecoveryWords(twelveWords)).toBe(true);
    expect(isRecoveryWords(twelveWords.slice(0, 11))).toBe(false);
    expect(isRecoveryWords([...twelveWords, "cedar"])).toBe(false);
    expect(isRecoveryWords(["", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(["two words", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(["123", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(["foo-bar", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(twelveWords.join(" "))).toBe(false);
  });

  it("validates Newcomer and ServerSetup with exact keys", () => {
    const newcomer = {
      username: "ada",
      displayName: "Ada Lovelace",
      password: "correct horse battery staple",
      recoveryKey: twelveWords,
    };
    expect(isNewcomer(newcomer)).toBe(true);
    expect(isNewcomer({ ...newcomer, extra: true })).toBe(false);
    expect(isNewcomer({ ...newcomer, recoveryKey: twelveWords.slice(0, 5) })).toBe(false);
    expect(isNewcomer(null)).toBe(false);

    const setup = {
      setupCode: "SETUP-123",
      serverName: "Family Notes",
      admin: newcomer,
    };
    expect(isServerSetup(setup)).toBe(true);
    expect(isServerSetup({ ...setup, extra: "no" })).toBe(false);
    expect(isServerSetup({ ...setup, admin: { ...newcomer, username: 42 } })).toBe(false);
  });
});
