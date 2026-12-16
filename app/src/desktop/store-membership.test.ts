import { randomUUID } from "node:crypto";
import { newUserKeys } from "@jukpo/core";
import { applyEntry, writeEntry, writeOpenEntry } from "@jukpo/core/membership";
import { NoteDoc } from "@jukpo/core/note-doc";
import { nameDocument, treeDocument } from "@jukpo/core/record";
import { SpaceTree } from "@jukpo/core/space-tree";
import { describe, expect, it } from "vitest";
import { openStore, STORE_SCHEMA_VERSION, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const origin = "https://notes.example";

function accountOf(username: string) {
  return {
    id: randomUUID(),
    serverOrigin: origin,
    serverName: "The House",
    userId: randomUUID(),
    username,
    displayName: username.toUpperCase(),
    role: "user" as const,
  };
}

async function retitle(store: Store, accountId: string, spaceId: string, noteId: string, title: string) {
  const note = await store.notes.get(spaceId, noteId);
  const doc = new NoteDoc(note?.state ?? new Uint8Array());
  let delta: Uint8Array | undefined;
  doc.onEdit((update) => {
    delta = update;
  });
  doc.title = title;
  doc.destroy();
  if (delta === undefined) throw new Error("Expected an edit");
  await store.notes.saveLocalUpdate(accountId, spaceId, noteId, delta);
}

describe("membership state in the local store", () => {
  it("moves each account_spaces row to one access state and adds the roster tables at version 10", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const alex = await store.accounts.upsert(accountOf("alex"));
      const [live, held, lost, refused] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      for (const id of [live, held, lost, refused]) {
        await store.spaces.create({ id, accountId: alex.id, serverOrigin: origin, name: id });
      }
      // A version 9 store kept refusals and losses in three columns and had no roster.
      await driver.execute(`drop table space_members`);
      await driver.execute(`drop table refused_notes`);
      await driver.execute(`drop table reverted_space_changes`);
      await driver.execute(`drop table pending_reverts`);
      await driver.execute(`drop table revert_fallbacks`);
      await driver.execute(`drop table account_spaces`);
      await driver.execute(
        `create table account_spaces (
          account_id text not null references accounts (id) on delete cascade,
          space_id text not null references spaces (id) on delete cascade,
          role text not null check (role in ('owner', 'editor', 'reader')),
          read_to integer,
          unsaved_reason text check (unsaved_reason in ('read-only', 'not-a-member')),
          owner_gone integer not null default 0 check (owner_gone in (0, 1)),
          removed_at integer,
          primary key (account_id, space_id)
        ) strict`,
      );
      const insert = `insert into account_spaces (account_id, space_id, role, read_to, unsaved_reason, owner_gone)
                      values (?, ?, ?, ?, ?, ?)`;
      await driver.execute(insert, [alex.id, live, "owner", 4, null, 0]);
      await driver.execute(insert, [alex.id, held, "editor", 2, null, 1]);
      await driver.execute(insert, [alex.id, lost, "reader", 3, "not-a-member", 0]);
      await driver.execute(insert, [alex.id, refused, "reader", null, "read-only", 0]);
      await driver.execute(`pragma user_version = 9`);

      const upgraded = await openStore(driver);
      const rows = await upgraded.spaces.listForAccount(alex.id);
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(live)).toMatchObject({ access: "live", refusal: null, role: "owner", accountReadTo: 4 });
      expect(byId.get(held)).toMatchObject({ access: "held", refusal: null, role: "editor" });
      expect(byId.get(lost)).toMatchObject({ access: "lost", refusal: "not-a-member", role: "reader" });
      expect(byId.get(refused)).toMatchObject({ access: "live", refusal: "read-only", accountReadTo: null });
      expect(byId.get(live)?.memberCount).toBe(1);
      expect(await upgraded.members.list(live)).toEqual([
        { userId: alex.userId, username: "alex", displayName: "ALEX", role: "owner" },
      ]);
      const columns = await driver.query(`pragma table_info(account_spaces)`);
      expect(columns.map((col) => col.name)).toEqual([
        "account_id",
        "space_id",
        "role",
        "read_to",
        "access",
        "refusal",
      ]);
      expect((await driver.query(`pragma user_version`))[0]?.user_version).toBe(STORE_SCHEMA_VERSION);
      // A lost hold always carries its refusal, and nothing else does.
      await expect(
        driver.execute(`update account_spaces set refusal = null where space_id = ?`, [lost]),
      ).rejects.toThrow();
      await expect(
        driver.execute(`update account_spaces set refusal = 'not-a-member' where space_id = ?`, [live]),
      ).rejects.toThrow();
    } finally {
      await store.close();
    }
  });

  it("pins keys on first sight, refuses others, and keeps Display names a log cannot know (E11)", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const keys = await newUserKeys();
      const other = await newUserKeys();
      const userId = randomUUID();
      const pin = { serverOrigin: origin, userId, username: "sam", signingKey: keys.signing.publicKey };
      const encryptionKey = keys.encryption.publicKey;
      expect(await store.knownUsers.pin({ ...pin, encryptionKey })).toMatchObject({
        ok: true,
        user: { displayName: "" },
      });
      expect(await store.knownUsers.pin({ ...pin, encryptionKey, displayName: "Sam" })).toMatchObject({
        ok: true,
        user: { displayName: "Sam" },
      });
      expect(await store.knownUsers.pin({ ...pin, encryptionKey })).toMatchObject({
        ok: true,
        user: { displayName: "Sam" },
      });
      expect(await store.knownUsers.pin({ ...pin, encryptionKey: other.encryption.publicKey })).toEqual({
        ok: false,
        reason: "key-mismatch",
      });
      expect(
        await store.knownUsers.pin({ ...pin, signingKey: other.signing.publicKey, encryptionKey, displayName: "X" }),
      ).toEqual({ ok: false, reason: "key-mismatch" });
      expect((await store.knownUsers.get(origin, userId))?.displayName).toBe("Sam");
    } finally {
      await store.close();
    }
  });

  it("keeps the verified roster, each local Account's role, and who holds a Space", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const alex = await store.accounts.upsert(accountOf("alex"));
      const sam = await store.accounts.upsert(accountOf("sam"));
      await store.accounts.updateSyncState(sam.id, { lastSyncedAt: 50 });
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Team" });
      // A Space this Device learns of from the Server starts as a Reader's and keeps its role when ensured again.
      await store.spaces.ensureRemote({ id: spaceId, accountId: sam.id, serverOrigin: origin });
      expect((await store.spaces.getForAccount(sam.id, spaceId))?.role).toBe("reader");
      expect(await store.spaces.listHolders(spaceId)).toEqual({
        shared: false,
        holders: expect.arrayContaining([
          { accountId: alex.id, lastSyncedAt: null, access: "live", role: "owner" },
          { accountId: sam.id, lastSyncedAt: 50, access: "live", role: "reader" },
        ]),
      });

      const kimId = randomUUID();
      const keys = await newUserKeys();
      await store.knownUsers.pin({
        serverOrigin: origin,
        userId: kimId,
        username: "kim",
        displayName: "  Kim K  ",
        signingKey: keys.signing.publicKey,
        encryptionKey: keys.encryption.publicKey,
      });
      await store.members.replace(
        spaceId,
        { id: alex.userId, username: "alex" },
        [
          { id: sam.userId, username: "sam", role: "editor" },
          { id: kimId, username: "kim", role: "reader" },
        ],
        2,
      );
      await store.spaces.ensureRemote({ id: spaceId, accountId: sam.id, serverOrigin: origin });
      expect(await store.members.list(spaceId)).toEqual([
        { userId: alex.userId, username: "alex", displayName: "ALEX", role: "owner" },
        { userId: sam.userId, username: "sam", displayName: "SAM", role: "editor" },
        { userId: kimId, username: "kim", displayName: "Kim K", role: "reader" },
      ]);
      expect(await store.spaces.getForAccount(sam.id, spaceId)).toMatchObject({ role: "editor", memberCount: 3 });
      expect((await store.spaces.listHolders(spaceId)).shared).toBe(true);

      // A roster that no longer names a local Account leaves its role for the loss to settle.
      await store.members.replace(spaceId, { id: sam.userId, username: "sam" }, [], 3);
      expect((await store.spaces.getForAccount(sam.id, spaceId))?.role).toBe("owner");
      expect((await store.spaces.getForAccount(alex.id, spaceId))?.role).toBe("owner");
    } finally {
      await store.close();
    }
  });

  it("moves between access states, keeping a read-only refusal across a hold and clearing a loss's", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const alex = await store.accounts.upsert(accountOf("alex"));
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Team" });
      const state = async () => {
        const row = await store.spaces.getForAccount(alex.id, spaceId);
        return { access: row?.access, refusal: row?.refusal };
      };
      expect(await store.spaces.setRefusal(alex.id, spaceId, "read-only")).toBe(true);
      expect(await store.spaces.setAccess(alex.id, spaceId, "held")).toBe(true);
      expect(await store.spaces.setAccess(alex.id, spaceId, "held")).toBe(false);
      expect(await state()).toEqual({ access: "held", refusal: "read-only" });
      expect(await store.spaces.setAccess(alex.id, spaceId, "live")).toBe(true);
      expect(await state()).toEqual({ access: "live", refusal: "read-only" });
      expect(await store.spaces.setAccess(alex.id, spaceId, "lost")).toBe(true);
      expect(await state()).toEqual({ access: "lost", refusal: "not-a-member" });
      expect(await store.spaces.setRefusal(alex.id, spaceId, null)).toBe(false);
      expect(await store.spaces.setAccess(alex.id, spaceId, "live")).toBe(true);
      expect(await state()).toEqual({ access: "live", refusal: null });
    } finally {
      await store.close();
    }
  });

  it("lists refused edits, keeps an erased Page's last state, and reverts to an empty copy (N13)", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const alex = await store.accounts.upsert(accountOf("alex"));
      const sam = await store.accounts.upsert(accountOf("sam"));
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Team" });
      await store.spaces.setReadTo(spaceId, 5, alex.id);
      await store.spaces.ensureRemote({ id: spaceId, accountId: sam.id, serverOrigin: origin });
      await store.spaces.setReadTo(spaceId, 5, sam.id);
      const kept = await store.notes.create(alex.id, spaceId, { title: "Kept" });
      const doomed = await store.notes.create(alex.id, spaceId, { title: "Doomed" });
      await store.outbox.acknowledge((await store.outbox.listPending(alex.id, spaceId)).map((item) => item.id));
      await retitle(store, alex.id, spaceId, kept.id, "Kept offline");
      await retitle(store, alex.id, spaceId, doomed.id, "Doomed offline");
      await retitle(store, sam.id, spaceId, kept.id, "Kept by Sam");
      expect(await store.outbox.hasPendingChanges(alex.id, spaceId)).toBe(true);
      expect(await store.refusedEdits.list(alex.id, spaceId)).toEqual({
        refusal: null,
        notes: [],
        hasSpaceChanges: false,
      });

      // Another Device erases Doomed: its last state stays exportable for every Account with unsent edits to it.
      const loaded = await store.spaces.readDocumentState(spaceId, treeDocument);
      const tree = new SpaceTree(loaded?.state ?? new Uint8Array(), 4242);
      const states = (id: string) => (id === doomed.id ? doomed.state : undefined);
      tree.edit({ type: "delete", item: { kind: "note", id: doomed.id }, at: 900 }, states);
      tree.edit({ type: "erase", item: { kind: "note", id: doomed.id } }, states);
      const erasing = tree.state;
      tree.destroy();
      await store.notes.applyRemoteTreeUpdate(spaceId, erasing, 1000);
      expect((await store.outbox.listPending(alex.id, spaceId)).map((item) => item.document)).toEqual([kept.id]);
      const erased = await store.refusedEdits.list(alex.id, spaceId);
      expect(erased).toMatchObject({ refusal: null, hasSpaceChanges: false });
      expect(erased.notes.map(({ noteId, title, reason }) => ({ noteId, title, reason }))).toEqual([
        { noteId: doomed.id, title: "Doomed offline", reason: "erased" },
      ]);
      expect(new NoteDoc(erased.notes[0]?.state ?? new Uint8Array()).title).toBe("Doomed offline");
      expect((await store.spaces.getForAccount(alex.id, spaceId))?.refusedNoteCount).toBe(1);
      expect((await store.spaces.getForAccount(sam.id, spaceId))?.refusedNoteCount).toBe(0);

      // Demoted, Alex's unsent edits are refused, then dropped with the local copy so a pull restores the Server's.
      await store.spaces.updateNameAndLook(alex.id, spaceId, { name: "Renamed" });
      await store.spaces.setRefusal(alex.id, spaceId, "read-only");
      const refused = await store.refusedEdits.list(alex.id, spaceId);
      expect(refused.refusal).toBe("read-only");
      expect(refused.hasSpaceChanges).toBe(true);
      expect(refused.notes.map(({ noteId, reason }) => ({ noteId, reason }))).toEqual([
        { noteId: kept.id, reason: "read-only" },
        { noteId: doomed.id, reason: "erased" },
      ]);
      await store.refusedEdits.dropKept(alex.id, spaceId, doomed.id);
      expect((await store.refusedEdits.list(alex.id, spaceId)).notes).toHaveLength(1);

      expect(await store.refusedEdits.revert(alex.id, spaceId)).toEqual({ spaceIds: [], attachments: [] });
      expect(await store.outbox.hasPendingChanges(alex.id, spaceId)).toBe(false);
      expect((await store.outbox.listPending(sam.id, spaceId)).map((item) => item.document)).toEqual([kept.id]);
      expect(await store.spaces.getForAccount(alex.id, spaceId)).toMatchObject({
        refusal: null,
        name: "",
        readTo: 0,
        accountReadTo: 0,
        noteCount: 0,
        folderCount: 0,
      });
      expect((await store.spaces.getForAccount(sam.id, spaceId))?.accountReadTo).toBe(0);
      expect(await store.notes.list(spaceId)).toEqual([]);
      expect(await store.search.query(spaceId, "Kept", 10)).toEqual([]);
      expect(await store.spaces.readDocumentState(spaceId, nameDocument)).toMatchObject({ readTo: 0 });
    } finally {
      await store.close();
    }
  });

  it("replays stored membership logs into space_members on v9->v10 upgrade and keeps read-only on held", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const alexKeys = await newUserKeys();
      const samKeys = await newUserKeys();
      const alex = await store.accounts.upsert(accountOf("alex"));
      const sam = await store.accounts.upsert(accountOf("sam"));
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Shared" });
      await store.spaces.ensureRemote({ id: spaceId, accountId: sam.id, serverOrigin: origin, role: "editor" });

      const opened = await writeOpenEntry(spaceId, { id: alex.userId, username: "alex", keys: alexKeys });
      const first = await applyEntry(spaceId, undefined, opened.entry, () => opened.entry.newcomer ?? undefined);
      if (!first.ok) throw new Error("Expected open to apply");
      const granted = await writeEntry(
        first.membership,
        {
          type: "grant",
          member: {
            id: sam.userId,
            username: "sam",
            signing: samKeys.signing.publicKey,
            encryption: samKeys.encryption.publicKey,
          },
          role: "editor",
        },
        alexKeys,
        opened.key,
      );
      await store.membership.append(spaceId, [
        { number: 1, entry: opened.entry.bytes, signature: opened.entry.signature },
        { number: 2, entry: granted.entry.bytes, signature: granted.entry.signature },
      ]);

      // Rewind to schema v9 layout with owner_gone=1 and unsaved_reason='read-only' on Sam.
      await driver.execute(`drop table space_members`);
      await driver.execute(`drop table refused_notes`);
      await driver.execute(`drop table reverted_space_changes`);
      await driver.execute(`drop table pending_reverts`);
      await driver.execute(`drop table revert_fallbacks`);
      await driver.execute(`drop table account_spaces`);
      await driver.execute(
        `create table account_spaces (
           account_id text not null references accounts (id) on delete cascade,
           space_id text not null references spaces (id) on delete cascade,
           role text not null check (role in ('owner', 'editor', 'reader')),
           read_to integer,
           unsaved_reason text check (unsaved_reason in ('read-only', 'not-a-member')),
           owner_gone integer not null default 0 check (owner_gone in (0, 1)),
           removed_at integer,
           primary key (account_id, space_id)
         ) strict`,
      );
      await driver.execute(
        `insert into account_spaces (account_id, space_id, role, read_to, unsaved_reason, owner_gone, removed_at)
         values (?, ?, 'owner', 2, null, 0, null), (?, ?, 'editor', 2, 'read-only', 1, null)`,
        [alex.id, spaceId, sam.id, spaceId],
      );
      await driver.execute(`pragma user_version = 9`);

      const upgraded = await openStore(driver);
      expect((await upgraded.members.list(spaceId)).map((member) => `${member.username}:${member.role}`)).toEqual([
        "alex:owner",
        "sam:editor",
      ]);
      expect(await upgraded.spaces.getForAccount(sam.id, spaceId)).toMatchObject({
        access: "held",
        refusal: "read-only",
        memberCount: 2,
      });
    } finally {
      await store.close();
    }
  });

  it("refuses a checkpoint snapshot while any local Account has pending outbox rows for that document", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const alex = await store.accounts.upsert(accountOf("alex"));
      const sam = await store.accounts.upsert(accountOf("sam"));
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Team" });
      await store.spaces.ensureRemote({ id: spaceId, accountId: sam.id, serverOrigin: origin, role: "editor" });
      const note = await store.notes.create(alex.id, spaceId, { title: "Draft" });
      await store.outbox.acknowledge((await store.outbox.listPending(alex.id, spaceId)).map((item) => item.id));

      expect(await store.spaces.readCheckpointState(spaceId, note.id)).toBeDefined();
      await retitle(store, sam.id, spaceId, note.id, "Sam unsent");
      expect(await store.spaces.readCheckpointState(spaceId, note.id)).toBeUndefined();
      await store.outbox.acknowledge((await store.outbox.listPending(sam.id, spaceId)).map((item) => item.id));
      expect(await store.spaces.readCheckpointState(spaceId, note.id)).toBeDefined();
    } finally {
      await store.close();
    }
  });
});
