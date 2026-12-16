import sodium from "libsodium-wrappers-sumo";
import { describe, expect, it } from "vitest";
import { concat, decodeUtf8, encodeBase64, encodeUtf8 } from "./bytes";
import {
  applyEntry,
  entryToWire,
  numberedEntryToWire,
  openKeys,
  parseEntry,
  parseNumberedEntry,
  readEntry,
  writeEntry,
  writeOpenEntry,
  writersOf,
  type AppliedEntry,
  type AppliedMembership,
  type EntryKey,
  type KnownKeys,
  type MemberRole,
  type MemberUser,
  type Membership,
  type MembershipChange,
  type UnverifiedMembershipEntry,
} from "./membership";
import { openRecord, sealRecord, treeDocument, type RecordHeader } from "./record";
import { sealedPreviousKeyLength, wrapSpaceKey, wrappedSpaceKeyLength, type SpaceKey } from "./space-keys";
import { newUserKeys, type UserKeys } from "./user-keys";

await sodium.ready;

type User = { id: string; username: string; keys: UserKeys };
type LaterChange = Exclude<MembershipChange, { type: "open" }>;
type Body = Record<string, unknown>;
type KeyBody = { number: number; wrapped: Record<string, string>; previous: string | null };

/** A verified log and every Space key its writers made, by number. */
type Chain = { log: AppliedEntry[]; keys: Map<number, SpaceKey> };

const alex: User = { id: "4fa07d3c-6d4e-4a5c-b1af-7e6d5c4b3a2f", username: "alex", keys: await newUserKeys() };
const sam: User = { id: "5ab18e4d-7e5f-4b6d-82b0-8f7e6d5c4b3a", username: "sam", keys: await newUserKeys() };
const kim: User = { id: "6bc29f5e-8f60-4c7e-93c1-908f7e6d5c4b", username: "kim", keys: await newUserKeys() };
const bob: User = { id: "7cd3a06f-9071-4d8f-a4d2-a19f8e7d6c5b", username: "bob", keys: await newUserKeys() };
const users = [alex, sam, kim, bob];
const spaceId = "0b6c3f9e-2f0a-4c1e-9d6b-3a2f1e0d9c8b";
const otherSpaceId = "1c7d4a0f-3a1b-4d2f-8e7c-4b3a2f1e0d9c";

const dummyWrapped = encodeBase64(new Uint8Array(wrappedSpaceKeyLength));
const dummyPrevious = encodeBase64(new Uint8Array(sealedPreviousKeyLength));

const knownKeys: KnownKeys = (userId) => {
  const user = users.find((candidate) => candidate.id === userId);
  return user && { signing: user.keys.signing.publicKey, encryption: user.keys.encryption.publicKey };
};

function userOf({ id, username, keys }: User): MemberUser {
  return { id, username, signing: keys.signing.publicKey, encryption: keys.encryption.publicKey };
}

function userJson(user: User): Body {
  const { id, username, signing, encryption } = userOf(user);
  return { id, username, signing: encodeBase64(signing), encryption: encodeBase64(encryption) };
}

function grant(user: User, role: MemberRole): LaterChange {
  return { type: "grant", member: userOf(user), role };
}

function verified(result: AppliedMembership): AppliedEntry {
  if (!result.ok) throw new Error(`Refused: ${result.reason}`);
  return result;
}

function head(chain: Chain): Membership {
  const last = chain.log.at(-1);
  if (last === undefined) throw new Error("Empty log");
  return last.membership;
}

function currentKey(chain: Chain): SpaceKey {
  const key = chain.keys.get(head(chain).key);
  if (key === undefined) throw new Error("Missing current key");
  return key;
}

async function opened(): Promise<Chain> {
  const { entry, key } = await writeOpenEntry(spaceId, alex);
  return { log: [verified(await applyEntry(spaceId, undefined, entry, knownKeys))], keys: new Map([[1, key]]) };
}

/** Writes `change` as `by` on the chain's head, applies it, and returns the longer chain. */
async function append(chain: Chain, change: LaterChange, by: User = alex): Promise<Chain> {
  const membership = head(chain);
  const { entry, key } = await writeEntry(membership, change, by.keys, currentKey(chain));
  const step = verified(await applyEntry(spaceId, membership, entry, knownKeys));
  return { log: [...chain.log, step], keys: new Map(chain.keys).set(step.membership.key, key) };
}

/** Writes `change` against a doctored copy of the head, yielding an entry the real head should refuse. */
async function writeAgainst(
  chain: Chain,
  doctored: Partial<Membership>,
  change: LaterChange,
  by: User = alex,
): Promise<UnverifiedMembershipEntry> {
  return (await writeEntry({ ...head(chain), ...doctored }, change, by.keys, currentKey(chain))).entry;
}

