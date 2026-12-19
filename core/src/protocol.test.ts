import { describe, expect, it } from "vitest";
import { encodeBase64 } from "./bytes";
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  hasExactKeys,
  isInviteToken,
  isUsername,
  parseAvailabilityAnswer,
  parseCreatedInviteAnswer,
  parseDisplayNameBody,
  parseInviteAnswer,
  parseJoinBody,
  parseLoginAnswer,
  parseLoginBody,
  parseMembershipAnswer,
  parsePasswordBody,
  parsePeopleAnswer,
  parsePersonalAnswer,
  parseRecordsAnswer,
  parseRecoveryAnswer,
  parseRecoveryBody,
  parseRecoveryKeyBody,
  parseRefusal,
  parseResetBody,
  parseSaltAnswer,
  parseServerAnswer,
  parseServerNameBody,
  parseSessionAnswer,
  parseSetupBody,
  parseSetupCodeBody,
  parseSpaceEvent,
  parseSpacesAnswer,
  parseUnlockAnswer,
  parseUnlockBody,
} from "./protocol";

describe("protocol constants", () => {
  it("uses protocol version 3 after adding signed comment erasure headers", () => {
    expect(PROTOCOL_VERSION).toBe(3);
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

describe("request body parsers", () => {
  const newUserFields = [
    "username",
    "displayName",
    "salt",
    "proof",
    "wrappedKeys",
    "recoveryProof",
    "recoveryWrappedKeys",
    "encryptionKey",
    "signingKey",
  ];
  const schemas: readonly (readonly [string, (json: unknown) => unknown, readonly string[]])[] = [
    ["parseSetupBody", parseSetupBody, ["setupCode", "serverName", ...newUserFields]],
    ["parseSetupCodeBody", parseSetupCodeBody, ["setupCode"]],
    ["parseLoginBody", parseLoginBody, ["username", "proof"]],
    ["parseRecoveryBody", parseRecoveryBody, ["username", "recoveryProof"]],
    ["parseResetBody", parseResetBody, ["username", "recoveryProof", "proof", "wrappedKeys"]],
    ["parseJoinBody", parseJoinBody, ["token", ...newUserFields]],
    ["parseUnlockBody", parseUnlockBody, ["proof"]],
    ["parsePasswordBody", parsePasswordBody, ["proof", "newProof", "wrappedKeys"]],
    ["parseRecoveryKeyBody", parseRecoveryKeyBody, ["proof", "recoveryProof", "recoveryWrappedKeys"]],
    ["parseDisplayNameBody", parseDisplayNameBody, ["displayName"]],
    ["parseServerNameBody", parseServerNameBody, ["name"]],
  ];

  it.each(schemas)("validates exact string payloads for %s", (_, parse, fieldList) => {
    const valid = Object.fromEntries(fieldList.map((field) => [field, `val-${field}`]));
    expect(parse(valid)).toEqual(valid);

    const extra = { ...valid, unexpected: "x" };
    expect(parse(extra)).toBeUndefined();

    const first = fieldList[0];
    if (first !== undefined) {
      const missing = { ...valid };
      delete missing[first];
      expect(parse(missing)).toBeUndefined();

      const nonString: Record<string, unknown> = { ...valid, [first]: 42 };
      expect(parse(nonString)).toBeUndefined();

      expect(parse({ ...valid, [first]: "a\u0000b" })).toBeUndefined();
    }
  });

  it("accepts null-prototype objects; rejects non-plain, inherited, duplicate, non-enumerable, __proto__ input", () => {
    const nullProto: Record<string, unknown> = Object.create(null);
    nullProto.username = "alex";
    nullProto.proof = "abc";
    expect(parseLoginBody(nullProto)).toEqual({ username: "alex", proof: "abc" });

    expect(parseLoginBody(null)).toBeUndefined();
    expect(parseLoginBody("text")).toBeUndefined();
    expect(parseLoginBody([])).toBeUndefined();
    expect(hasExactKeys(new Date(), [])).toBe(false);
    expect(hasExactKeys({}, ["toString"])).toBe(false);
    expect(hasExactKeys({ a: "1", extra: "2" }, ["a", "a"])).toBe(false);

    const nonEnum: Record<string, unknown> = { extra: "2" };
    Object.defineProperty(nonEnum, "a", { value: "1", enumerable: false });
    expect(hasExactKeys(nonEnum, ["a"])).toBe(false);

    expect(parseLoginBody(JSON.parse('{"__proto__":"x","proof":"y"}'))).toBeUndefined();
    expect(parseLoginBody(JSON.parse('{"username":"a","proof":"b","__proto__":"x"}'))).toBeUndefined();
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
    expect(parseRefusal({ error: "not-a-member", message: "No" })).toEqual({ error: "not-a-member", message: "No" });
    expect(parseRefusal({ error: "read-only", message: "No" })).toEqual({ error: "read-only", message: "No" });
    expect(parseRefusal({ error: "old-key", message: "No" })).toEqual({ error: "old-key", message: "No" });
  });

  it("parsePeopleAnswer and parseMembershipAnswer", () => {
    const id = "33333333-3333-4333-8333-333333333333";
    const person = {
      id,
      username: "sam",
      displayName: "Sam",
      role: "user",
      disabled: false,
      signingKey: encodeBase64(new Uint8Array(32).fill(1)),
      encryptionKey: encodeBase64(new Uint8Array(32).fill(2)),
    };
    const people = {
      state: "user",
      serverName: "Home",
      users: [person],
      deleted: [{ username: "kim", displayName: "Kim", until: "2026-12-19T00:00:00Z" }],
      invites: [
        { token: "Ab-_09", expiresAt: "2026-12-20T00:00:00Z", createdBy: { username: "ada", displayName: "Ada" } },
      ],
    };
    const invite = people.invites[0];
    expect(parsePeopleAnswer(people)).toEqual(people);
    expect(parsePeopleAnswer({ ...people, invites: [] })).toEqual({ ...people, invites: [] });
    expect(parsePeopleAnswer({ state: "deleted", until: "2026-12-19T00:00:00Z" })).toEqual({
      state: "deleted",
      until: "2026-12-19T00:00:00Z",
    });
    expect(parsePeopleAnswer({ ...people, users: [{ ...person, role: "owner" }] })).toBeUndefined();
    expect(parsePeopleAnswer({ ...people, users: [{ ...person, id: "sam" }] })).toBeUndefined();
    expect(parsePeopleAnswer({ ...people, users: [{ ...person, disabled: "no" }] })).toBeUndefined();
    expect(parsePeopleAnswer({ ...people, deleted: [{ username: "kim" }] })).toBeUndefined();
    // A grant names a User by these keys, so each must be a 32-byte base64 key.
    const short = encodeBase64(new Uint8Array(31));
    for (const bad of [short, "not base64!", "", 7]) {
      expect(parsePeopleAnswer({ ...people, users: [{ ...person, signingKey: bad }] })).toBeUndefined();
      expect(parsePeopleAnswer({ ...people, users: [{ ...person, encryptionKey: bad }] })).toBeUndefined();
    }
    expect(parsePeopleAnswer({ ...people, state: "admin" })).toBeUndefined();
    const { state, serverName, users, deleted } = people;
    expect(parsePeopleAnswer({ state, serverName, users, deleted })).toBeUndefined();
    for (const bad of [
      { ...invite, token: "not a token" },
      { ...invite, token: 7 },
      { ...invite, expiresAt: null },
      { ...invite, createdBy: null },
      { ...invite, createdBy: { username: "ada" } },
      { ...invite, createdBy: { username: "ada", displayName: "Ada", role: "admin" } },
      { ...invite, extra: true },
    ]) {
      expect(parsePeopleAnswer({ ...people, invites: [bad] })).toBeUndefined();
    }
    expect(parsePeopleAnswer({ ...people, invites: {} })).toBeUndefined();

    expect(parseMembershipAnswer({ numbers: [2, 3] })).toEqual({ numbers: [2, 3] });
    expect(parseMembershipAnswer({ numbers: [0] })).toBeUndefined();
    expect(parseMembershipAnswer({ numbers: [1], extra: true })).toBeUndefined();
  });

  it("parseSpacesAnswer, parsePersonalAnswer, and parseRecordsAnswer", () => {
    const history = "11111111-1111-4111-8111-111111111111";
    const spaceId = "22222222-2222-4222-8222-222222222222";
    const userId = "33333333-3333-4333-8333-333333333333";

    const spaces = {
      serverName: "Home",
      history,
      spaces: [{ id: spaceId, latest: 3, members: [userId] }],
      lost: [{ id: spaceId, reason: "left" }],
      deletedUntil: null,
    };
    expect(parseSpacesAnswer(spaces)).toEqual(spaces);
    expect(parseSpacesAnswer({ ...spaces, deletedUntil: "2026-12-19T00:00:00Z" })).toEqual({
      ...spaces,
      deletedUntil: "2026-12-19T00:00:00Z",
    });
    expect(parseSpacesAnswer({ ...spaces, history: "not-a-uuid" })).toBeUndefined();
    const summary = { id: spaceId, latest: 1, members: [userId] };
    expect(parseSpacesAnswer({ ...spaces, spaces: [{ ...summary, latest: -1 }] })).toBeUndefined();
    expect(parseSpacesAnswer({ ...spaces, spaces: [{ ...summary, members: ["bad"] }] })).toBeUndefined();
    expect(parseSpacesAnswer({ ...spaces, spaces: [{ ...summary, extra: true }] })).toBeUndefined();
    expect(parseSpacesAnswer({ ...spaces, lost: [{ id: spaceId, reason: "gone" }] })).toBeUndefined();
    expect(parseSpacesAnswer({ ...spaces, lost: undefined })).toBeUndefined();

    expect(parsePersonalAnswer({ space: spaceId })).toEqual({ space: spaceId });
    expect(parsePersonalAnswer({ space: "not-a-uuid" })).toBeUndefined();

    expect(parseRecordsAnswer({ numbers: [1, 2], checkpoints: ["tree"] })).toEqual({
      numbers: [1, 2],
      checkpoints: ["tree"],
    });
    expect(parseRecordsAnswer({ numbers: [0], checkpoints: [] })).toBeUndefined();
    expect(parseRecordsAnswer({ numbers: [1], checkpoints: [""] })).toBeUndefined();

    expect(parseSpaceEvent({ space: spaceId, latest: 5 })).toEqual({ space: spaceId, latest: 5 });
    expect(parseSpaceEvent({ space: spaceId, latest: 5, members: true })).toEqual({
      space: spaceId,
      latest: 5,
      members: true,
    });
    expect(parseSpaceEvent({ space: spaceId, latest: 5, members: false })).toBeUndefined();
    expect(parseSpaceEvent({ space: "bad", latest: 5 })).toBeUndefined();
    expect(parseSpaceEvent({ space: spaceId, latest: -1 })).toBeUndefined();
  });
});
