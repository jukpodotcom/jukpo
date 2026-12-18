import { randomUUID } from "node:crypto";
import { newUserKeys, type SpaceKey, type UserKeys } from "@jukpo/core";
import { sealAttachment, type NumberedAttachment } from "@jukpo/core/attachment";
import {
  applyEntry,
  writeEntry,
  writeOpenEntry,
  type Membership,
  type MembershipChange,
  type NumberedMembershipEntry,
  type UnverifiedMembershipEntry,
} from "@jukpo/core/membership";
import { nameDocument, sealRecord, type PageItem, type RecordHeader } from "@jukpo/core/record";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { openStore } from "../client/store";
import {
  isPinnedMemberKeys,
  loadSpaceKeys,
  verifyAndAppendMembership,
  type SyncAccountContext,
} from "../client/sync/keys";
import { planAutoRekey, planMemberChanges } from "../client/sync/membership";
import type { AttachmentStore } from "../client/ports";
import { createFileLane } from "../client/sync/file-lane";
import type { SyncHttp } from "../client/sync/http";
import { pullSpace } from "../client/sync/puller";
import { createDesktopSqlDriver } from "./sql-driver";

type User = { id: string; username: string; keys: UserKeys };
const origin = "https://notes.example";

async function user(username: string): Promise<User> {
  return { id: randomUUID(), username, keys: await newUserKeys() };
}

function memberOf({ id, username, keys }: User) {
  return { id, username, signing: keys.signing.publicKey, encryption: keys.encryption.publicKey };
}

type Step = { by: User; change: Exclude<MembershipChange, { type: "open" }> };

/** A log `opener` opens, then each step signed by its `by`, trusting every newcomer's own keys. */
async function logOf(spaceId: string, opener: User, steps: Step[]): Promise<UnverifiedMembershipEntry[]> {
  const open = await writeOpenEntry(spaceId, opener);
  const entries: UnverifiedMembershipEntry[] = [];
  let key: SpaceKey = open.key;
  let membership: Membership | undefined;
  const apply = async (entry: UnverifiedMembershipEntry) => {
    const trusted = (id: string) => (id === entry.newcomer?.id ? entry.newcomer : undefined);
    const applied = await applyEntry(spaceId, membership, entry, trusted);
    if (!applied.ok) throw new Error(applied.reason);
    membership = applied.membership;
    entries.push(entry);
  };
  await apply(open.entry);
  for (const { by, change } of steps) {
    if (!membership) throw new Error("Expected an open Space");
    const written = await writeEntry(membership, change, by.keys, key);
    key = written.key;
    await apply(written.entry);
  }
  return entries;
}