async function write(chain: Chain, change: LaterChange, by: User = alex): Promise<UnverifiedMembershipEntry> {
  return (await writeEntry(head(chain), change, by.keys, currentKey(chain))).entry;
}

async function verdict(chain: Chain, entry: UnverifiedMembershipEntry, known: KnownKeys = knownKeys) {
  const applied = await applyEntry(spaceId, head(chain), entry, known);
  return applied.ok ? "ok" : applied.reason;
}

async function signBody(body: Body, by: User): Promise<UnverifiedMembershipEntry> {
  const bytes = encodeUtf8(JSON.stringify(body));
  const payload = concat(encodeUtf8("jukpo membership\0"), bytes);
  const parsed = await readEntry(bytes, sodium.crypto_sign_detached(payload, by.keys.signing.privateKey));
  if (parsed === undefined) throw new Error("Expected a parseable entry");
  return parsed;
}

/** Re-signs an entry's wire body as `by` after replacing its top-level `overrides`. */
async function resign(entry: UnverifiedMembershipEntry, overrides: Body = {}, by: User = alex) {
  const body: Body = JSON.parse(decodeUtf8(entry.bytes) ?? "");
  return signBody({ ...body, ...overrides }, by);
}

function keyBody(key: EntryKey | null): KeyBody {
  if (key === null) throw new Error("Expected an entry key");
  const wrapped = Object.fromEntries([...key.wrapped].map(([id, bytes]) => [id, encodeBase64(bytes)]));
  return { number: key.number, wrapped, previous: key.previous && encodeBase64(key.previous) };
}

function without(wrapped: Record<string, string>, user: User): Record<string, string> {
  return Object.fromEntries(Object.entries(wrapped).filter(([id]) => id !== user.id));
}

function rosterOf(membership: Membership) {
  const name = (id: string | null) => users.find((user) => user.id === id)?.username ?? null;
  return {
    owner: membership.owner.username,
    members: membership.members.map((member) => `${member.username}:${member.role}`),
    successor: name(membership.successor),
    key: membership.key,
    rekeyOwed: membership.rekeyOwed,
  };
}

function keysNumbered(chain: Chain, numbers: number[]): Map<number, SpaceKey> {
  return new Map([...chain.keys].filter(([number]) => numbers.includes(number)));
}

/** Open, two grants, a role change, a third grant, a removal, a hand-over with its rekey, and a take-over. */
async function lifecycle(): Promise<Chain> {
  let chain = await opened();
  chain = await append(chain, grant(sam, "reader"));
  chain = await append(chain, grant(kim, "editor"));
  chain = await append(chain, { type: "role", user: sam.id, role: "editor" });
  chain = await append(chain, grant(bob, "reader"));
  chain = await append(chain, { type: "remove", user: kim.id });
  chain = await append(chain, { type: "hand-over", to: sam.id });
  chain = await append(chain, { type: "rekey" }, sam);
  return append(chain, { type: "take-over" }, bob);
}

/** Alex owns the Space with Sam as an Editor and Kim as a Reader, all at key 1. */
const team = await append(await append(await opened(), grant(sam, "editor")), grant(kim, "reader"));

describe("membership lifecycle", () => {
  it("writes and verifies every change type, tracking the Owner, Members, successor, key, and owed rekey", async () => {
    const { log } = await lifecycle();
    expect(
      log.map(({ entry, signer, membership }) => [entry.change.type, signer.username, rosterOf(membership)]),
    ).toEqual([
      ["open", "alex", { owner: "alex", members: [], successor: null, key: 1, rekeyOwed: false }],
      ["grant", "alex", { owner: "alex", members: ["sam:reader"], successor: "sam", key: 1, rekeyOwed: false }],
      [
        "grant",
        "alex",
        { owner: "alex", members: ["sam:reader", "kim:editor"], successor: "kim", key: 1, rekeyOwed: false },
      ],
      [
        "role",
        "alex",
        { owner: "alex", members: ["sam:editor", "kim:editor"], successor: "sam", key: 1, rekeyOwed: false },
      ],
      [
        "grant",
        "alex",
        {
          owner: "alex",
          members: ["sam:editor", "kim:editor", "bob:reader"],
          successor: "sam",
          key: 1,
          rekeyOwed: false,
        },
      ],
      [
        "remove",
        "alex",
        { owner: "alex", members: ["sam:editor", "bob:reader"], successor: "sam", key: 2, rekeyOwed: false },
      ],
      ["hand-over", "alex", { owner: "sam", members: ["bob:reader"], successor: "bob", key: 2, rekeyOwed: true }],
      ["rekey", "sam", { owner: "sam", members: ["bob:reader"], successor: "bob", key: 3, rekeyOwed: false }],
      ["take-over", "bob", { owner: "bob", members: [], successor: null, key: 4, rekeyOwed: false }],
    ]);
  });

  it("opens each User's keys from the log: none made after they left, and all made while they stayed", async () => {
    const chain = await lifecycle();
    expect(await openKeys(spaceId, chain.log, alex)).toEqual(keysNumbered(chain, [1, 2]));
    expect(await openKeys(spaceId, chain.log, kim)).toEqual(keysNumbered(chain, [1]));
    expect(await openKeys(spaceId, chain.log, sam)).toEqual(keysNumbered(chain, [1, 2, 3]));
    expect(await openKeys(spaceId, chain.log, bob)).toEqual(chain.keys);
  });

  it("stores a promoted Owner without a role", async () => {
    const chain = await append(team, { type: "hand-over", to: sam.id });
    expect(head(chain).owner).toEqual(userOf(sam));
    expect(chain.log.at(-1)?.signer).toEqual(userOf(alex));
  });
});

