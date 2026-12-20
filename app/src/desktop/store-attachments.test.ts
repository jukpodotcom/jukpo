import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { attachmentBlockTypes, emptyNoteState, NoteDoc, noteLinkTypes, type BlockJson } from "@jukpo/core/note-doc";
import type { AttachmentStub } from "@jukpo/core/record";
import { emptyTreeState, SpaceTree } from "@jukpo/core/space-tree";
import { parseEncryptionKey, parseSigningKey } from "@jukpo/core/user-keys";
import { afterEach, describe, expect, it } from "vitest";
import { openStore, STORE_SCHEMA_VERSION, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function addAccount(store: Store, username: string): Promise<string> {
  const account = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: "https://notes.example",
    serverName: "The House",
    userId: randomUUID(),
    username,
    displayName: username,
    role: "user",
  });
  return account.id;
}

async function seed(store: Store): Promise<{ accountId: string; spaceId: string }> {
  const account = { id: await addAccount(store, "alex") };
  const spaceId = randomUUID();
  await store.spaces.create({
    id: spaceId,
    accountId: account.id,
    serverOrigin: "https://notes.example",
    name: "Personal",
    color: null,
    icon: null,
  });
  return { accountId: account.id, spaceId };
}

function stubFor(spaceId: string, attachmentId: string, number: number): AttachmentStub {
  return {
    space: spaceId,
    document: attachmentId,
    id: randomUUID(),
    key: 1,
    author: randomUUID(),
    read: number - 1,
    number,
    at: 5_000 + number,
    signature: new Uint8Array(64),
  };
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

const imageOf = (attachment: string): BlockJson => ({ type: attachmentBlockTypes.image, attrs: { attachment } });
const fileOf = (attachment: string): BlockJson => ({ type: attachmentBlockTypes.file, attrs: { attachment } });

describe("attachments store", () => {
  it("migrates a version 1 database to the current version and keeps its Notes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-store-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openStore(createDesktopSqlDriver(file));
    const { accountId, spaceId } = await seed(first);
    const note = await first.notes.create(accountId, spaceId, { title: "Kept" });
    await first.close();

    const downgrade = createDesktopSqlDriver(file);
    await downgrade.execute("drop table note_tasks");
    await downgrade.execute("drop table note_links");
    await downgrade.execute("drop table note_attachments");
    await downgrade.execute("drop table attachments");
    await downgrade.execute("pragma user_version = 1");
    await downgrade.close();

    const store = await openStore(createDesktopSqlDriver(file));
    try {
      expect(STORE_SCHEMA_VERSION).toBe(14);
      expect((await store.notes.get(spaceId, note.id))?.title).toBe("Kept");
      const attachmentId = randomUUID();
      await store.attachments.recordLocal({ accountId, spaceId, id: attachmentId, name: "a", mime: "b", size: 1 });
      await store.attachments.setNoteAttachments(spaceId, note.id, [attachmentId]);
      expect(await store.attachments.refCount(spaceId, attachmentId)).toBe(1);
      const linker = await store.notes.create(accountId, spaceId, { title: "Linker" });
      const link: BlockJson = { type: noteLinkTypes.block, attrs: { note: note.id } };
      await store.notes.saveLocalUpdate(accountId, spaceId, linker.id, bodyUpdate(linker.state, [link]));
      expect((await store.notes.linkedFrom(spaceId, note.id)).map((item) => item.id)).toEqual([linker.id]);
      const taskList: BlockJson = {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph", content: [{ type: "text", text: "Buy film" }] }],
          },
          {
            type: "taskItem",
            attrs: { checked: true },
            content: [{ type: "paragraph", content: [{ type: "text", text: "Pack tripod" }] }],
          },
        ],
      };
      await store.notes.saveLocalUpdate(accountId, spaceId, note.id, bodyUpdate(note.state, [taskList]));
      expect(await store.notes.tasks(spaceId)).toEqual([
        { noteId: note.id, index: 0, text: "Buy film", checked: false },
        { noteId: note.id, index: 1, text: "Pack tripod", checked: true },
      ]);
      await store.notes.delete(accountId, spaceId, note.id);
      expect(await store.notes.tasks(spaceId)).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("backfills tasks on the v4 to v5 migration and refreshes or drops task links on rename and erase", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-store-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openStore(createDesktopSqlDriver(file));
    const { accountId, spaceId } = await seed(first);
    const target = await first.notes.create(accountId, spaceId, { title: "Budget" });
    const source = await first.notes.create(accountId, spaceId, { title: "Checklist" });
    const taskList: BlockJson = {
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: false },
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Review " },
                { type: noteLinkTypes.mention, attrs: { note: target.id } },
                { type: "text", text: " today" },
              ],
            },
          ],
        },
      ],
    };
    await first.notes.saveLocalUpdate(accountId, spaceId, source.id, bodyUpdate(source.state, [taskList]));
    await first.close();

    // Downgrade to schema v4 (dropping note_tasks) and verify v4 -> v5 backfill reconstructs tasks with linked titles.
    const downgrade = createDesktopSqlDriver(file);
    await downgrade.execute("drop table note_tasks");
    await downgrade.execute("pragma user_version = 4");
    await downgrade.close();

    const driver = createDesktopSqlDriver(file);
    const store = await openStore(driver);
    try {
      expect(await store.notes.tasks(spaceId)).toEqual([
        { noteId: source.id, index: 0, text: "Review Budget today", checked: false },
      ]);

      // Renaming the linked Page updates the task label; erasing it removes its title from the linking Page's task.
      const renamedDoc = new NoteDoc(target.state);
      let renameDelta: Uint8Array | undefined;
      renamedDoc.onEdit((delta) => {
        renameDelta = delta;
      });
      renamedDoc.title = "Q4 Budget";
      renamedDoc.destroy();
      await store.notes.saveLocalUpdate(accountId, spaceId, target.id, renameDelta ?? new Uint8Array());
      expect(await store.notes.tasks(spaceId)).toEqual([
        { noteId: source.id, index: 0, text: "Review Q4 Budget today", checked: false },
      ]);

      await store.notes.markErased(spaceId, target.id);
      expect(await store.notes.tasks(spaceId)).toEqual([
        { noteId: source.id, index: 0, text: "Review today", checked: false },
      ]);

      // Erasing the source Page removes its rows from note_tasks on disk.
      await store.notes.markErased(spaceId, source.id);
      expect(await driver.query("select note_id from note_tasks where space_id = ?", [spaceId])).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("tracks last_edited_by across local edits, remote edits, and v5 -> v6 solo-Space backfill", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-store-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openStore(createDesktopSqlDriver(file));
    const { accountId, spaceId } = await seed(first);
    const localNote = await first.notes.create(accountId, spaceId, { title: "Local page" });
    const remoteNote = await first.notes.create(accountId, spaceId, { title: "Remote page" });
    const erasedNote = await first.notes.create(accountId, spaceId, { title: "Erased page" });
    await first.notes.markErased(spaceId, erasedNote.id);

    const collaboratorId = randomUUID();
    const signingKey = parseSigningKey(new Uint8Array(32).fill(1));
    const encryptionKey = parseEncryptionKey(new Uint8Array(32).fill(2));
    if (!signingKey || !encryptionKey) throw new Error("expected valid test keys");
    await first.knownUsers.pin({
      serverOrigin: "https://notes.example",
      userId: collaboratorId,
      username: "grace",
      displayName: "Grace Hopper",
      signingKey,
      encryptionKey,
    });
    const remoteEdit = bodyUpdate(remoteNote.state, [
      { type: "paragraph", content: [{ type: "text", text: "Collaborator edit" }] },
    ]);
    const editTime = Date.now() + 10;
    await first.notes.applyRemoteNoteUpdate(spaceId, remoteNote.id, remoteEdit, editTime, collaboratorId);
    // A redundant checkpoint at a later time preserves updated_at and last_edited_by.
    const afterRemote = await first.notes.get(spaceId, remoteNote.id);
    await first.notes.applyRemoteNoteUpdate(
      spaceId,
      remoteNote.id,
      afterRemote?.state ?? emptyNoteState,
      editTime + 5000,
      randomUUID(),
      "checkpoint",
    );

    const recent = await first.notes.recentAcrossSpaces([accountId], 20);
    expect(
      recent.map((page) => ({
        id: page.noteId,
        editedBy: page.editedBy,
        editorName: page.editorName,
        updatedAt: page.updatedAt,
      })),
    ).toEqual([
      { id: remoteNote.id, editedBy: "other", editorName: "Grace Hopper", updatedAt: editTime },
      { id: localNote.id, editedBy: "you", editorName: null, updatedAt: localNote.updatedAt },
    ]);

    // An echoed "change" record whose bytes are already merged still converges to the authoritative server
    // timestamp/author.
    const ownerRow = await first.accounts.get(accountId);
    const echoTime = editTime + 20;
    await first.notes.applyRemoteNoteUpdate(
      spaceId,
      remoteNote.id,
      afterRemote?.state ?? emptyNoteState,
      echoTime,
      ownerRow?.userId,
      "change",
    );
    expect((await first.notes.recentAcrossSpaces([accountId], 1))[0]).toMatchObject({
      noteId: remoteNote.id,
      editedBy: "you",
      updatedAt: echoTime,
    });

    // A collaborator with a blank displayName falls back to username; an unknown collaborator resolves to null;
    // saving a local edit flips attribution back to "you".
    const usernameOnlyId = randomUUID();
    await first.knownUsers.pin({
      serverOrigin: "https://notes.example",
      userId: usernameOnlyId,
      username: "ada",
      displayName: "   ",
      signingKey,
      encryptionKey,
    });
    const secondEdit = bodyUpdate(afterRemote?.state ?? emptyNoteState, [
      { type: "paragraph", content: [{ type: "text", text: "Second edit" }] },
    ]);
    await first.notes.applyRemoteNoteUpdate(spaceId, remoteNote.id, secondEdit, echoTime + 10, usernameOnlyId);
    expect((await first.notes.recentAcrossSpaces([accountId], 1, "other"))[0]).toMatchObject({
      noteId: remoteNote.id,
      editedBy: "other",
      editorName: "ada",
    });
    const afterSecond = await first.notes.get(spaceId, remoteNote.id);
    const unpinnedEdit = bodyUpdate(afterSecond?.state ?? emptyNoteState, [
      { type: "paragraph", content: [{ type: "text", text: "Unpinned collaborator edit" }] },
    ]);
    await first.notes.applyRemoteNoteUpdate(spaceId, remoteNote.id, unpinnedEdit, echoTime + 15, randomUUID());
    expect((await first.notes.recentAcrossSpaces([accountId], 1, "other"))[0]).toMatchObject({
      noteId: remoteNote.id,
      editedBy: "other",
      editorName: null,
    });
    const afterUnpinned = await first.notes.get(spaceId, remoteNote.id);
    const localReply = bodyUpdate(afterUnpinned?.state ?? emptyNoteState, [
      { type: "paragraph", content: [{ type: "text", text: "Local reply" }] },
    ]);
    await first.notes.saveLocalUpdate(accountId, spaceId, remoteNote.id, localReply, echoTime + 20);
    expect((await first.notes.recentAcrossSpaces([accountId], 1))[0]).toMatchObject({
      noteId: remoteNote.id,
      editedBy: "you",
      editorName: null,
    });

    // Remote tree changes attribute newly projected blank Pages to `authorId`,
    // while tree checkpoints leave them unknown.
    const blankChangeId = randomUUID();
    const blankCheckpointId = randomUUID();
    const remoteTree = new SpaceTree(emptyTreeState);
    try {
      const changeDelta = remoteTree.edit(
        { type: "addNote", id: blankChangeId, parent: null, at: echoTime + 22 },
        () => undefined,
      );
      await first.notes.applyRemoteTreeUpdate(spaceId, changeDelta ?? new Uint8Array(), echoTime + 22, collaboratorId);
      const checkpointDelta = remoteTree.edit(
        { type: "addNote", id: blankCheckpointId, parent: null, at: echoTime + 24 },
        () => undefined,
      );
      await first.notes.applyRemoteTreeUpdate(spaceId, checkpointDelta ?? new Uint8Array(), echoTime + 24);
    } finally {
      remoteTree.destroy();
    }
    const stubRows = (await first.notes.recentAcrossSpaces([accountId], 10)).filter(
      (page) => page.noteId === blankChangeId || page.noteId === blankCheckpointId,
    );
    expect(stubRows.map((page) => ({ id: page.noteId, editedBy: page.editedBy, editorName: page.editorName }))).toEqual(
      [
        { id: blankCheckpointId, editedBy: "unknown", editorName: null },
        { id: blankChangeId, editedBy: "other", editorName: "Grace Hopper" },
      ],
    );

    // Filtering by editor applies before limit, so older collaborator edits stay visible behind newer local pages.
    const collabOnly = await first.notes.create(accountId, spaceId, { title: "Collab page", now: echoTime + 30 });
    const collabDelta = bodyUpdate(collabOnly.state, [
      { type: "paragraph", content: [{ type: "text", text: "From Grace" }] },
    ]);
    await first.notes.applyRemoteNoteUpdate(spaceId, collabOnly.id, collabDelta, echoTime + 40, collaboratorId);
    for (let i = 0; i < 3; i++) {
      await first.notes.create(accountId, spaceId, { title: `Newer ${i}`, now: echoTime + 100 + i });
    }
    const othersOnly = await first.notes.recentAcrossSpaces([accountId], 2, "other");
    expect(othersOnly.map((page) => page.noteId)).toEqual([collabOnly.id, blankChangeId]);

    // Two local accounts sharing one Space deduplicate to the editing account ("you"),
    // and v5 -> v6 skips shared Spaces.
    const secondAccountId = await addAccount(first, "bob");
    const sharedSpaceId = randomUUID();
    await first.spaces.create({
      id: sharedSpaceId,
      accountId,
      serverOrigin: "https://notes.example",
      name: "Shared",
      role: "owner",
    });
    await first.spaces.attachAccount(secondAccountId, sharedSpaceId, "editor");
    const sharedNote = await first.notes.create(secondAccountId, sharedSpaceId, {
      title: "Shared note",
      now: echoTime + 200,
    });
    expect(await first.notes.recentAcrossSpaces([accountId, secondAccountId], 1, "you")).toMatchObject([
      { noteId: sharedNote.id, accountId: secondAccountId, editedBy: "you" },
    ]);
    expect(
      (await first.notes.recentAcrossSpaces([accountId, secondAccountId], 20, "other")).some(
        (page) => page.noteId === sharedNote.id,
      ),
    ).toBe(false);
    await first.close();

    // Downgrade to schema v5 (clearing last_edited_by) and verify v5 -> v6 backfills solo-owner Spaces
    // but skips shared Spaces.
    const downgrade = createDesktopSqlDriver(file);
    await downgrade.execute("update notes set last_edited_by = null");
    await downgrade.execute("pragma user_version = 5");
    await downgrade.close();

    const reopened = await openStore(createDesktopSqlDriver(file));
    try {
      const soloPages = (await reopened.notes.recentAcrossSpaces([accountId], 20)).filter(
        (page) => page.spaceId === spaceId,
      );
      expect(soloPages.every((page) => page.editedBy === "you")).toBe(true);
      const sharedPages = (await reopened.notes.recentAcrossSpaces([accountId, secondAccountId], 20)).filter(
        (page) => page.spaceId === sharedSpaceId,
      );
      expect(sharedPages.map((page) => page.editedBy)).toEqual(["unknown"]);
    } finally {
      await reopened.close();
    }
  });

  it("migrates a version 2 database to the current version without touching its Attachments", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-store-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openStore(createDesktopSqlDriver(file));
    const { accountId, spaceId } = await seed(first);
    const note = await first.notes.create(accountId, spaceId, { title: "Kept" });
    const attachmentId = randomUUID();
    await first.attachments.recordLocal({ accountId, spaceId, id: attachmentId, name: "a", mime: "b", size: 1 });
    await first.attachments.setNoteAttachments(spaceId, note.id, [attachmentId]);
    await first.close();

    const downgrade = createDesktopSqlDriver(file);
    await downgrade.execute("drop table note_links");
    await downgrade.execute("pragma user_version = 2");
    await downgrade.close();

    const store = await openStore(createDesktopSqlDriver(file));
    try {
      expect(await store.attachments.refCount(spaceId, attachmentId)).toBe(1);
      expect(await store.notes.linkedFrom(spaceId, note.id)).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("keeps a Note's Attachment references in step with its image and file Blocks", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seed(store);
      const note = await store.notes.create(accountId, spaceId, { title: "Trip" });
      const [photo, scan, later] = [randomUUID(), randomUUID(), randomUUID()];
      const refs = async () => Promise.all([photo, scan, later].map((id) => store.attachments.refCount(spaceId, id)));
      const save = async (blocks: BlockJson[]) => {
        const current = await store.notes.get(spaceId, note.id);
        const update = bodyUpdate(current?.state ?? emptyNoteState, blocks);
        return store.notes.saveLocalUpdate(accountId, spaceId, note.id, update);
      };

      // A local add is staged: nothing references it until a saved body shows it.
      await store.attachments.recordLocal({ accountId, spaceId, id: photo, name: "a", mime: "b", size: 1 });
      expect(await refs()).toEqual([0, 0, 0]);

      const saved = await save([imageOf(photo), { type: "callout", content: [fileOf(scan), imageOf(photo)] }]);
      expect(saved).toMatchObject({ linksChanged: false, attachmentsAdded: true });
      expect(await refs()).toEqual([1, 1, 0]);

      const dropped = await save([
        { type: attachmentBlockTypes.image, attrs: { src: "https://example.com/web.png" } },
        fileOf(scan),
      ]);
      expect(dropped.attachmentsAdded).toBe(false);
      expect(await refs()).toEqual([0, 1, 0]);
      expect((await store.attachments.listUnreferenced(spaceId)).map((item) => item.id)).toEqual([photo]);

      // A remote edit can name an Attachment whose stub has not arrived yet.
      const current = await store.notes.get(spaceId, note.id);
      const remote = bodyUpdate(current?.state ?? emptyNoteState, [fileOf(scan), imageOf(later)]);
      await store.notes.applyRemoteNoteUpdate(spaceId, note.id, remote);
      expect(await refs()).toEqual([0, 1, 1]);

      await store.notes.markErased(spaceId, note.id);
      expect(await refs()).toEqual([0, 0, 0]);
    } finally {
      await store.close();
    }
  });

  it("offers a staged local Attachment for upload only once a Note shows it, then marks it uploaded", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seed(store);
      const note = await store.notes.create(accountId, spaceId, { title: "Trip" });
      const first = randomUUID();
      const second = randomUUID();
      const stored = await store.attachments.recordLocal({
        accountId,
        spaceId,
        id: first,
        name: "photo.png",
        mime: "image/png",
        size: 3,
        now: 100,
      });
      expect(stored).toMatchObject({ id: first, name: "photo.png", state: "pending-upload", recordNumber: null });
      await store.attachments.recordLocal({
        accountId,
        spaceId,
        id: second,
        name: "b.txt",
        mime: "text/plain",
        size: 1,
        now: 200,
      });
      expect(await store.attachments.listPendingUploads(accountId, spaceId)).toEqual([]);
      expect(await store.attachments.refCount(spaceId, first)).toBe(0);

      await store.attachments.setNoteAttachments(spaceId, note.id, [second, first]);
      expect((await store.attachments.listPendingUploads(accountId, spaceId)).map((item) => item.id)).toEqual([
        first,
        second,
      ]);
      expect(await store.attachments.refCount(spaceId, first)).toBe(1);

      await store.attachments.markUploaded(spaceId, first, 7);
      expect(await store.attachments.get(spaceId, first)).toMatchObject({ state: "ready", recordNumber: 7 });
      expect((await store.attachments.listPendingUploads(accountId, spaceId)).map((item) => item.id)).toEqual([second]);
      // A stub echoed back for an Attachment this Device already holds never downgrades it.
      await store.attachments.recordRemoteStub(spaceId, stubFor(spaceId, first, 9));
      expect(await store.attachments.get(spaceId, first)).toMatchObject({ state: "ready", recordNumber: 7 });

      // A stub with another record ID does not finish a pending upload; one with its own record ID does.
      await store.attachments.recordRemoteStub(spaceId, stubFor(spaceId, second, 10));
      expect(await store.attachments.get(spaceId, second)).toMatchObject({ state: "pending-upload" });
      const pendingSecond = await store.attachments.get(spaceId, second);
      const ownStub = { ...stubFor(spaceId, second, 11), id: pendingSecond?.recordId ?? "" };
      await store.attachments.recordRemoteStub(spaceId, ownStub);
      expect(await store.attachments.get(spaceId, second)).toMatchObject({ state: "ready", recordNumber: 11 });
      expect(await store.attachments.listPendingUploads(accountId, spaceId)).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("records remote stubs without bytes and fills them in when downloaded", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seed(store);
      const id = randomUUID();
      const stub = stubFor(spaceId, id, 4);
      await store.attachments.recordRemoteStub(spaceId, stub);
      await store.attachments.recordRemoteStub(spaceId, stub);
      expect(await store.attachments.get(spaceId, id)).toEqual({
        spaceId,
        id,
        name: null,
        mime: null,
        size: null,
        state: "remote",
        recordId: stub.id,
        recordNumber: 4,
        createdAt: stub.at,
      });
      expect(await store.attachments.listPendingUploads(accountId, spaceId)).toEqual([]);

      const downloaded = await store.attachments.markDownloaded(spaceId, id, {
        recordId: stub.id,
        number: 4,
        at: stub.at,
        name: "scan.pdf",
        mime: "application/pdf",
        size: 12,
      });
      expect(downloaded).toMatchObject({ state: "ready", name: "scan.pdf", mime: "application/pdf", size: 12 });

      const unseen = randomUUID();
      const created = await store.attachments.markDownloaded(spaceId, unseen, {
        recordId: randomUUID(),
        number: 5,
        at: 1,
        name: "x",
        mime: "y",
        size: 0,
      });
      expect(created).toMatchObject({ id: unseen, state: "ready", recordNumber: 5 });
    } finally {
      await store.close();
    }
  });

  it("materializes Note references, counts them, lists unreferenced Attachments, and cascades with Notes", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId, spaceId } = await seed(store);
      const noteA = await store.notes.create(accountId, spaceId, { title: "A" });
      const noteB = await store.notes.create(accountId, spaceId, { title: "B" });
      const shared = randomUUID();
      const lonely = randomUUID();
      const early = randomUUID();
      await store.attachments.recordRemoteStub(spaceId, stubFor(spaceId, shared, 2));
      await store.attachments.recordRemoteStub(spaceId, stubFor(spaceId, lonely, 3));

      // A Note may name an Attachment whose stub has not arrived yet.
      await store.attachments.setNoteAttachments(spaceId, noteA.id, [shared, early, shared]);
      await store.attachments.setNoteAttachments(spaceId, noteB.id, [shared]);
      expect(await store.attachments.refCount(spaceId, shared)).toBe(2);
      expect(await store.attachments.refCount(spaceId, early)).toBe(1);
      expect(await store.attachments.refCount(spaceId, lonely)).toBe(0);
      expect((await store.attachments.listUnreferenced(spaceId)).map((item) => item.id)).toEqual([lonely]);

      await store.attachments.setNoteAttachments(spaceId, noteA.id, []);
      expect(await store.attachments.refCount(spaceId, shared)).toBe(1);
      expect(await store.attachments.refCount(spaceId, early)).toBe(0);

      // Note rows only disappear with their Space, and their references go with them.
      await store.accounts.remove(accountId);
      expect(await store.attachments.refCount(spaceId, shared)).toBe(0);
      expect(await store.attachments.get(spaceId, shared)).toBeUndefined();

      await store.attachments.remove(spaceId, lonely);
      expect(await store.attachments.get(spaceId, lonely)).toBeUndefined();
    } finally {
      await store.close();
    }
  });

  it("deletes a Note's references when its row is deleted", async () => {
    const driver = createDesktopSqlDriver(":memory:");
    const store = await openStore(driver);
    try {
      const { accountId, spaceId } = await seed(store);
      const note = await store.notes.create(accountId, spaceId, { title: "Gone" });
      const id = randomUUID();
      await store.attachments.recordLocal({ accountId, spaceId, id, name: "a", mime: "b", size: 1 });
      await store.attachments.setNoteAttachments(spaceId, note.id, [id]);
      await driver.execute("delete from notes where space_id = ? and id = ?", [spaceId, note.id]);
      expect(await store.attachments.refCount(spaceId, id)).toBe(0);
      expect((await store.attachments.listUnreferenced(spaceId)).map((item) => item.id)).toEqual([id]);
    } finally {
      await store.close();
    }
  });

  it("keeps a pending upload to the Account that added it and drops it when that Account leaves", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId: alex, spaceId } = await seed(store);
      const sam = await addAccount(store, "sam");
      await store.spaces.attachAccount(sam, spaceId, "editor");
      const note = await store.notes.create(alex, spaceId, { title: "Shared" });
      const [alexFile, samFile] = [randomUUID(), randomUUID()];
      const local = { spaceId, name: "a", mime: "b", size: 1 };
      await store.attachments.recordLocal({ ...local, accountId: alex, id: alexFile, now: 1 });
      await store.attachments.recordLocal({ ...local, accountId: sam, id: samFile, now: 2 });
      await store.attachments.setNoteAttachments(spaceId, note.id, [alexFile, samFile]);

      expect((await store.attachments.listPendingUploads(alex, spaceId)).map((item) => item.id)).toEqual([alexFile]);
      expect((await store.attachments.listPendingUploads(sam, spaceId)).map((item) => item.id)).toEqual([samFile]);

      expect(await store.spaces.detachAccount(alex, spaceId)).toEqual({
        spaceIds: [],
        attachments: [{ spaceId, id: alexFile }],
      });
      expect(await store.attachments.get(spaceId, alexFile)).toBeUndefined();
      expect((await store.attachments.listPendingUploads(sam, spaceId)).map((item) => item.id)).toEqual([samFile]);

      expect(await store.spaces.detachAccount(sam, spaceId)).toEqual({ spaceIds: [spaceId], attachments: [] });
      expect(await store.spaces.listIds()).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("names the Spaces and pending uploads removing an Account drops, keeping uploaded Attachments", async () => {
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      const { accountId: alex, spaceId: own } = await seed(store);
      const sam = await addAccount(store, "sam");
      const shared = randomUUID();
      await store.spaces.create({ id: shared, accountId: sam, serverOrigin: "https://notes.example", name: "Team" });
      await store.spaces.attachAccount(alex, shared, "editor");
      const [inOwn, pending, uploaded] = [randomUUID(), randomUUID(), randomUUID()];
      const local = { accountId: alex, name: "a", mime: "b", size: 1 };
      await store.attachments.recordLocal({ ...local, spaceId: own, id: inOwn });
      await store.attachments.recordLocal({ ...local, spaceId: shared, id: pending });
      await store.attachments.recordLocal({ ...local, spaceId: shared, id: uploaded });
      await store.attachments.markUploaded(shared, uploaded, 3);

      expect(await store.accounts.remove(alex)).toEqual({
        spaceIds: [own],
        attachments: [{ spaceId: shared, id: pending }],
      });
      expect(await store.attachments.get(shared, pending)).toBeUndefined();
      expect(await store.attachments.get(shared, uploaded)).toMatchObject({ state: "ready", recordNumber: 3 });
      expect(await store.spaces.listIds()).toEqual([shared]);
    } finally {
      await store.close();
    }
  });
});
