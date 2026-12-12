import { describe, expect, it } from "vitest";
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  hasExactStrings,
  isInviteToken,
  isUsername,
  joinFields,
  loginFields,
  parseAvailabilityAnswer,
  parseCreatedInviteAnswer,
  parseInviteAnswer,
  parseLoginAnswer,
  parseRecoveryAnswer,
  parseRefusal,
  parseSaltAnswer,
  parseServerAnswer,
  parseSessionAnswer,
  parseUnlockAnswer,
  passwordFields,
  recoveryFields,
  recoveryKeyFields,
  resetFields,
  setupCodeFields,
  setupFields,
  unlockFields,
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

describe("hasExactStrings and request field lists", () => {
  const schemas = [
    ["setupFields", setupFields],
    ["setupCodeFields", setupCodeFields],
    ["loginFields", loginFields],
    ["recoveryFields", recoveryFields],
    ["resetFields", resetFields],
    ["joinFields", joinFields],
    ["unlockFields", unlockFields],
    ["passwordFields", passwordFields],
    ["recoveryKeyFields", recoveryKeyFields],
  ] as const;

  it.each(schemas)("validates exact string payloads for %s", (_, fieldList) => {
    const valid = Object.fromEntries(fieldList.map((field) => [field, `val-${field}`]));
    expect(hasExactStrings(valid, fieldList)).toBe(true);

    const extra = { ...valid, unexpected: "x" };
    expect(hasExactStrings(extra, fieldList)).toBe(false);

    const first = fieldList[0];
    if (first !== undefined) {
      const missing = { ...valid };
      delete missing[first];
      expect(hasExactStrings(missing, fieldList)).toBe(false);

      const nonString: Record<string, unknown> = { ...valid, [first]: 42 };
      expect(hasExactStrings(nonString, fieldList)).toBe(false);
    }
  });

  it("accepts null-prototype objects and rejects non-plain, inherited, duplicate, non-enumerable, or __proto__ payloads", () => {
    const nullProto: Record<string, unknown> = Object.create(null);
    nullProto.username = "alex";
    nullProto.proof = "abc";
    expect(hasExactStrings(nullProto, loginFields)).toBe(true);

    expect(hasExactStrings(null, loginFields)).toBe(false);
    expect(hasExactStrings("text", loginFields)).toBe(false);
    expect(hasExactStrings([], loginFields)).toBe(false);
    expect(hasExactStrings(new Date(), [])).toBe(false);
    expect(hasExactStrings({}, ["toString"])).toBe(false);

    expect(hasExactStrings({ a: "1", extra: "2" }, ["a", "a"])).toBe(false);

    const nonEnum: Record<string, unknown> = { extra: "2" };
    Object.defineProperty(nonEnum, "a", { value: "1", enumerable: false });
    expect(hasExactStrings(nonEnum, ["a"])).toBe(false);

    expect(hasExactStrings(JSON.parse('{"__proto__":"x","proof":"y"}'), loginFields)).toBe(false);
    expect(hasExactStrings(JSON.parse('{"username":"a","proof":"b","__proto__":"x"}'), loginFields)).toBe(false);
  });
});