describe("membership refusals", () => {
  it("refuses a forged signature and changes signed by anyone but the Owner", async () => {
    const rekey = await write(team, { type: "rekey" });
    const flipped = rekey.signature.slice();
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    const forged = await readEntry(rekey.bytes, flipped);
    if (forged === undefined) throw new Error("Expected a parseable entry");

    expect(await verdict(team, forged)).toBe("bad-signature");
    expect(await verdict(team, await resign(rekey, {}, sam))).toBe("bad-signature");
    expect(await verdict(team, rekey)).toBe("ok");
  });

  it("refuses a take-over signed by anyone but the successor, or with no successor at all", async () => {
    const takeOver = await write(team, { type: "take-over" }, sam);
    expect(await verdict(team, await resign(takeOver, {}, alex))).toBe("bad-signature");
    expect(await verdict(team, await resign(takeOver, {}, kim))).toBe("bad-signature");
    expect(await verdict(team, takeOver)).toBe("ok");

    const alone = await opened();
    const asSuccessor = { members: [{ ...userOf(sam), role: "editor" as const }], successor: sam.id };
    await expect(write(alone, { type: "take-over" }, sam)).rejects.toThrow(RangeError);
    const orphaned = await writeAgainst(alone, asSuccessor, { type: "take-over" }, sam);
    expect(await verdict(alone, orphaned)).toBe("not-allowed");
  });

  it("refuses entries that skip or branch from the head", async () => {
    const first = await write(team, grant(bob, "reader"));
    const rival = await write(team, { type: "rekey" });
    const after = verified(await applyEntry(spaceId, head(team), first, knownKeys));
    expect(await applyEntry(spaceId, after.membership, rival, knownKeys)).toEqual({
      ok: false,
      reason: "out-of-order",
    });
    expect(await verdict(team, await resign(first, { previous: "a".repeat(64) }))).toBe("out-of-order");
    expect(await applyEntry(spaceId, undefined, await resign(first, { previous: null }), knownKeys)).toEqual({
      ok: false,
      reason: "not-allowed",
    });
  });

  it("refuses an entry for another Space", async () => {
    const entry = await write(team, { type: "rekey" });
    expect(await applyEntry(otherSpaceId, head(team), entry, knownKeys)).toEqual({
      ok: false,
      reason: "another-space",
    });
  });

  it("refuses a granted Member whose keys are not pinned or do not match the pin", async () => {
    const entry = await write(team, grant(bob, "editor"));
    expect(entry.newcomer).toEqual(userOf(bob));
    expect((await write(team, { type: "rekey" })).newcomer).toBeNull();

    const unknown: KnownKeys = (id) => (id === bob.id ? undefined : knownKeys(id));
    const mismatched: KnownKeys = (id) =>
      id === bob.id
        ? { signing: bob.keys.signing.publicKey, encryption: kim.keys.encryption.publicKey }
        : knownKeys(id);
    expect(await verdict(team, entry, unknown)).toBe("untrusted-user");
    expect(await verdict(team, entry, mismatched)).toBe("untrusted-user");
  });

  it("refuses a grant, role change, or hand-over while a rekey is owed, until a rotation pays it", async () => {
    const handed = await append(team, { type: "hand-over", to: sam.id });
    const changes: LaterChange[] = [
      grant(bob, "reader"),
      { type: "role", user: kim.id, role: "editor" },
      { type: "hand-over", to: kim.id },
    ];
    for (const change of changes) {
      await expect(write(handed, change, sam)).rejects.toThrow(RangeError);
      expect(await verdict(handed, await writeAgainst(handed, { rekeyOwed: false }, change, sam))).toBe("not-allowed");
    }
    expect(head(await append(handed, { type: "remove", user: kim.id }, sam)).rekeyOwed).toBe(false);
    expect(head(await append(handed, { type: "rekey" }, sam)).rekeyOwed).toBe(false);
  });

  it.each<[string, Partial<Membership>, LaterChange]>([
    ["granting an existing Member", { members: [{ ...userOf(kim), role: "reader" }] }, grant(sam, "reader")],
    ["removing a non-Member", { members: [{ ...userOf(bob), role: "reader" }] }, { type: "remove", user: bob.id }],
    [
      "changing a non-Member's role",
      { members: [{ ...userOf(bob), role: "reader" }] },
      { type: "role", user: bob.id, role: "editor" },
    ],
    [
      "setting a role a Member already has",
      { members: [{ ...userOf(sam), role: "reader" }] },
      { type: "role", user: sam.id, role: "editor" },
    ],
    [
      "handing over to a non-Member",
      { members: [{ ...userOf(bob), role: "reader" }] },
      { type: "hand-over", to: bob.id },
    ],
  ])("refuses %s", async (_, doctored, change) => {
    await expect(write(team, change)).rejects.toThrow(RangeError);
    expect(await verdict(team, await writeAgainst(team, doctored, change))).toBe("not-allowed");
  });

  it("refuses granting the Owner", async () => {
    await expect(write(team, grant(alex, "editor"))).rejects.toThrow(RangeError);
    const entry = await write(team, grant(bob, "editor"));
    const key = { ...keyBody(entry.key), wrapped: { [alex.id]: dummyWrapped } };
    const change = { type: "grant", member: userJson(alex), role: "editor" };
    expect(await verdict(team, await resign(entry, { change, key }))).toBe("not-allowed");
  });

  it("refuses changes signed with keys other than the required signer's", async () => {
    await expect(write(team, { type: "rekey" }, sam)).rejects.toThrow(RangeError);
    await expect(write(team, { type: "take-over" }, kim)).rejects.toThrow(RangeError);
    await expect(write(team, { type: "take-over" }, alex)).rejects.toThrow(RangeError);
  });

  it.each<[string, LaterChange, (key: KeyBody) => KeyBody | null]>([
    ["grant missing its newcomer's wrap", grant(bob, "reader"), (key) => ({ ...key, wrapped: {} })],
    [
      "grant wrapped for an extra Member",
      grant(bob, "reader"),
      (key) => ({ ...key, wrapped: { ...key.wrapped, [sam.id]: dummyWrapped } }),
    ],
    ["grant under a new key number", grant(bob, "reader"), (key) => ({ ...key, number: 2 })],
    ["grant sealing a previous key", grant(bob, "reader"), (key) => ({ ...key, previous: dummyPrevious })],
    ["grant without a key", grant(bob, "reader"), () => null],
    [
      "removal missing a remaining Member's wrap",
      { type: "remove", user: kim.id },
      (key) => ({ ...key, wrapped: without(key.wrapped, sam) }),
    ],
    [
      "removal still wrapped for the removed Member",
      { type: "remove", user: kim.id },
      (key) => ({ ...key, wrapped: { ...key.wrapped, [kim.id]: dummyWrapped } }),
    ],
    ["removal skipping a key number", { type: "remove", user: kim.id }, (key) => ({ ...key, number: 3 })],
    ["removal reusing the current key number", { type: "remove", user: kim.id }, (key) => ({ ...key, number: 1 })],
    [
      "removal without the previous key sealed",
      { type: "remove", user: kim.id },
      (key) => ({ ...key, previous: null }),
    ],
    ["removal without a key", { type: "remove", user: kim.id }, () => null],
    ["rekey missing the Owner's wrap", { type: "rekey" }, (key) => ({ ...key, wrapped: without(key.wrapped, alex) })],
  ])("refuses a %s", async (_, change, edit) => {
    const entry = await write(team, change);
    expect(await verdict(team, entry)).toBe("ok");
    const edited = edit(keyBody(entry.key));
    const key = edited && { ...edited, wrapped: Object.fromEntries(Object.entries(edited.wrapped).sort()) };
    expect(await verdict(team, await resign(entry, { key }))).toBe("not-allowed");
  });

  it("refuses a take-over whose new key reaches the outgoing Owner or is not wrapped by the Successor", async () => {
    const takeOver = await write(team, { type: "take-over" }, sam);
    expect(await verdict(team, takeOver)).toBe("ok");
    const key = keyBody(takeOver.key);
    expect(Object.keys(key.wrapped).sort()).toEqual([sam.id, kim.id].sort());

    const name = { space: spaceId, number: 2 };
    const ownerWrap = await wrapSpaceKey(currentKey(team), name, alex.keys.encryption.publicKey, sam.keys.signing);
    const byOldOwner = await wrapSpaceKey(currentKey(team), name, kim.keys.encryption.publicKey, alex.keys.signing);
    const edits = [
      { ...key.wrapped, [alex.id]: encodeBase64(ownerWrap) },
      without(key.wrapped, kim),
      { ...key.wrapped, [kim.id]: encodeBase64(byOldOwner) },
    ];
    for (const wrapped of edits) {
      const sorted = Object.fromEntries(Object.entries(wrapped).sort());
      expect(await verdict(team, await resign(takeOver, { key: { ...key, wrapped: sorted } }, sam))).toBe(
        "not-allowed",
      );
    }
  });

  it("refuses a role change or hand-over that carries a key", async () => {
    const key = { number: 1, wrapped: { [sam.id]: dummyWrapped }, previous: null };
    for (const change of [
      { type: "role", user: sam.id, role: "reader" },
      { type: "hand-over", to: sam.id },
    ] as const) {
      const entry = await write(team, change);
      expect(await verdict(team, entry)).toBe("ok");
      expect(await verdict(team, await resign(entry, { key }))).toBe("not-allowed");
    }
  });

  it("accepts only the longest-standing Editor, else Reader, as successor, and null with no Members", async () => {
    const rekey = await write(team, { type: "rekey" });
    expect(rekey.successor).toBe(sam.id);
    expect(await verdict(team, await resign(rekey, { successor: kim.id }))).toBe("not-allowed");
    expect(await verdict(team, await resign(rekey, { successor: bob.id }))).toBe("not-allowed");
    expect(await verdict(team, await resign(rekey, { successor: alex.id }))).toBe("not-allowed");
    expect(await verdict(team, await resign(rekey, { successor: null }))).toBe("not-allowed");

    const alone = await opened();
    expect(await verdict(alone, await resign(await write(alone, { type: "rekey" }), { successor: sam.id }))).toBe(
      "not-allowed",
    );
    const lastLeaves = await append(team, { type: "remove", user: kim.id });
    const removal = await write(lastLeaves, { type: "remove", user: sam.id });
    expect(await verdict(lastLeaves, removal)).toBe("ok");
    expect(await verdict(lastLeaves, await resign(removal, { successor: sam.id }))).toBe("not-allowed");
  });
});