/** Alex's honest log: open, grant Sam as Editor, grant Kim as Reader, remove Kim. */
function ownerLog(spaceId: string, alex: User, sam: User, kim: User): Promise<UnverifiedMembershipEntry[]> {
  return logOf(spaceId, alex, [
    { by: alex, change: { type: "grant", member: memberOf(sam), role: "editor" } },
    { by: alex, change: { type: "grant", member: memberOf(kim), role: "reader" } },
    { by: alex, change: { type: "remove", user: kim.id } },
  ]);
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

  it("judges each record's author by the membership as of the record's number in the Space log", async () => {
    const { spaceId, sam, first, removeKim } = await setup();
    const { store, account } = await deviceOf(sam, spaceId);
    expect(
      await verifyAndAppendMembership(store, account, spaceId, numbered([...first, removeKim], [1, 2, 3, 6])),
    ).toBe(true);

    const member = (await loadSpaceKeys(store, account, spaceId))?.reader.member;
    expect(member?.(sam.id, 1, 5)?.signing).toEqual(sam.keys.signing.publicKey);
    expect(member?.(sam.id, 1, 7)).toBeUndefined();
    expect(member?.(sam.id, 2, 7)?.signing).toEqual(sam.keys.signing.publicKey);
  });

  it("pulls a record numbered before a rotation away from its key, and refuses one numbered after it", async () => {
    const { spaceId, sam, first, removeKim } = await setup();
    const entries = numbered([...first, removeKim], [1, 2, 3, 6]);
    const keyring = await deviceOf(sam, spaceId);
    await verifyAndAppendMembership(keyring.store, keyring.account, spaceId, entries);
    const key = (await loadSpaceKeys(keyring.store, keyring.account, spaceId))?.keys.get(1);
    if (key === undefined) throw new Error("Expected key 1");

    const nameRecord = async (number: number): Promise<PageItem> => {
      const id = randomUUID();
      const header: RecordHeader = {
        space: spaceId,
        kind: "change",
        document: nameDocument,
        id,
        key: 1,
        author: sam.id,
        read: 3,
      };
      const sealed = await sealRecord(header, Y.encodeStateAsUpdate(new Y.Doc()), key, sam.keys.signing);
      return { type: "record", record: { ...sealed, number, at: 1 } };
    };
    const pull = async (items: PageItem[]) => {
      const { store, account } = await deviceOf(sam, spaceId);
      const getRecords: SyncHttp["getRecords"] = async (_origin, _token, _space, after) => ({
        ok: true,
        data: {
          entries: entries.filter((entry) => entry.number > after),
          items: items.filter((item) => item.type === "record" && item.record.number > after),
          latest: 7,
        },
      });
      const pulled = await pullSpace(store, { getRecords }, account, spaceId);
      return { pulled, readTo: (await store.spaces.get(spaceId))?.readTo };
    };

    expect(await pull([await nameRecord(5)])).toMatchObject({ pulled: { ok: true }, readTo: 7 });
    const refused = await pull([await nameRecord(5), await nameRecord(7)]);
    expect(refused).toEqual({ pulled: { ok: false, status: 502 }, readTo: 0 });
  });

  describe("downloading an Attachment numbered past the membership this Device holds", () => {
    /** Sam's Device holds entries 1 to 3; the Server also holds entry 6, removing Kim and rotating to key 2. */
    async function download(key: number, refusal?: "not-a-member") {
      const { spaceId, sam, first, removeKim } = await setup();
      const entries = numbered([...first, removeKim], [1, 2, 3, 6]);
      const keyring = await deviceOf(sam, spaceId);
      await verifyAndAppendMembership(keyring.store, keyring.account, spaceId, entries);
      const spaceKey = (await loadSpaceKeys(keyring.store, keyring.account, spaceId))?.keys.get(key);
      if (spaceKey === undefined) throw new Error(`Expected key ${key}`);

      const { store, account } = await deviceOf(sam, spaceId);
      expect(await verifyAndAppendMembership(store, account, spaceId, entries.slice(0, 3))).toBe(true);
      await store.spaces.setReadTo(spaceId, 3, account.accountId);

      const attachmentId = randomUUID();
      const header = { space: spaceId, document: attachmentId, id: randomUUID(), key, author: sam.id, read: 6 };
      const payload = { name: "a.txt", mime: "text/plain", data: Uint8Array.of(1) };
      const sealed = await sealAttachment(header, payload, spaceKey, sam.keys.signing);
      const attachment: NumberedAttachment = { ...sealed, kind: "attachment", number: 7, at: 1 };
      const http: Pick<SyncHttp, "getRecords" | "getAttachment" | "putAttachment"> = {
        getRecords: async (_origin, _token, _space, after) =>
          refusal
            ? { ok: false, status: 403, refusal }
            : { ok: true, data: { entries: entries.filter((entry) => entry.number > after), items: [], latest: 7 } },
        getAttachment: async () => ({ ok: true, data: attachment }),
        putAttachment: async () => ({ ok: false, status: 500 }),
      };
      const held = new Map<string, Uint8Array>();
      const files: AttachmentStore = {
        write: async (_space, id, bytes) => void held.set(id, bytes),
        read: async (_space, id) => held.get(id),
        has: async (_space, id) => held.has(id),
        remove: async (_space, id) => void held.delete(id),
        removeSpace: async () => held.clear(),
        listSpaces: async () => [],
      };
      const lane = createFileLane(store, files, http, {
        pullSpace: (acc, id, opts) => pullSpace(store, http, acc, id, opts),
      });
      const result = await lane.ensureDownloaded(account, spaceId, attachmentId);
      return { result, bytes: held.get(attachmentId) };
    }

    it("refuses one under a key rotated away before its number", async () => {
      expect(await download(1)).toEqual({
        result: { ok: false, status: 502, rejected: "not-a-writer" },
        bytes: undefined,
      });
    });

    it("downloads one under the key the pull brings in", async () => {
      expect(await download(2)).toMatchObject({ result: { ok: true }, bytes: Uint8Array.of(1) });
    });

    it("reports the pull's own refusal when it cannot pull", async () => {
      expect(await download(2, "not-a-member")).toEqual({
        result: { ok: false, status: 403, refusal: "not-a-member" },
        bytes: undefined,
      });
    });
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

  it("refuses re-granting a User this Space already named under other keys, even its opening Owner", async () => {
    const [alex, sam, kim] = [await user("alex"), await user("sam"), await user("kim")];
    const forged = async (who: User) => memberOf({ ...who, keys: await newUserKeys() });
    const regrantKim = await logOf(randomUUID(), alex, [
      { by: alex, change: { type: "grant", member: memberOf(kim), role: "reader" } },
      { by: alex, change: { type: "remove", user: kim.id } },
      { by: alex, change: { type: "grant", member: await forged(kim), role: "reader" } },
    ]);
    const regrantOpener = await logOf(randomUUID(), alex, [
      { by: alex, change: { type: "grant", member: memberOf(sam), role: "editor" } },
      { by: alex, change: { type: "hand-over", to: sam.id } },
      { by: sam, change: { type: "rekey" } },
      { by: sam, change: { type: "grant", member: await forged(alex), role: "editor" } },
    ]);

    for (const entries of [regrantKim, regrantOpener]) {
      const spaceId = entries[0]?.space ?? "";
      const { store, account } = await deviceOf(sam, spaceId);
      const numbers = entries.map((_, index) => index + 1);
      expect(await verifyAndAppendMembership(store, account, spaceId, numbered(entries, numbers))).toBe(false);
      expect(await store.membership.list(spaceId)).toEqual([]);
      const honest = numbered(entries.slice(0, -1), numbers.slice(0, -1));
      expect(await verifyAndAppendMembership(store, account, spaceId, honest)).toBe(true);
    }
  });
});

describe("an Owner's Device planning membership entries", () => {
  async function team() {
    const [alex, sam, kim, lee] = [await user("alex"), await user("sam"), await user("kim"), await user("lee")];
    const membership = (rekeyOwed = false): Membership => ({
      space: randomUUID(),
      owner: memberOf(alex),
      members: [
        { ...memberOf(sam), role: "editor" },
        { ...memberOf(kim), role: "reader" },
      ],
      key: 3,
      head: "0".repeat(64),
      rekeyOwed,
    });
    const everyone = new Set([alex.id, sam.id, kim.id]);
    return { alex, sam, kim, lee, membership, everyone };
  }

  it("owes nothing until a Member is let out or a hand-over owes a rotation (M13, M16)", async () => {
    const { alex, sam, kim, membership, everyone } = await team();
    const known = () => true;
    expect(planAutoRekey(membership(), alex.id, everyone, known)).toEqual([]);
    expect(planAutoRekey(membership(true), sam.id, everyone, known)).toEqual([]);
    expect(planAutoRekey(membership(true), alex.id, everyone, known)).toEqual([{ type: "rekey" }]);
    expect(planAutoRekey(membership(), alex.id, new Set([alex.id, sam.id]), known)).toEqual([
      { type: "remove", user: kim.id },
    ]);
  });

  it("removes Members whose keys it does not hold whenever the key rotates (E11)", async () => {
    const { alex, sam, kim, membership, everyone } = await team();
    const knowsKimOnly = (member: { id: string }) => member.id === kim.id;
    // No rotation is owed, so keys it does not hold are left for the next one.
    expect(planAutoRekey(membership(), alex.id, everyone, knowsKimOnly)).toEqual([]);
    expect(planAutoRekey(membership(true), alex.id, everyone, knowsKimOnly)).toEqual([
      { type: "remove", user: sam.id },
    ]);
    expect(planAutoRekey(membership(), alex.id, new Set([alex.id, sam.id]), knowsKimOnly)).toEqual([
      { type: "remove", user: sam.id },
      { type: "remove", user: kim.id },
    ]);
  });

  it("plans removals, then role changes, then grants, reporting Users it cannot grant (M22, E11)", async () => {
    const { alex, sam, kim, lee, membership, everyone } = await team();
    const stranger = await user("max");
    const peopleByUsername = new Map([
      [lee.username, memberOf(lee)],
      [stranger.username, memberOf(stranger)],
    ]);
    const isKnown = (member: { id: string }) => member.id !== stranger.id;
    const context = { peopleByUsername, serverMemberIds: everyone, isKnown };
    expect(
      planMemberChanges(
        membership(),
        [
          { kind: "grant", username: "lee", role: "editor" },
          { kind: "grant", username: "gone", role: "reader" },
          { kind: "grant", username: "max", role: "reader" },
          { kind: "role", username: "kim", role: "editor" },
          { kind: "role", username: "sam", role: "editor" },
          { kind: "grant", username: "alex", role: "reader" },
        ],
        context,
      ),
    ).toEqual({
      changes: [
        { type: "role", user: kim.id, role: "editor" },
        { type: "grant", member: memberOf(lee), role: "editor" },
      ],
      missing: ["gone", "max"],
    });

    // A removal rotates the key, which also takes out Members of unknown keys and anyone the Server let out.
    const unknownSam = (member: { id: string }) => member.id !== sam.id;
    expect(
      planMemberChanges(
        membership(),
        [
          { kind: "remove", username: "kim" },
          { kind: "role", username: "sam", role: "reader" },
          { kind: "grant", username: "kim", role: "reader" },
        ],
        { ...context, isKnown: unknownSam },
      ).changes,
    ).toEqual([
      { type: "remove", user: sam.id },
      { type: "remove", user: kim.id },
    ]);
    expect(
      planMemberChanges(membership(), [], { ...context, serverMemberIds: new Set([alex.id, kim.id]) }).changes,
    ).toEqual([{ type: "remove", user: sam.id }]);

    // Re-granting a Member the Server already let out removes their stale entry and still grants them.
    expect(
      planMemberChanges(membership(), [{ kind: "grant", username: "sam", role: "reader" }], {
        ...context,
        peopleByUsername: new Map([
          ["sam", memberOf(sam)],
          ["lee", memberOf(lee)],
        ]),
        serverMemberIds: new Set([alex.id, kim.id]),
      }),
    ).toEqual({
      changes: [
        { type: "remove", user: sam.id },
        { type: "grant", member: memberOf(sam), role: "reader" },
      ],
      missing: [],
    });

    // A hand-over's owed rotation comes before anything else.
    expect(
      planMemberChanges(membership(true), [{ kind: "grant", username: "sam", role: "reader" }], context).changes,
    ).toEqual([{ type: "rekey" }, { type: "role", user: sam.id, role: "reader" }]);
  });

  it("trusts a Member's keys only when they match its pin or the Account's own", async () => {
    const { alex, sam, kim } = await team();
    const account: SyncAccountContext = {
      accountId: randomUUID(),
      serverOrigin: origin,
      userId: alex.id,
      username: alex.username,
      token: "t",
      keys: alex.keys,
    };
    const pinned = new Map([
      [
        sam.id,
        {
          serverOrigin: origin,
          userId: sam.id,
          username: "sam",
          displayName: "Sam",
          signingKey: sam.keys.signing.publicKey,
          encryptionKey: kim.keys.encryption.publicKey,
          pinnedAt: 1,
        },
      ],
    ]);
    expect(isPinnedMemberKeys(pinned, account, memberOf(alex))).toBe(true);
    expect(isPinnedMemberKeys(pinned, account, { ...memberOf(alex), signing: kim.keys.signing.publicKey })).toBe(false);
    expect(isPinnedMemberKeys(pinned, account, memberOf(sam))).toBe(false);
    expect(isPinnedMemberKeys(pinned, account, { ...memberOf(sam), encryption: kim.keys.encryption.publicKey })).toBe(
      true,
    );
    expect(isPinnedMemberKeys(pinned, account, memberOf(kim))).toBe(false);
  });

  it("never lets a slower concurrent verifyAndAppendMembership overwrite a newer roster", async () => {
    const [alex, sam] = [await user("alex"), await user("sam")];
    const spaceId = randomUUID();
    const entries = await logOf(spaceId, alex, [
      { by: alex, change: { type: "grant", member: memberOf(sam), role: "editor" } },
      { by: alex, change: { type: "role", user: sam.id, role: "reader" } },
    ]);
    const [open, grantSam, demoteSam] = entries;
    if (!open || !grantSam || !demoteSam) throw new Error("Expected three entries");
    const { store, account } = await deviceOf(sam, spaceId);
    try {
      expect(await verifyAndAppendMembership(store, account, spaceId, numbered([open], [1]))).toBe(true);
      const [stale, fresh] = await Promise.all([
        verifyAndAppendMembership(store, account, spaceId, numbered([grantSam], [2])),
        verifyAndAppendMembership(store, account, spaceId, numbered([grantSam, demoteSam], [2, 3])),
      ]);
      expect(stale).toBe(true);
      expect(fresh).toBe(true);
      expect((await store.spaces.getForAccount(account.accountId, spaceId))?.role).toBe("reader");
      expect((await store.members.list(spaceId)).find((m) => m.userId === sam.id)?.role).toBe("reader");
    } finally {
      await store.close();
    }
  });
});
