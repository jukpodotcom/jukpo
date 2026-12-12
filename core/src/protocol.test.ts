import { describe, expect, it } from "vitest";
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  hasExactStrings,
  isInviteToken,
  isUsername,
  loginFields,
  setupFields,
} from "./protocol";

describe("protocol constants", () => {
  it("starts cleanly at protocol version 1", () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(PROTOCOL_HEADER).toBe("Jukpo-Protocol");
  });
});

describe("isUsername", () => {
  it.each(["ab", "a1", "a_b-c", "a" + "0".repeat(31)])("accepts valid username %j", (name) => {
    expect(isUsername(name)).toBe(true);
  });

  it.each(["", "a", "1a", "-a", "_a", "Ab", "a b", "a.b", "a" + "0".repeat(32)])(
    "rejects invalid username %j",
    (name) => {
      expect(isUsername(name)).toBe(false);
    },
  );
});

describe("isInviteToken", () => {
  it.each(["abc", "A_B-9z", "a".repeat(128)])("accepts valid token %j", (token) => {
    expect(isInviteToken(token)).toBe(true);
  });

  it.each(["", "a/b", "a+b", "a=b", "a b", "a".repeat(129)])("rejects invalid token %j", (token) => {
    expect(isInviteToken(token)).toBe(false);
  });
});

describe("hasExactStrings", () => {
  it("accepts plain objects with exact string fields", () => {
    expect(hasExactStrings({ username: "alex", proof: "abc" }, loginFields)).toBe(true);
    const nullProto: Record<string, unknown> = Object.create(null);
    nullProto.username = "alex";
    nullProto.proof = "abc";
    expect(hasExactStrings(nullProto, loginFields)).toBe(true);
  });

  it("rejects missing, extra, non-string, non-plain, or inherited fields", () => {
    expect(hasExactStrings(null, loginFields)).toBe(false);
    expect(hasExactStrings("text", loginFields)).toBe(false);
    expect(hasExactStrings([], loginFields)).toBe(false);
    expect(hasExactStrings(new Date(), [])).toBe(false);
    expect(hasExactStrings({ username: "alex" }, loginFields)).toBe(false);
    expect(hasExactStrings({ username: "alex", proof: "abc", extra: "x" }, loginFields)).toBe(false);
    expect(hasExactStrings({ username: "alex", proof: 123 }, loginFields)).toBe(false);
    expect(hasExactStrings({}, ["toString"])).toBe(false);
    expect(hasExactStrings({ setupCode: "1234" }, setupFields)).toBe(false);
  });
});