describe("openKeys", () => {
  it("opens every older key for a new Member through the sealed chain", async () => {
    let chain = await opened();
    chain = await append(chain, { type: "rekey" });
    chain = await append(chain, { type: "rekey" });
    chain = await append(chain, grant(sam, "reader"));
    expect(chain.keys.size).toBe(3);
    expect(await openKeys(spaceId, chain.log, sam)).toEqual(chain.keys);
  });

  it("opens no key made after a Member's removal", async () => {
    let chain = await append(team, { type: "remove", user: kim.id });
    chain = await append(chain, { type: "rekey" });
    expect(await openKeys(spaceId, chain.log, kim)).toEqual(keysNumbered(chain, [1]));
    expect(await openKeys(spaceId, chain.log, sam)).toEqual(chain.keys);
  });

  it("refuses a wrap addressed to someone else, for another key, or signed by anyone but the signer", async () => {
    const chain = await opened();
    const entry = await write(chain, grant(sam, "reader"));
    const name = { space: spaceId, number: 1 };
    const wraps = [
      await wrapSpaceKey(currentKey(chain), name, kim.keys.encryption.publicKey, alex.keys.signing),
      await wrapSpaceKey(currentKey(chain), name, sam.keys.encryption.publicKey, kim.keys.signing),
      await wrapSpaceKey(currentKey(chain), { ...name, number: 2 }, sam.keys.encryption.publicKey, alex.keys.signing),
      new Uint8Array(wrappedSpaceKeyLength),
    ];
    for (const wrap of wraps) {
      const key = { ...keyBody(entry.key), wrapped: { [sam.id]: encodeBase64(wrap) } };
      expect(await verdict(chain, await resign(entry, { key }))).toBe("not-allowed");
    }
    expect(await openKeys(spaceId, (await append(chain, grant(sam, "reader"))).log, sam)).toEqual(chain.keys);
  });

  it("opens no key from a rotation that failed verification", async () => {
    const asOwner = { owner: userOf(sam), members: [{ ...userOf(alex), role: "editor" as const }], successor: alex.id };
    const forged = await writeAgainst(team, asOwner, { type: "rekey" }, sam);
    expect(forged.key?.previous).not.toBeNull();
    expect(await verdict(team, forged)).toBe("bad-signature");
    expect(await openKeys(spaceId, team.log, sam)).toEqual(keysNumbered(team, [1]));
  });
});