describe("response and refusal parsers", () => {
  it("parseServerAnswer", () => {
    expect(parseServerAnswer({ state: "new" })).toEqual({ state: "new" });
    expect(parseServerAnswer({ state: "ready", name: "The House" })).toEqual({ state: "ready", name: "The House" });
    expect(parseServerAnswer({ state: "new", name: "extra" })).toBeUndefined();
    expect(parseServerAnswer({ state: "ready" })).toBeUndefined();
    expect(parseServerAnswer({ state: "other" })).toBeUndefined();
  });

  it("parseSaltAnswer, parseRecoveryAnswer, parseUnlockAnswer, parseCreatedInviteAnswer", () => {
    expect(parseSaltAnswer({ salt: "AAAA" })).toEqual({ salt: "AAAA" });
    expect(parseSaltAnswer({ salt: "AAAA", extra: "x" })).toBeUndefined();

    expect(parseRecoveryAnswer({ recoveryWrappedKeys: "BBBB" })).toEqual({ recoveryWrappedKeys: "BBBB" });
    expect(parseRecoveryAnswer({})).toBeUndefined();

    expect(parseUnlockAnswer({ wrappedKeys: "CCCC" })).toEqual({ wrappedKeys: "CCCC" });
    expect(parseUnlockAnswer({ wrappedKeys: 1 })).toBeUndefined();

    expect(parseCreatedInviteAnswer({ token: "tok", expiresAt: "2026-12-19T00:00:00Z" })).toEqual({
      token: "tok",
      expiresAt: "2026-12-19T00:00:00Z",
    });
    expect(parseCreatedInviteAnswer({ token: "tok" })).toBeUndefined();
  });

  it("parseSessionAnswer and parseLoginAnswer", () => {
    const session = { token: "t", userId: "u", serverName: "S", displayName: "Alex", role: "admin" };
    expect(parseSessionAnswer(session)).toEqual(session);
    expect(parseSessionAnswer({ ...session, role: "user" })).toEqual({ ...session, role: "user" });
    expect(parseSessionAnswer({ ...session, role: "owner" })).toBeUndefined();
    expect(parseSessionAnswer({ ...session, extra: "x" })).toBeUndefined();

    const login = { ...session, wrappedKeys: "WK" };
    expect(parseLoginAnswer(login)).toEqual(login);
    expect(parseLoginAnswer(session)).toBeUndefined();
    expect(parseLoginAnswer({ ...login, role: "guest" })).toBeUndefined();
  });

  it("parseInviteAnswer", () => {
    expect(parseInviteAnswer({ state: "open", serverName: "S", invitedBy: null })).toEqual({
      state: "open",
      serverName: "S",
      invitedBy: null,
    });
    expect(
      parseInviteAnswer({ state: "used", serverName: "S", invitedBy: { username: "alex", displayName: "Alex" } }),
    ).toEqual({
      state: "used",
      serverName: "S",
      invitedBy: { username: "alex", displayName: "Alex" },
    });
    expect(parseInviteAnswer({ state: "bad", serverName: "S", invitedBy: null })).toBeUndefined();
    expect(parseInviteAnswer({ state: "open", serverName: "S", invitedBy: { username: "alex" } })).toBeUndefined();
    expect(parseInviteAnswer({ state: "open", serverName: "S", invitedBy: null, extra: 1 })).toBeUndefined();
  });

  it("parseAvailabilityAnswer", () => {
    expect(parseAvailabilityAnswer({ state: "free" })).toEqual({ state: "free" });
    expect(parseAvailabilityAnswer({ state: "taken" })).toEqual({ state: "taken" });
    expect(parseAvailabilityAnswer({ state: "held", until: "2026-12-19T00:00:00Z" })).toEqual({
      state: "held",
      until: "2026-12-19T00:00:00Z",
    });
    expect(parseAvailabilityAnswer({ state: "held" })).toBeUndefined();
    expect(parseAvailabilityAnswer({ state: "free", until: "2026-12-19T00:00:00Z" })).toBeUndefined();
  });

  it("parseRefusal", () => {
    expect(parseRefusal({ error: "wrong-password", message: "Wrong password" })).toEqual({
      error: "wrong-password",
      message: "Wrong password",
    });
    expect(parseRefusal({ error: "too-many-tries", message: "Wait", retryAfter: 12 })).toEqual({
      error: "too-many-tries",
      message: "Wait",
      retryAfter: 12,
    });
    expect(parseRefusal({ error: "not-a-code", message: "Nope" })).toBeUndefined();
    expect(parseRefusal({ error: "too-many-tries", message: "Wait", retryAfter: -1 })).toBeUndefined();
    expect(parseRefusal({ error: "too-many-tries", message: "Wait", retryAfter: Number.NaN })).toBeUndefined();
    expect(parseRefusal({ error: "too-many-tries", message: "Wait", retryAfter: "12" })).toBeUndefined();
    expect(parseRefusal({ error: "bad-request", message: "Bad", extra: true })).toBeUndefined();
  });
});
