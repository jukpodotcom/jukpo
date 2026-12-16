import { randomUUID } from "node:crypto";
import { newUserKeys } from "@jukpo/core";
import { writeOpenEntry } from "@jukpo/core/membership";
import { NoteDoc, emptyNoteState, noteLinkTypes, type BlockJson } from "@jukpo/core/note-doc";
import { nameDocument, treeDocument } from "@jukpo/core/record";
import { SpaceTree, emptyTreeState } from "@jukpo/core/space-tree";
import { describe, expect, it } from "vitest";
import { MAX_OUTBOX_COALESCE_BYTES, openStore, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

function makeAccount(serverOrigin: string, username: string) {
  return {
    id: randomUUID(),
    serverOrigin,
    serverName: "The House",
    userId: randomUUID(),
    username,
    displayName: username,
    role: "user" as const,
  };
}

function linkTo(noteId: string): BlockJson {
  return { type: noteLinkTypes.block, attrs: { note: noteId } };
}

function mentionOf(noteId: string): BlockJson {
  return { type: "paragraph", content: [{ type: noteLinkTypes.mention, attrs: { note: noteId } }] };
}

/** The Yjs update that turns `state` into a Note with exactly `blocks` as its body. */
function bodyUpdate(state: Uint8Array, blocks: BlockJson[]): Uint8Array {
  const doc = new NoteDoc(state);
  let update: Uint8Array = new Uint8Array();
  doc.onEdit((edit) => {
    update = edit;
  });
  doc.blocks = blocks;
  doc.destroy();
  return update;
}

async function saveBody(
  store: Store,
  accountId: string,
  spaceId: string,
  noteId: string,
  blocks: BlockJson[],
  now: number,
): Promise<boolean> {
  const note = await store.notes.get(spaceId, noteId);
  const update = bodyUpdate(note?.state ?? emptyNoteState, blocks);
  return (await store.notes.saveLocalUpdate(accountId, spaceId, noteId, update, now)).linksChanged;
}

describe("shared domain SQLite store", () => {
  it("supports CRUD across accounts, spaces, folders, notes, membership, and known users", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const origin = "https://notes.example";
      const alex = await store.accounts.upsert(makeAccount(origin, "alex"));
      expect(await store.accounts.list()).toEqual([alex]);

      await store.accounts.updateSyncState(alex.id, {
        serverName: "Updated House",
        serverHistory: randomUUID(),
        lastSyncedAt: 1000,
      });
      const updatedAccount = await store.accounts.get(alex.id);
      expect(updatedAccount?.serverName).toBe("Updated House");
      expect(updatedAccount?.lastSyncedAt).toBe(1000);

      // A Server rename reaches every Account on it; the Display name and role belong to one Account.
      const sam = await store.accounts.upsert(makeAccount(origin, "sam"));
      const lin = await store.accounts.upsert(makeAccount("https://elsewhere.example", "lin"));
      await store.accounts.updateServerName(origin, "Renamed House");
      await store.accounts.updateSyncState(sam.id, { displayName: "Sam R.", role: "admin" });
      expect(await store.accounts.get(alex.id)).toMatchObject({ serverName: "Renamed House", role: alex.role });
      expect(await store.accounts.get(sam.id)).toMatchObject({
        serverName: "Renamed House",
        displayName: "Sam R.",
        role: "admin",
      });
      expect((await store.accounts.get(lin.id))?.serverName).toBe(lin.serverName);
      await store.accounts.remove(sam.id);
      await store.accounts.remove(lin.id);

      // Space creation + name/Look update.
      const spaceId = randomUUID();
      const space = await store.spaces.create({
        id: spaceId,
        accountId: alex.id,
        serverOrigin: origin,
        name: "Personal",
        color: "blue",
        icon: "home",
        now: 100,
      });
      expect(space.name).toBe("Personal");
      expect(space.color).toBe("blue");

      expect(await store.spaces.updateNameAndLook(alex.id, spaceId, { name: "Work", color: "green" }, 200)).toBe(true);
      expect(await store.spaces.updateNameAndLook(alex.id, spaceId, { name: "Work" }, 201)).toBe(false);

      // Folder CRUD + projections.
      const folder = await store.folders.create(alex.id, spaceId, { name: "Projects", now: 300 });
      expect(folder.name).toBe("Projects");
      await store.folders.rename(alex.id, spaceId, folder.id, "Active Projects", 310);
      await store.folders.setIcon(alex.id, spaceId, folder.id, "folder", 320);
      const folders = await store.folders.list(spaceId);
      expect(folders).toHaveLength(1);
      expect(folders[0]?.name).toBe("Active Projects");
      expect(folders[0]?.icon).toBe("folder");

      // Note CRUD + local Yjs update + SQL title projection + catalog counts.
      const note = await store.notes.create(alex.id, spaceId, {
        parentId: folder.id,
        title: "First Note",
        now: 400,
      });
      expect(note.title).toBe("First Note");
      expect(note.parentId).toBe(folder.id);

      const doc = new NoteDoc(note.state);
      let delta: Uint8Array | undefined;
      doc.onEdit((u) => {
        delta = u;
      });
      doc.title = "Renamed Note";
      doc.destroy();
      if (!delta) throw new Error("Expected Yjs delta");

      const edited = await store.notes.saveLocalUpdate(alex.id, spaceId, note.id, delta, 450);
      expect(edited.title).toBe("Renamed Note");

      // Catalog counts come directly from SQL projections.
      const summaries = await store.spaces.listForAccount(alex.id);
      expect(summaries).toHaveLength(1);
      expect(summaries[0]?.name).toBe("Work");
      expect(summaries[0]?.folderCount).toBe(1);
      expect(summaries[0]?.noteCount).toBe(1);

      // Trash and restore.
      await store.notes.delete(alex.id, spaceId, note.id, 500);
      expect(await store.notes.list(spaceId)).toHaveLength(0);
      expect((await store.notes.listTrash(spaceId)).map(({ item }) => item)).toEqual([{ kind: "note", id: note.id }]);
      await store.notes.restore(alex.id, spaceId, note.id, 510);
      expect(await store.notes.list(spaceId)).toHaveLength(1);

      // Permanent erase clears state and excludes note from live listing.
      await store.notes.markErased(spaceId, note.id, 520);
      expect(await store.notes.list(spaceId)).toHaveLength(0);
      await expect(store.notes.saveLocalUpdate(alex.id, spaceId, note.id, delta, 530)).rejects.toThrow("erased");

      // Membership log append is idempotent.
      const keys = await newUserKeys();
      const { entry } = await writeOpenEntry(spaceId, { id: alex.userId, username: alex.username, keys });
      await store.membership.append(spaceId, [{ number: 1, entry: entry.bytes, signature: entry.signature }]);
      await store.membership.append(spaceId, [{ number: 1, entry: entry.bytes, signature: entry.signature }]);
      expect(await store.membership.latestNumber(spaceId)).toBe(1);
      expect(await store.membership.list(spaceId)).toHaveLength(1);

      // TOFU known-users pinning (E11): same keys succeed, changed keys fail without overwriting.
      const pin1 = await store.knownUsers.pin({
        serverOrigin: origin,
        userId: alex.userId,
        username: "alex",
        displayName: "Alex",
        signingKey: keys.signing.publicKey,
        encryptionKey: keys.encryption.publicKey,
        now: 600,
      });
      expect(pin1.ok).toBe(true);

      const pinSame = await store.knownUsers.pin({
        serverOrigin: origin,
        userId: alex.userId,
        username: "alex",
        displayName: "Alex Updated",
        signingKey: keys.signing.publicKey,
        encryptionKey: keys.encryption.publicKey,
        now: 610,
      });
      expect(pinSame.ok).toBe(true);
      expect((await store.knownUsers.get(origin, alex.userId))?.displayName).toBe("Alex Updated");

      const otherKeys = await newUserKeys();
      const pinMismatch = await store.knownUsers.pin({
        serverOrigin: origin,
        userId: alex.userId,
        username: "alex",
        displayName: "Spoof",
        signingKey: otherKeys.signing.publicKey,
        encryptionKey: otherKeys.encryption.publicKey,
        now: 620,
      });
      expect(pinMismatch).toEqual({ ok: false, reason: "key-mismatch" });
      expect((await store.knownUsers.get(origin, alex.userId))?.displayName).toBe("Alex Updated");
    } finally {
      await store.close();
    }
  });

  it("coalesces Yjs outbox updates per document up to 4 MB and splits above 4 MB", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const origin = "https://notes.example";
      const alex = await store.accounts.upsert(makeAccount(origin, "alex"));
      const spaceId = randomUUID();
      await store.spaces.ensureRemote({ id: spaceId, accountId: alex.id, serverOrigin: origin });

      const note = await store.notes.create(alex.id, spaceId, { title: "A", now: 100 });
      // Clear the tree outbox item so we inspect only note coalescing.
      const beforeNoteEdits = await store.outbox.listPending(alex.id, spaceId);
      await store.outbox.acknowledge(beforeNoteEdits.filter((i) => i.document === treeDocument).map((i) => i.id));

      // Apply 3 small sequential edits -> coalesces into ONE outbox item whose merged update reproduces final title.
      const doc = new NoteDoc(note.state);
      const deltas: Uint8Array[] = [];
      doc.onEdit((u) => deltas.push(u));
      doc.title = "AB";
      doc.title = "ABC";
      doc.title = "ABCD";
      doc.destroy();

      for (const delta of deltas) {
        await store.notes.saveLocalUpdate(alex.id, spaceId, note.id, delta, 200);
      }

      const coalesced = await store.outbox.listPending(alex.id, spaceId);
      expect(coalesced).toHaveLength(1);
      expect(coalesced[0]?.document).toBe(note.id);
      const replay = new NoteDoc(coalesced[0]?.content ?? new Uint8Array());
      expect(replay.title).toBe("ABCD");
      replay.destroy();

      // A payload exceeding MAX_OUTBOX_COALESCE_BYTES starts a second outbox row instead of coalescing past 4 MB.
      const bigDelta = new Uint8Array(MAX_OUTBOX_COALESCE_BYTES);
      await store.outbox.enqueueChange(alex.id, spaceId, note.id, bigDelta, 1, 300);
      const afterBig = await store.outbox.listPending(alex.id, spaceId);
      expect(afterBig).toHaveLength(2);
      expect(afterBig[1]?.content.byteLength).toBe(MAX_OUTBOX_COALESCE_BYTES);

      // A change after a checkpoint must NOT coalesce behind the checkpoint.
      await store.outbox.acknowledge(afterBig.map((i) => i.id));
      await store.outbox.enqueueChange(alex.id, spaceId, note.id, deltas[0] ?? new Uint8Array([0]), 1, 310);
      await store.outbox.enqueueCheckpoint(alex.id, spaceId, note.id, note.state, 2, 320);
      await store.outbox.enqueueChange(alex.id, spaceId, note.id, deltas[1] ?? new Uint8Array([0]), 2, 330);
      const interleaved = await store.outbox.listPending(alex.id, spaceId);
      expect(interleaved.map((i) => i.kind)).toEqual(["change", "checkpoint", "change"]);
    } finally {
      await store.close();
    }
  });

  it("shares one local Space copy across multiple Accounts while keeping outboxes isolated (N1)", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const origin = "https://notes.example";
      const alex = await store.accounts.upsert(makeAccount(origin, "alex"));
      const sam = await store.accounts.upsert(makeAccount(origin, "sam"));

      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Shared", now: 100 });
      await store.spaces.attachAccount(sam.id, spaceId, "editor");

      // Both Accounts see the exact same Space and Note.
      const note = await store.notes.create(alex.id, spaceId, { title: "From Alex", now: 200 });
      expect((await store.spaces.listForAccount(alex.id)).map((s) => s.id)).toEqual([spaceId]);
      expect((await store.spaces.listForAccount(sam.id)).map((s) => s.id)).toEqual([spaceId]);

      // Sam edits the shared Note -> Sam's outbox gets Sam's edit; Alex's outbox stays untouched.
      const doc = new NoteDoc(note.state);
      let samDelta: Uint8Array | undefined;
      doc.onEdit((u) => {
        samDelta = u;
      });
      doc.title = "Edited by Sam";
      doc.destroy();
      if (!samDelta) throw new Error("Expected delta");
      await store.notes.saveLocalUpdate(sam.id, spaceId, note.id, samDelta, 250);

      const alexOutbox = await store.outbox.listPending(alex.id, spaceId);
      const samOutbox = await store.outbox.listPending(sam.id, spaceId);
      expect(alexOutbox.map((item) => item.document)).toEqual([nameDocument, treeDocument, note.id]);
      expect(samOutbox.map((item) => item.document)).toEqual([note.id]);

      // Detaching Alex clears Alex's outbox but keeps the shared local Space and Note alive for Sam.
      await store.spaces.detachAccount(alex.id, spaceId);
      expect(await store.spaces.listForAccount(alex.id)).toHaveLength(0);
      expect(await store.outbox.countPending(alex.id, spaceId)).toBe(0);
      expect((await store.notes.get(spaceId, note.id))?.title).toBe("Edited by Sam");

      // Detaching Sam (the last Account) removes the shared local Space and cascades Notes/Folders.
      await store.spaces.detachAccount(sam.id, spaceId);
      expect(await store.spaces.get(spaceId)).toBeUndefined();
      expect(await store.notes.get(spaceId, note.id)).toBeUndefined();
    } finally {
      await store.close();
    }
  });

  it("rolls back note + tree + outbox atomically when a tree edit is invalid", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const origin = "https://notes.example";
      const alex = await store.accounts.upsert(makeAccount(origin, "alex"));
      const spaceId = randomUUID();
      await store.spaces.ensureRemote({ id: spaceId, accountId: alex.id, serverOrigin: origin });

      // Creating a Note under a non-existent parent Folder fails inside applyTreeEditTx and rolls back the Note insert.
      const missingFolder = randomUUID();
      const orphanId = randomUUID();
      await expect(
        store.notes.create(alex.id, spaceId, { id: orphanId, parentId: missingFolder, title: "Orphan" }),
      ).rejects.toThrow();

      expect(await store.notes.get(spaceId, orphanId)).toBeUndefined();
      expect(await store.outbox.countPending(alex.id, spaceId)).toBe(0);
    } finally {
      await store.close();
    }
  });

  it("handles remote CRDT merges (edit beats delete, erase tombstones) and accounts.remove cascade", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const origin = "https://notes.example";
      const alex = await store.accounts.upsert(makeAccount(origin, "alex"));
      const sam = await store.accounts.upsert(makeAccount(origin, "sam"));
      const spaceId = randomUUID();
      await store.spaces.ensureRemote({ id: spaceId, accountId: alex.id, serverOrigin: origin });

      // Simulate a remote tree adding noteA and noteB, then deleting noteA (seeing empty state) and erasing noteB.
      const noteA = randomUUID();
      const noteB = randomUUID();
      const remoteTree = new SpaceTree(emptyTreeState, 1001);
      const states = new Map<string, Uint8Array | "erased">([
        [noteA, emptyNoteState],
        [noteB, emptyNoteState],
      ]);
      remoteTree.edit({ type: "addNote", id: noteA, parent: null, at: 10 }, (id) => states.get(id));
      remoteTree.edit({ type: "addNote", id: noteB, parent: null, at: 10 }, (id) => states.get(id));
      remoteTree.edit({ type: "delete", item: { kind: "note", id: noteA }, at: 20 }, (id) => states.get(id));
      remoteTree.edit({ type: "delete", item: { kind: "note", id: noteB }, at: 20 }, (id) => states.get(id));
      remoteTree.edit({ type: "erase", item: { kind: "note", id: noteB } }, (id) => states.get(id));
      const treeState = remoteTree.state;
      remoteTree.destroy();

      await store.notes.applyRemoteTreeUpdate(spaceId, treeState, 100);

      // Before noteA's state is loaded, SpaceTree keeps it live (unloaded-note safety); noteB is erased.
      expect((await store.notes.get(spaceId, noteA))?.deletedAt).toBeNull();
      // A second tree projection before noteA's content arrives must still treat noteA as unloaded (not trashed).
      await store.folders.create(alex.id, spaceId, { name: "Trigger Reproject", now: 120 });
      expect((await store.notes.get(spaceId, noteA))?.deletedAt).toBeNull();

      const erasedB = await store.notes.get(spaceId, noteB);
      expect(erasedB?.erased).toBe(true);
      expect(erasedB?.title).toBe("");

      // markErased on an unseen Note ID creates an erased tombstone so later remote updates are ignored.
      const unseenErased = randomUUID();
      await store.notes.markErased(spaceId, unseenErased, 130);
      expect((await store.notes.get(spaceId, unseenErased))?.erased).toBe(true);

      // Once noteA's initial (empty) state arrives, reprojectTreeTx sees it matches the deletion snapshot -> trashed.
      const trashedA = await store.notes.applyRemoteNoteUpdate(spaceId, noteA, emptyNoteState, 150);
      expect(trashedA.deletedAt).toBe(20);

      // A remote edit to noteA beats the deletion and resurrects noteA in SQL projections.
      const remoteDoc = new NoteDoc(emptyNoteState);
      remoteDoc.title = "Resurrected";
      const noteUpdate = remoteDoc.state;
      remoteDoc.destroy();

      const revived = await store.notes.applyRemoteNoteUpdate(spaceId, noteA, noteUpdate, 200);
      expect(revived.title).toBe("Resurrected");
      expect(revived.deletedAt).toBeNull();
      expect((await store.notes.list(spaceId)).map((n) => n.id)).toEqual([noteA]);

      // A remote update to erased noteB is ignored.
      const ignoredB = await store.notes.applyRemoteNoteUpdate(spaceId, noteB, noteUpdate, 210);
      expect(ignoredB.erased).toBe(true);
      expect(ignoredB.title).toBe("");

      // accounts.remove keeps shared Spaces alive while dropping orphaned Spaces.
      const soloSpaceId = randomUUID();
      await store.spaces.create({ id: soloSpaceId, accountId: alex.id, serverOrigin: origin, name: "Solo" });
      await store.spaces.attachAccount(sam.id, spaceId, "editor");

      await store.accounts.remove(alex.id);
      expect(await store.spaces.get(soloSpaceId)).toBeUndefined();
      expect(await store.spaces.get(spaceId)).toBeDefined();
    } finally {
      await store.close();
    }
  });

  it("keeps each Note's outgoing links in step with its body and lists the live Notes linking back", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const alex = await store.accounts.upsert(makeAccount("https://notes.example", "alex"));
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: "https://notes.example", name: "P" });
      const [trip, packing, journal] = await Promise.all(
        ["Trip", "Packing", "Journal"].map((title) => store.notes.create(alex.id, spaceId, { title, now: 10 })),
      );
      if (trip === undefined || packing === undefined || journal === undefined) throw new Error("Notes missing.");
      const backlinks = async (noteId: string) =>
        (await store.notes.linkedFrom(spaceId, noteId)).map((note) => note.title);
      const outgoing = async (noteId: string) =>
        (
          await driver.query(`select to_note_id from note_links where space_id = ? and from_note_id = ?`, [
            spaceId,
            noteId,
          ])
        ).length;

      // A self-link is never a backlink, and repeating a link stores it once.
      expect(await saveBody(store, alex.id, spaceId, trip.id, [linkTo(packing.id), mentionOf(trip.id)], 100)).toBe(
        true,
      );
      expect(await saveBody(store, alex.id, spaceId, trip.id, [linkTo(packing.id), linkTo(packing.id)], 110)).toBe(
        false,
      );
      expect(await backlinks(packing.id)).toEqual(["Trip"]);
      expect(await backlinks(trip.id)).toEqual([]);
      expect(await outgoing(trip.id)).toBe(1);

      // Most recently updated first, ties broken by ID.
      expect(await saveBody(store, alex.id, spaceId, journal.id, [mentionOf(packing.id)], 200)).toBe(true);
      expect(await backlinks(packing.id)).toEqual(["Journal", "Trip"]);
      await saveBody(store, alex.id, spaceId, trip.id, [linkTo(packing.id), { type: "paragraph" }], 200);
      const tied = [trip, journal].sort((a, b) => a.id.localeCompare(b.id)).map((note) => note.title);
      expect(await backlinks(packing.id)).toEqual(tied);

      // Removing the link removes the backlink.
      expect(await saveBody(store, alex.id, spaceId, trip.id, [{ type: "paragraph" }], 300)).toBe(true);
      expect(await backlinks(packing.id)).toEqual(["Journal"]);

      // A deleted source Note hides its links until restored; an erased one drops them.
      await store.notes.delete(alex.id, spaceId, journal.id, 400);
      expect(await backlinks(packing.id)).toEqual([]);
      await store.notes.restore(alex.id, spaceId, journal.id, 410);
      expect(await backlinks(packing.id)).toEqual(["Journal"]);
      await store.notes.markErased(spaceId, journal.id, 420);
      expect(await backlinks(packing.id)).toEqual([]);
      expect(await outgoing(journal.id)).toBe(0);

      // A remote edit, even one creating its Note, brings its links along.
      const remote = randomUUID();
      await store.notes.applyRemoteNoteUpdate(spaceId, remote, bodyUpdate(emptyNoteState, [linkTo(packing.id)]), 500);
      expect(await outgoing(remote)).toBe(1);
      await store.notes.applyRemoteNoteUpdate(spaceId, trip.id, bodyUpdate(trip.state, [linkTo(journal.id)]), 510);
      expect(await outgoing(trip.id)).toBe(1);
      expect(await backlinks(journal.id)).toEqual(["Trip"]);
    } finally {
      await store.close();
    }
  });

  it("indexes the links and Attachments of Notes stored before version 3 when it upgrades", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const alex = await store.accounts.upsert(makeAccount("https://notes.example", "alex"));
      const spaceId = randomUUID();
      await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: "https://notes.example", name: "P" });
      const [trip, packing] = await Promise.all(
        ["Trip", "Packing"].map((title) => store.notes.create(alex.id, spaceId, { title, now: 10 })),
      );
      if (trip === undefined || packing === undefined) throw new Error("Notes missing.");
      const attachment = randomUUID();
      const picture: BlockJson = { type: "image", attrs: { attachment, src: null, alt: null } };
      await saveBody(store, alex.id, spaceId, trip.id, [mentionOf(packing.id), mentionOf(trip.id), picture], 100);
      const indexed = async () => ({
        links: await driver.query(`select from_note_id, to_note_id from note_links where space_id = ?`, [spaceId]),
        attachments: await driver.query(`select note_id, attachment_id from note_attachments where space_id = ?`, [
          spaceId,
        ]),
      });
      const current = await indexed();

      // A version 2 store had no link index, and one written before version 2 kept no Attachment index either.
      await driver.execute(`drop table note_links`);
      await driver.execute(`delete from note_attachments`);
      await driver.execute(`pragma user_version = 2`);
      await openStore(driver);

      expect(await indexed()).toEqual(current);
      expect(current).toEqual({
        links: [{ from_note_id: trip.id, to_note_id: packing.id }],
        attachments: [{ note_id: trip.id, attachment_id: attachment }],
      });
      expect((await store.notes.linkedFrom(spaceId, packing.id)).map((note) => note.title)).toEqual(["Trip"]);
    } finally {
      await store.close();
    }
  });
});