describe("writersOf", () => {
  const signing = (user: User) => user.keys.signing.publicKey;
  /** The writer lookup for `chain` with its entries numbered 10, 20, 30, and so on, leaving room for records. */
  const writers = (chain: Chain) =>
    writersOf(chain.log.map((applied, index) => ({ ...applied, number: 10 * index + 10 })));
  /** The Space log number of a record written right after the chain's `entries`-th entry. */
  const after = (entries: number) => 10 * entries + 5;

  it("gives a re-granted Member every key, and authorship only from their re-grant on", async () => {
    const removed = await append(team, { type: "remove", user: kim.id });
    const back = await append(removed, grant(kim, "editor"));
    expect(await openKeys(spaceId, back.log, kim)).toEqual(keysNumbered(back, [1, 2]));
    expect(writers(back)(kim.id, 2, after(4))).toBeUndefined();
    expect(writers(back)(kim.id, 1, after(5))).toBeUndefined();
    expect(writers(back)(kim.id, 2, after(5))).toEqual(signing(kim));
  });

  it("admits a removed Editor's records numbered before the removal, and none numbered after it", async () => {
    const chain = await append(team, { type: "remove", user: sam.id });
    expect(writers(chain)(sam.id, 1, after(3))).toEqual(signing(sam));
    expect(writers(chain)(sam.id, 1, after(4))).toBeUndefined();
    expect(writers(chain)(sam.id, 2, after(4))).toBeUndefined();

    const reader = { space: spaceId, key: (number: number) => chain.keys.get(number), writer: writers(chain) };
    const key = chain.keys.get(1);
    if (key === undefined) throw new Error("Missing key");
    const header: RecordHeader = {
      space: spaceId,
      kind: "change",
      document: treeDocument,
      id: kim.id,
      key: 1,
      author: sam.id,
      read: 1,
    };
    const sealed = await sealRecord(header, Uint8Array.of(7), key, sam.keys.signing);
    const record = (number: number) => openRecord({ ...sealed, number, at: 1_000 }, reader);
    expect(await record(after(3))).toEqual({ ok: true, content: Uint8Array.of(7) });
    expect(await record(after(4))).toEqual({ ok: false, reason: "not-a-writer" });
  });

  it("admits an Editor demoted to Reader only before the demotion, even under the key they still hold", async () => {
    const chain = await append(team, { type: "role", user: sam.id, role: "reader" });
    expect(writers(chain)(sam.id, 1, after(3))).toEqual(signing(sam));
    expect(writers(chain)(sam.id, 1, after(4))).toBeUndefined();
  });

  it("never admits a Reader, a record under a key no longer current, or one numbered before the log", async () => {
    const chain = await append(team, { type: "rekey" });
    expect(writers(chain)(kim.id, 1, after(3))).toBeUndefined();
    expect(writers(chain)(bob.id, 1, after(3))).toBeUndefined();
    expect(writers(chain)(sam.id, 1, after(4))).toBeUndefined();
    expect(writers(chain)(sam.id, 2, after(4))).toEqual(signing(sam));
    expect(writers(chain)(sam.id, 2, after(3))).toBeUndefined();
    expect(writers(chain)(alex.id, 1, 10)).toBeUndefined();
  });

  it("admits an Owner only until they hand the Space over, and the new Owner from then on", async () => {
    let chain = await append(team, { type: "hand-over", to: sam.id });
    chain = await append(chain, { type: "rekey" }, sam);
    expect(writers(chain)(alex.id, 1, after(3))).toEqual(signing(alex));
    expect(writers(chain)(alex.id, 1, after(4))).toBeUndefined();
    expect(writers(chain)(sam.id, 1, after(4))).toEqual(signing(sam));
    expect(writers(chain)(sam.id, 2, after(5))).toEqual(signing(sam));
    expect(writers(chain)(sam.id, 3, after(5))).toBeUndefined();
  });
});

