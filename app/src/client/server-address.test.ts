import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { describe, expect, it } from "vitest";
import { newRecoveryWords } from "./recovery-words";
import { isServerOrigin, parseInviteLink, parseServerAddress } from "./server-address";

describe("server-address", () => {
  it("parses bare hosts as https origins and strips paths", () => {
    expect(parseServerAddress("notes.example.com")).toEqual({ ok: true, origin: "https://notes.example.com" });
    expect(parseServerAddress("  https://notes.example.com:8443/some/path  ")).toEqual({
      ok: true,
      origin: "https://notes.example.com:8443",
    });
  });

  it("allows plain http only for localhost, 127.0.0.1, and [::1] (S3)", () => {
    expect(parseServerAddress("http://localhost:3000")).toEqual({ ok: true, origin: "http://localhost:3000" });
    expect(parseServerAddress("http://127.0.0.1:3000")).toEqual({ ok: true, origin: "http://127.0.0.1:3000" });
    expect(parseServerAddress("http://[::1]:3000")).toEqual({ ok: true, origin: "http://[::1]:3000" });

    const remoteHttp = parseServerAddress("http://notes.example.com");
    expect(remoteHttp.ok).toBe(false);
    const empty = parseServerAddress("   ");
    expect(empty.ok).toBe(false);
  });

  it("parses valid invite links and rejects malformed or insecure links", () => {
    expect(parseInviteLink("https://notes.example.com/invite/Abc_123-xyz")).toEqual({
      ok: true,
      origin: "https://notes.example.com",
      token: "Abc_123-xyz",
    });
    expect(parseInviteLink("http://localhost:3000/invite/token123/")).toEqual({
      ok: true,
      origin: "http://localhost:3000",
      token: "token123",
    });

    expect(parseInviteLink("http://notes.example.com/invite/token123").ok).toBe(false);
    expect(parseInviteLink("https://notes.example.com/not-invite/token123").ok).toBe(false);
    expect(parseInviteLink("https://notes.example.com/invite/bad token!").ok).toBe(false);
  });

  it("checks normalized server origins", () => {
    expect(isServerOrigin("https://notes.example.com")).toBe(true);
    expect(isServerOrigin("http://[::1]:4000")).toBe(true);
    expect(isServerOrigin("http://notes.example.com")).toBe(false);
    expect(isServerOrigin("https://notes.example.com/")).toBe(false);
  });
});

describe("recovery-words", () => {
  it("generates 12 valid lowercase BIP-39 words", () => {
    const first = newRecoveryWords();
    const second = newRecoveryWords();
    expect(first).toHaveLength(12);
    expect(first.every((word) => /^[a-z]+$/.test(word))).toBe(true);
    expect(validateMnemonic(first.join(" "), wordlist)).toBe(true);
    expect(validateMnemonic(second.join(" "), wordlist)).toBe(true);
    expect(first.join(" ")).not.toBe(second.join(" "));
  });
});
