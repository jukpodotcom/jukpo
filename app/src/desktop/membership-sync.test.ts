import { randomUUID } from "node:crypto";
import { newUserKeys, type SpaceKey, type UserKeys } from "@jukpo/core";
import {
  applyEntry,
  writeEntry,
  writeOpenEntry,
  type Membership,
  type MembershipChange,
  type NumberedMembershipEntry,
  type UnverifiedMembershipEntry,
} from "@jukpo/core/membership";
import { describe, expect, it } from "vitest";
import { openStore } from "../client/store";
import { loadSpaceKeys, verifyAndAppendMembership, type SyncAccountContext } from "../client/sync/keys";
import { createDesktopSqlDriver } from "./sql-driver";

type User = { id: string; username: string; keys: UserKeys };
const origin = "https://notes.example";

async function user(username: string): Promise<User> {
  return { id: randomUUID(), username, keys: await newUserKeys() };
}

function memberOf({ id, username, keys }: User) {
  return { id, username, signing: keys.signing.publicKey, encryption: keys.encryption.publicKey };
}

/** Alex's honest log: open, grant Sam as Editor, grant Kim as Reader, remove Kim. */
async function ownerLog(spaceId: string, alex: User, sam: User, kim: User): Promise<UnverifiedMembershipEntry[]> {
  const known = new Map([alex, sam, kim].map((u) => [u.id, memberOf(u)]));
  const open = await writeOpenEntry(spaceId, alex);
  const entries = [open.entry];
  let key: SpaceKey = open.key;
  let membership: Membership | undefined;
  const apply = async (entry: UnverifiedMembershipEntry) => {
    const applied = await applyEntry(spaceId, membership, entry, (id) => known.get(id));
    if (!applied.ok) throw new Error(applied.reason);
    membership = applied.membership;
  };
  await apply(open.entry);
  const changes: Exclude<MembershipChange, { type: "open" }>[] = [
    { type: "grant", member: memberOf(sam), role: "editor" },
    { type: "grant", member: memberOf(kim), role: "reader" },
    { type: "remove", user: kim.id },
  ];
  for (const change of changes) {
    if (!membership) throw new Error("Expected an open Space");
    const written = await writeEntry(membership, change, alex.keys, key);
    key = written.key;
    entries.push(written.entry);
    await apply(written.entry);
  }
  return entries;
}

async function deviceOf(member: User, spaceId: string) {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  const stored = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: origin,
    serverName: "House",
    userId: member.id,
    username: member.username,
    displayName: member.username,
    role: "user",
  });
  await store.spaces.create({ id: spaceId, accountId: stored.id, serverOrigin: origin, name: "Shared", now: 1 });
  const account: SyncAccountContext = {
    accountId: stored.id,
    serverOrigin: origin,
    userId: member.id,
    username: member.username,
    token: "t",
    keys: member.keys,
  };
  return { store, account };
}

function numbered(entries: UnverifiedMembershipEntry[], numbers: number[]): NumberedMembershipEntry[] {
  return entries.map((entry, index) => ({ ...entry, number: numbers[index] ?? 0 }));
}

describe("membership sync on a Device", () => {
  async function setup() {
    const [alex, sam, kim] = [await user("alex"), await user("sam"), await user("kim")];
    const spaceId = randomUUID();
    const [open, grantSam, grantKim, removeKim] = await ownerLog(spaceId, alex, sam, kim);
    if (!open || !grantSam || !grantKim || !removeKim) throw new Error("Expected four entries");
    return { spaceId, alex, sam, kim, first: [open, grantSam, grantKim], removeKim };
  }

  it("loads the rotated key from a log numbered with gaps", async () => {
    const { spaceId, sam, first, removeKim } = await setup();
    const { store, account } = await deviceOf(sam, spaceId);

    expect(await verifyAndAppendMembership(store, account, spaceId, numbered(first, [1, 2, 3]))).toBe(true);
    expect(await verifyAndAppendMembership(store, account, spaceId, numbered([removeKim], [5]))).toBe(true);
    expect((await loadSpaceKeys(store, account, spaceId))?.membership.key).toBe(2);
  });

  it("refuses an entry numbered below one it holds, so the stored log always replays", async () => {
    const { spaceId, sam, first, removeKim } = await setup();
    const { store, account } = await deviceOf(sam, spaceId);

    expect(await verifyAndAppendMembership(store, account, spaceId, numbered(first, [1, 2, 7]))).toBe(true);
    expect(await verifyAndAppendMembership(store, account, spaceId, numbered([removeKim], [5]))).toBe(false);
    expect((await loadSpaceKeys(store, account, spaceId))?.membership.key).toBe(1);
    expect(await verifyAndAppendMembership(store, account, spaceId, numbered([removeKim], [8]))).toBe(true);
    expect((await loadSpaceKeys(store, account, spaceId))?.membership.key).toBe(2);
  });

  it("pins a Space's opening Owner Server-wide, but trusts a granted User only within that Space", async () => {
    const { spaceId, alex, sam, kim, first } = await setup();
    const { store, account } = await deviceOf(sam, spaceId);

    expect(await verifyAndAppendMembership(store, account, spaceId, numbered(first, [1, 2, 3]))).toBe(true);
    const pinned = (await store.knownUsers.listByServer(origin)).map((known) => known.userId);
    expect(pinned).toContain(alex.id);
    expect(pinned).not.toContain(kim.id);
    expect((await loadSpaceKeys(store, account, spaceId))?.membership.members.map((m) => m.id)).toEqual([
      sam.id,
      kim.id,
    ]);
  });

  it("replays a grant whatever another Space pinned for that User, so sync order never matters", async () => {
    const { spaceId, sam, kim, first, removeKim } = await setup();
    const { store, account } = await deviceOf(sam, spaceId);
    expect(await verifyAndAppendMembership(store, account, spaceId, numbered(first, [1, 2, 3]))).toBe(true);

    const otherKeys = memberOf({ ...kim, keys: await newUserKeys() });
    const pinned = await store.knownUsers.pin({
      serverOrigin: origin,
      userId: kim.id,
      username: kim.username,
      displayName: kim.username,
      signingKey: otherKeys.signing,
      encryptionKey: otherKeys.encryption,
    });
    expect(pinned.ok).toBe(true);

    expect((await loadSpaceKeys(store, account, spaceId))?.membership.members).toHaveLength(2);
    expect(await verifyAndAppendMembership(store, account, spaceId, numbered([removeKim], [4]))).toBe(true);
    expect((await loadSpaceKeys(store, account, spaceId))?.membership.key).toBe(2);
  });

  it("refuses a grant of this Device's own User under other keys", async () => {
    const [alex, sam] = [await user("alex"), await user("sam")];
    const spaceId = randomUUID();
    const impostor = { ...sam, keys: await newUserKeys() };
    const [open, grant] = await ownerLog(spaceId, alex, impostor, await user("kim"));
    if (!open || !grant) throw new Error("Expected an opening entry and a grant");
    const { store, account } = await deviceOf(sam, spaceId);

    expect(await verifyAndAppendMembership(store, account, spaceId, numbered([open, grant], [1, 2]))).toBe(false);
    expect(await store.membership.list(spaceId)).toEqual([]);
  });
});