describe("wire format", () => {
  it("round-trips every change type through wire JSON and replays it identically", async () => {
    const { log } = await lifecycle();
    expect(new Set(log.map((step) => step.entry.change.type)).size).toBe(7);
    for (const [index, step] of log.entries()) {
      const parsed = await parseEntry(JSON.parse(JSON.stringify(entryToWire(step.entry))));
      if (parsed === undefined) throw new Error(`Expected ${step.entry.change.type} to parse`);
      expect(parsed.change).toEqual(step.entry.change);
      const replayed = verified(await applyEntry(spaceId, log[index - 1]?.membership, parsed, knownKeys));
      expect(replayed.membership).toEqual(step.membership);
    }
  });

  it.each<[string, Body]>([
    ["an unknown change type", { type: "leave", user: sam.id }],
    ["an extra change field", { type: "rekey", user: sam.id }],
    ["a missing change field", { type: "remove" }],
    ["an unknown role", { type: "role", user: sam.id, role: "owner" }],
    ["a malformed User ID", { type: "remove", user: "not-a-uuid" }],
    ["a malformed hand-over target", { type: "hand-over", to: "SAM" }],
    ["a grant without a role", { type: "grant", member: userJson(sam) }],
    ["a grant with a malformed member", { type: "grant", member: { ...userJson(sam), signing: "" }, role: "editor" }],
  ])("refuses to parse %s", async (_, change) => {
    const parse = (candidate: Body) => {
      const body = {
        format: 1,
        space: spaceId,
        previous: "a".repeat(64),
        change: candidate,
        successor: null,
        key: null,
      };
      return readEntry(encodeUtf8(JSON.stringify(body)), new Uint8Array(64));
    };
    expect(await parse({ type: "rekey" })).toBeDefined();
    expect(await parse(change)).toBeUndefined();
  });

  it("round-trips numbered entries and rejects malformed JSON, key lengths, or bytes", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    const wire = entryToWire(entry);
    expect(await parseEntry(JSON.parse(JSON.stringify(wire)))).toEqual(entry);

    const numbered = { ...entry, number: 1 };
    const numberedWire = numberedEntryToWire(numbered);
    expect(await parseNumberedEntry(JSON.parse(JSON.stringify(numberedWire)))).toEqual(numbered);

    expect(await parseEntry({ ...wire, extra: 1 })).toBeUndefined();
    expect(await parseEntry({ entry: "not-base64!", signature: wire.signature })).toBeUndefined();
    expect(await parseNumberedEntry({ ...numberedWire, number: 0 })).toBeUndefined();
    expect(await parseNumberedEntry({ ...numberedWire, number: 1.5 })).toBeUndefined();
    expect(await readEntry(Uint8Array.of(0xff, 0xfe), entry.signature)).toBeUndefined();
    expect(await readEntry(encodeUtf8("not json"), entry.signature)).toBeUndefined();
    expect(await readEntry(entry.bytes, new Uint8Array(16))).toBeUndefined();

    const reread = async (overrides: Body) => {
      const body: Body = JSON.parse(decodeUtf8(entry.bytes) ?? "");
      return readEntry(encodeUtf8(JSON.stringify({ ...body, ...overrides })), entry.signature);
    };
    const key = keyBody(entry.key);
    expect(await reread({ key: { ...key, wrapped: { [alex.id]: encodeBase64(Uint8Array.of(1)) } } })).toBeUndefined();
    expect(await reread({ key: { ...key, previous: encodeBase64(Uint8Array.of(1)) } })).toBeUndefined();
    expect(await reread({ format: 2 })).toBeUndefined();
    expect(await reread({ change: { type: "open", owner: { ...userJson(alex), username: "BAD" } } })).toBeUndefined();
  });

  it("writes the canonical encoding whatever order or extra fields a caller's change has", async () => {
    const { id, username, signing, encryption } = userOf(sam);
    const member = { encryption, signing, username, id, role: "editor" };
    const extra = { role: "reader", member, type: "grant", note: "ignored" } as const;
    const chain = await append(await opened(), extra);
    const roleFirst = await append(chain, { role: "editor", user: sam.id, type: "role" });
    expect(head(roleFirst).members).toEqual([{ ...userOf(sam), role: "editor" }]);
  });

  it("parses a rotation only with its recipients sorted by User ID", async () => {
    const rekey = await write(team, { type: "rekey" });
    const body: Body = JSON.parse(decodeUtf8(rekey.bytes) ?? "");
    const key = keyBody(rekey.key);
    const reversed = { ...key, wrapped: Object.fromEntries(Object.entries(key.wrapped).reverse()) };
    expect(Object.keys(reversed.wrapped)).not.toEqual(Object.keys(key.wrapped));
    expect(await readEntry(encodeUtf8(JSON.stringify({ ...body, key: reversed })), rekey.signature)).toBeUndefined();
  });

  it("parses only the canonical encoding, so one entry has exactly one hash", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    const text = decodeUtf8(entry.bytes) ?? "";
    const { format, ...rest }: Body = JSON.parse(text);
    const variants = [
      ` ${text}`,
      `${text}\n`,
      JSON.stringify({ ...rest, format }),
      text.replace('"format":1', '"format":1.0'),
      text.replace('{"format":1,', `{"format":1,"space":"1d0e8f3a-5b2c-4d7e-8f9a-0b1c2d3e4f5a",`),
    ];
    for (const variant of variants) {
      expect(variant).not.toBe(text);
      expect(await readEntry(encodeUtf8(variant), entry.signature)).toBeUndefined();
    }
  });
});

describe("open membership entry", () => {
  it("creates, verifies against knownKeys, and opens key 1 for the Owner only", async () => {
    const { entry, key } = await writeOpenEntry(spaceId, alex);
    const applied = verified(await applyEntry(spaceId, undefined, entry, knownKeys));
    expect(applied.membership).toEqual({
      space: spaceId,
      owner: userOf(alex),
      members: [],
      successor: null,
      key: 1,
      head: entry.hash,
      rekeyOwed: false,
    });
    expect(applied.signer).toEqual(userOf(alex));
    const writers = writersOf([{ ...applied, number: 1 }]);
    expect(writers(alex.id, 1, 2)).toEqual(alex.keys.signing.publicKey);
    expect(writers(sam.id, 1, 2)).toBeUndefined();

    expect(await openKeys(spaceId, [applied], alex)).toEqual(new Map([[1, key]]));
    expect((await openKeys(spaceId, [applied], sam)).size).toBe(0);
    const wrongSigner = { ...applied.signer, signing: sam.keys.signing.publicKey };
    expect((await openKeys(spaceId, [{ ...applied, signer: wrongSigner }], alex)).size).toBe(0);
    expect((await openKeys(otherSpaceId, [applied], alex)).size).toBe(0);
  });

  it("refuses untrusted or mismatched owner keys (key pinning)", async () => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    const refused = { ok: false, reason: "untrusted-user" };
    expect(await applyEntry(spaceId, undefined, entry, () => undefined)).toEqual(refused);
    expect(
      await applyEntry(spaceId, undefined, entry, () => ({
        signing: sam.keys.signing.publicKey,
        encryption: alex.keys.encryption.publicKey,
      })),
    ).toEqual(refused);
    expect(
      await applyEntry(spaceId, undefined, entry, () => ({
        signing: alex.keys.signing.publicKey,
        encryption: sam.keys.encryption.publicKey,
      })),
    ).toEqual(refused);
  });

  it("refuses another space, an out-of-order previous hash, a second open, and a bad signature", async () => {
    const chain = await opened();
    const { entry } = await writeOpenEntry(spaceId, alex);
    expect(await applyEntry(otherSpaceId, undefined, entry, knownKeys)).toEqual({ ok: false, reason: "another-space" });
    expect(await applyEntry(spaceId, undefined, await resign(entry, { previous: "a".repeat(64) }), knownKeys)).toEqual({
      ok: false,
      reason: "out-of-order",
    });
    expect(await verdict(chain, await resign(entry, { previous: head(chain).head }))).toBe("not-allowed");
    expect(await applyEntry(spaceId, undefined, await resign(entry, {}, sam), knownKeys)).toEqual({
      ok: false,
      reason: "bad-signature",
    });
  });

  it.each<[string, Body]>([
    ["non-null successor", { successor: sam.id }],
    ["null key", { key: null }],
    ["key number != 1", { key: { number: 2, wrapped: { [alex.id]: dummyWrapped }, previous: null } }],
    ["non-null previous key", { key: { number: 1, wrapped: { [alex.id]: dummyWrapped }, previous: dummyPrevious } }],
    ["empty wrapped map", { key: { number: 1, wrapped: {}, previous: null } }],
    ["wrapped map missing owner", { key: { number: 1, wrapped: { [sam.id]: dummyWrapped }, previous: null } }],
    [
      "wrapped map with extra recipient",
      { key: { number: 1, wrapped: { [alex.id]: dummyWrapped, [sam.id]: dummyWrapped }, previous: null } },
    ],
  ])("refuses a signed open entry with %s", async (_, overrides) => {
    const { entry } = await writeOpenEntry(spaceId, alex);
    expect(await applyEntry(spaceId, undefined, await resign(entry, overrides), knownKeys)).toEqual({
      ok: false,
      reason: "not-allowed",
    });
  });

  it("rejects invalid arguments to writeOpenEntry", async () => {
    await expect(writeOpenEntry("not-a-uuid", alex)).rejects.toThrow(RangeError);
    await expect(writeOpenEntry(spaceId, { ...alex, id: "bad-id" })).rejects.toThrow(RangeError);
    await expect(writeOpenEntry(spaceId, { ...alex, username: "Bad User" })).rejects.toThrow(RangeError);
  });
});
