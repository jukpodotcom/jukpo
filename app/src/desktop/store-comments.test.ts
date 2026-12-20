import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeBase64 } from "@jukpo/core";
import { encodeCommentPayload, type CommentAnchor } from "@jukpo/core/comments";
import { treeDocument } from "@jukpo/core/record";
import { emptyTreeState, SpaceTree } from "@jukpo/core/space-tree";
import { afterEach, describe, expect, it } from "vitest";
import { openStore, STORE_SCHEMA_VERSION, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const origin = "https://notes.example";
const anchor: CommentAnchor = {
  fromRel: encodeBase64(Uint8Array.of(1)),
  toRel: encodeBase64(Uint8Array.of(2)),
  prefix: "",
  quote: "words",
  suffix: "",
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Account = { id: string; userId: string };

async function addAccount(store: Store, username: string, displayName = username): Promise<Account> {
  const userId = randomUUID();
  const account = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: origin,
    serverName: "The House",
    userId,
    username,
    displayName,
    role: "user",
  });
  return { id: account.id, userId };
}

/** A Space Alex owns with one filed Page, and Sam's Account holding it as a Reader on the same Device. */
async function seed(store: Store) {
  const alex = await addAccount(store, "alex", "Alex A");
  const sam = await addAccount(store, "sam");
  const spaceId = randomUUID();
  await store.spaces.create({ id: spaceId, accountId: alex.id, serverOrigin: origin, name: "Team" });
  await store.spaces.attachAccount(sam.id, spaceId, "reader");
  const note = await store.notes.create(alex.id, spaceId, { title: "Plan" });
  const initialOutbox = await store.outbox.listPending(alex.id, spaceId);
  await store.outbox.acknowledge(initialOutbox.map((item) => item.id));
  return { alex, sam, spaceId, noteId: note.id };
}

const create = (threadId: string, body: string) => encodeCommentPayload({ op: "create", threadId, anchor, body });
const reply = (threadId: string, body: string) => encodeCommentPayload({ op: "reply", threadId, body });

async function withStore(run: (store: Store) => Promise<void>): Promise<void> {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  try {
    await run(store);
  } finally {
    await store.close();
  }
}

describe("comments store", () => {
  it("migrates a version 10 database to version 11, keeping its Pages", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-comments-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openStore(createDesktopSqlDriver(file));
    const { alex, spaceId, noteId } = await seed(first);
    const localDraft = await first.notes.create(alex.id, spaceId, { title: "Local draft" });
    await first.close();

    const downgrade = createDesktopSqlDriver(file);
    await downgrade.execute("drop table comment_events");
    await downgrade.execute("alter table notes drop column unfiled_by");
    await downgrade.execute("pragma user_version = 10");
    await downgrade.close();

    const upgraded = await openStore(createDesktopSqlDriver(file));
    try {
      expect(STORE_SCHEMA_VERSION).toBe(14);
      expect((await upgraded.notes.get(spaceId, noteId))?.title).toBe("Plan");
      expect((await upgraded.notes.get(spaceId, noteId))?.unfiledBy).toBeNull();
      expect((await upgraded.notes.get(spaceId, localDraft.id))?.unfiledBy).toBe(alex.id);
      await upgraded.comments.recordLocal(alex.id, spaceId, noteId, create(randomUUID(), "After upgrade"));
      expect(await upgraded.comments.countPending(alex.id, spaceId)).toBe(1);
    } finally {
      await upgraded.close();
    }
  });

  it("migrates v11 to v12 by dropping pre-v3 confirmed comments and backfilling pending creates", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-comments-v12-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openStore(createDesktopSqlDriver(file));
    const { alex, spaceId, noteId } = await seed(first);
    await first.close();

    const v11 = createDesktopSqlDriver(file);
    const legacyConfirmedThread = randomUUID();
    const pendingEditedThread = randomUUID();
    const legacyEditedCreateId = randomUUID();
    const pendingDeletedThread = randomUUID();
    const legacyDeletedCreateId = randomUUID();
    await v11.execute(
      `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                   author_role, at, payload, thread_id, erases)
       values (?, ?, ?, null, 5, 0, 0, ?, 'owner', 100, ?, null, null)`,
      [spaceId, noteId, legacyConfirmedThread, alex.userId, create(legacyConfirmedThread, "Legacy confirmed")],
    );
    // Pending create + pending edit on it -> folded into one create with id === threadId and the edited body.
    await v11.execute(
      `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                   author_role, at, payload, thread_id, erases)
       values (?, ?, ?, ?, null, 1, 0, ?, 'owner', 200, ?, null, null)`,
      [spaceId, noteId, legacyEditedCreateId, alex.id, alex.userId, create(pendingEditedThread, "Draft before edit")],
    );
    await v11.execute(
      `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                   author_role, at, payload, thread_id, erases)
       values (?, ?, ?, ?, null, 2, 0, ?, 'owner', 250, ?, null, null)`,
      [
        spaceId,
        noteId,
        randomUUID(),
        alex.id,
        alex.userId,
        encodeCommentPayload({
          op: "edit",
          threadId: pendingEditedThread,
          commentId: legacyEditedCreateId,
          body: "Edited before upgrade",
        }),
      ],
    );
    // Pending create + pending delete on it -> dropped completely so deleted offline text is never published.
    await v11.execute(
      `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                   author_role, at, payload, thread_id, erases)
       values (?, ?, ?, ?, null, 3, 0, ?, 'owner', 300, ?, null, null)`,
      [spaceId, noteId, legacyDeletedCreateId, alex.id, alex.userId, create(pendingDeletedThread, "Secret deleted")],
    );
    await v11.execute(
      `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                   author_role, at, payload, thread_id, erases)
       values (?, ?, ?, ?, null, 4, 0, ?, 'owner', 350, ?, null, null)`,
      [
        spaceId,
        noteId,
        randomUUID(),
        alex.id,
        alex.userId,
        encodeCommentPayload({ op: "delete", threadId: pendingDeletedThread, commentId: legacyDeletedCreateId }),
      ],
    );
    // Pending reply to a dropped pre-v3 confirmed thread -> dropped as orphaned.
    await v11.execute(
      `insert into comment_events (space_id, note_id, id, account_id, record_number, local_seq, read_to, author,
                                   author_role, at, payload, thread_id, erases)
       values (?, ?, ?, ?, null, 5, 0, ?, 'owner', 400, ?, null, null)`,
      [spaceId, noteId, randomUUID(), alex.id, alex.userId, reply(legacyConfirmedThread, "Orphan reply")],
    );
    await v11.execute("pragma user_version = 11");
    await v11.close();

    const upgraded = await openStore(createDesktopSqlDriver(file));
    try {
      const threads = await upgraded.comments.listThreads(spaceId, noteId);
      expect(threads.map((thread) => [thread.id, thread.replies[0]?.body])).toEqual([
        [pendingEditedThread, "Edited before upgrade"],
      ]);
      const { sendable } = await upgraded.comments.nextSendable(alex.id, spaceId);
      expect(sendable.map((item) => [item.id, item.threadId])).toEqual([[pendingEditedThread, pendingEditedThread]]);
    } finally {
      await upgraded.close();
    }
  });

  it("queues a comment by the Account's User in their role, and refuses one on a missing or erased Page", async () => {
    await withStore(async (store) => {
      const { sam, spaceId, noteId } = await seed(store);
      await store.spaces.setReadTo(spaceId, 7);
      const threadId = randomUUID();
      const first = await store.comments.recordLocal(sam.id, spaceId, noteId, create(threadId, "Why?"), 100);
      const second = await store.comments.recordLocal(sam.id, spaceId, noteId, reply(threadId, "Well?"), 200);
      const { sendable } = await store.comments.nextSendable(sam.id, spaceId);
      expect(sendable.map((item) => [item.id, item.readTo])).toEqual([
        [first, 7],
        [second, 7],
      ]);

      const [thread] = await store.comments.listThreads(spaceId, noteId);
      expect(thread).toMatchObject({
        id: threadId,
        creator: { userId: sam.userId, username: "sam", displayName: "sam" },
        status: "open",
        createdAt: 100,
      });
      expect(thread?.replies.map((r) => [r.body, r.pending])).toEqual([
        ["Why?", true],
        ["Well?", true],
      ]);

      await expect(
        store.comments.recordLocal(sam.id, spaceId, randomUUID(), create(randomUUID(), "x")),
      ).rejects.toThrow("no longer exists");
      await store.notes.markErased(spaceId, noteId);
      await expect(store.comments.recordLocal(sam.id, spaceId, noteId, create(randomUUID(), "x"))).rejects.toThrow(
        "no longer exists",
      );
      expect(await store.comments.countPending(sam.id, spaceId)).toBe(0);
    });
  });

  it("files a sent comment once, keeping the pulled copy when the pull beats the acknowledgment", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const threadId = randomUUID();
      const payload = create(threadId, "Hello");
      const id = await store.comments.recordLocal(sam.id, spaceId, noteId, payload, 100);

      const pulled = {
        spaceId,
        noteId,
        threadId,
        id,
        recordNumber: 9,
        author: sam.userId,
        authorRole: "reader" as const,
      };
      expect(await store.comments.upsertConfirmed({ ...pulled, at: 5_000, payload })).toBe(true);
      expect(await store.comments.upsertConfirmed({ ...pulled, at: 5_000, payload })).toBe(true);
      expect(await store.comments.acknowledgePending(spaceId, [{ id, recordNumber: 9 }])).toEqual([]);
      expect(await store.comments.countPending(sam.id, spaceId)).toBe(0);
      const [thread] = await store.comments.listThreads(spaceId, noteId);
      expect(thread?.replies).toEqual([
        {
          id,
          author: { userId: sam.userId, username: "sam", displayName: "sam" },
          body: "Hello",
          createdAt: 5_000,
          editedAt: null,
          pending: false,
        },
      ]);

      const replyId = await store.comments.recordLocal(alex.id, spaceId, noteId, reply(threadId, "Hi"), 200);
      expect(await store.comments.acknowledgePending(spaceId, [{ id: replyId, recordNumber: 10 }])).toEqual([noteId]);
      const [acknowledged] = await store.comments.listThreads(spaceId, noteId);
      expect(acknowledged?.replies.map((r) => [r.author.displayName, r.pending])).toEqual([
        ["sam", false],
        ["Alex A", false],
      ]);
    });
  });

  it("names authors from known Users, Accounts, or the roster, and a stranger as a former Member", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      const stranger = randomUUID();
      const threadId = randomUUID();
      const filed = (number: number, author: string, payload: Uint8Array) =>
        store.comments.upsertConfirmed({
          spaceId,
          noteId,
          threadId,
          id: randomUUID(),
          recordNumber: number,
          author,
          authorRole: "owner",
          at: number,
          payload,
        });
      await filed(1, stranger, create(threadId, "Old"));
      await filed(2, alex.userId, reply(threadId, "New"));
      await filed(3, alex.userId, Uint8Array.of(1, 2, 3));
      const [thread] = await store.comments.listThreads(spaceId, noteId);
      expect(thread?.creator).toEqual({ userId: stranger, username: null, displayName: "Former member" });
      expect(thread?.replies.map((r) => r.author.displayName)).toEqual(["Former member", "Alex A"]);
    });
  });

  it("drops only the detached Account's unsent comments", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      await store.comments.recordLocal(alex.id, spaceId, noteId, create(randomUUID(), "Alex's"));
      await store.comments.recordLocal(sam.id, spaceId, noteId, create(randomUUID(), "Sam's"));
      await store.spaces.detachAccount(sam.id, spaceId);
      expect(await store.comments.countPending(sam.id, spaceId)).toBe(0);
      expect(await store.comments.countPending(alex.id, spaceId)).toBe(1);
    });
  });

  it("clears filed comments on Space reset, keeping filed Pages' unsent ones and dropping unfiled ones", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const unfiled = await store.notes.create(alex.id, spaceId, { title: "Draft" });
      const filedThread = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: filedThread,
        id: randomUUID(),
        recordNumber: 4,
        author: alex.userId,
        authorRole: "owner",
        at: 1,
        payload: create(filedThread, "Filed"),
      });
      await store.comments.recordLocal(sam.id, spaceId, noteId, create(randomUUID(), "Unsent"));
      await store.comments.recordLocal(alex.id, spaceId, unfiled.id, create(randomUUID(), "On draft"));
      await store.comments.recordLocal(sam.id, spaceId, unfiled.id, create(randomUUID(), "Reply on draft"));
      expect(await store.comments.nextSendable(alex.id, spaceId)).toEqual({ sendable: [], waitingOnOther: false });
      const samBefore = await store.comments.nextSendable(sam.id, spaceId);
      expect(samBefore.sendable).toHaveLength(1);
      expect(samBefore.waitingOnOther).toBe(true);

      await store.refusedEdits.revert(alex.id, spaceId);
      expect(await store.refusedEdits.hasPendingRevert(spaceId)).toBe(true);
      expect(await store.comments.nextSendable(sam.id, spaceId)).toEqual({ sendable: [], waitingOnOther: true });
      expect(await store.comments.countPending(alex.id, spaceId)).toBe(0);
      expect(await store.comments.countPending(sam.id, spaceId)).toBe(1);
      const threads = await store.comments.listThreads(spaceId, noteId);
      expect(threads.map((thread) => thread.replies[0]?.body)).toEqual(["Unsent"]);
    });
  });

  it("drops a Page's comments when a pulled tree erases it, and skips comments filed for it afterwards", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const threadId = randomUUID();
      await store.comments.recordLocal(sam.id, spaceId, noteId, create(threadId, "Gone soon"));
      const stored = await store.spaces.readDocumentState(spaceId, treeDocument);
      const note = await store.notes.get(spaceId, noteId);
      if (stored === undefined || note?.state === undefined) throw new Error("Expected the Space and its Page");
      const states = (id: string) => (id === noteId ? note.state : undefined);
      const tree = new SpaceTree(stored.state, 77);
      tree.edit({ type: "delete", item: { kind: "note", id: noteId }, at: 10 }, states);
      tree.edit({ type: "erase", item: { kind: "note", id: noteId } }, states);
      const erased = tree.state;
      tree.destroy();

      await store.notes.applyRemoteTreeUpdate(spaceId, erased, 20, alex.userId);
      expect((await store.notes.get(spaceId, noteId))?.erased).toBe(true);
      expect(await store.comments.countPending(sam.id, spaceId)).toBe(0);
      expect(await store.comments.listThreads(spaceId, noteId)).toEqual([]);
      const late = { spaceId, noteId, threadId, id: randomUUID(), recordNumber: 30, author: alex.userId, at: 1 };
      const payload = reply(threadId, "Late");
      expect(await store.comments.upsertConfirmed({ ...late, authorRole: "owner", payload })).toBe(false);
    });
  });

  it("drops a retried erased edit and a late reply to a deleted thread on acknowledgePending", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      const threadId = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId,
        id: threadId,
        recordNumber: 2,
        author: alex.userId,
        authorRole: "owner",
        at: 100,
        payload: create(threadId, "Opening"),
      });
      // Local edit queued on phone (will be retried as #3 after laptop already filed #4).
      const oldEditId = await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({ op: "edit", threadId, commentId: threadId, body: "Phone v1", anchor }),
        200,
      );
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId,
        erases: threadId,
        origin: 2,
        createdAt: 100,
        id: randomUUID(),
        recordNumber: 4,
        author: alex.userId,
        authorRole: "owner",
        at: 300,
        payload: encodeCommentPayload({ op: "edit", threadId, commentId: threadId, body: "Laptop v2", anchor }),
      });
      // Retrying oldEditId returns #3 from record_ids; acknowledgePending must drop it instead of keeping #3.
      await store.comments.acknowledgePending(spaceId, [{ id: oldEditId, recordNumber: 3 }], "owner");
      const [thread] = await store.comments.listThreads(spaceId, noteId);
      expect(thread?.replies[0]?.body).toBe("Laptop v2");

      // applyConfirmedErasure prunes superseded rows even when the replacement payload could not be stored,
      // and persists a tombstone for reply deletes so a pending offline edit cannot resurrect the reply on ack.
      const replyId = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId,
        id: replyId,
        recordNumber: 5,
        author: alex.userId,
        authorRole: "owner",
        at: 350,
        payload: reply(threadId, "Reply before corrupt delete"),
      });
      const pendingReplyEdit = await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({ op: "edit", threadId, commentId: replyId, body: "Offline edit after delete" }),
        360,
      );
      const prunedReply = await store.comments.applyConfirmedErasure({
        spaceId,
        noteId,
        threadId,
        erases: `delete:${replyId}`,
        id: randomUUID(),
        recordNumber: 6,
        author: alex.userId,
        at: 370,
      });
      expect(prunedReply).toBe(true);
      // Queued local edit is pruned immediately by the confirmed reply delete, even before acknowledgePending.
      expect((await store.comments.listThreads(spaceId, noteId))[0]?.replies.map((r) => r.id)).toEqual([threadId]);
      await store.comments.acknowledgePending(spaceId, [{ id: pendingReplyEdit, recordNumber: 7 }], "owner");
      expect((await store.comments.listThreads(spaceId, noteId))[0]?.replies.map((r) => r.id)).toEqual([threadId]);

      // Unreadable edit erasure persists a confirmed marker so acknowledging an older pending edit drops it.
      const staleOpeningEdit = await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({ op: "edit", threadId, commentId: threadId, body: "Stale older edit", anchor }),
        375,
      );
      const pruned = await store.comments.applyConfirmedErasure({
        spaceId,
        noteId,
        threadId,
        erases: threadId,
        id: randomUUID(),
        recordNumber: 8,
        author: alex.userId,
        at: 380,
      });
      expect(pruned).toBe(true);
      await store.comments.acknowledgePending(spaceId, [{ id: staleOpeningEdit, recordNumber: 7 }], "owner");
      expect(await store.comments.listThreads(spaceId, noteId)).toEqual([]);

      // Concurrent local edit cannot undo an already-queued reply delete.
      const tGuard = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: tGuard,
        id: tGuard,
        recordNumber: 9,
        author: alex.userId,
        authorRole: "owner",
        at: 390,
        payload: create(tGuard, "Guard thread"),
      });
      const guardReply = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: tGuard,
        id: guardReply,
        recordNumber: 10,
        author: alex.userId,
        authorRole: "owner",
        at: 395,
        payload: reply(tGuard, "Guard reply"),
      });
      await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({ op: "delete", threadId: tGuard, commentId: guardReply }),
        396,
      );
      await expect(
        store.comments.recordLocal(
          alex.id,
          spaceId,
          noteId,
          encodeCommentPayload({ op: "edit", threadId: tGuard, commentId: guardReply, body: "Resurrect?" }),
          397,
        ),
      ).rejects.toThrow(/no longer exists/i);

      // Concurrent thread deletes: optimistic ack at #13 is replaced when the real Server tombstone #12 is pulled.
      const t2 = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: t2,
        id: t2,
        recordNumber: 11,
        author: alex.userId,
        authorRole: "owner",
        at: 400,
        payload: create(t2, "Concurrent delete target"),
      });
      const localDeleteId = await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({ op: "delete", threadId: t2, commentId: t2 }),
        450,
      );
      await store.comments.acknowledgePending(spaceId, [{ id: localDeleteId, recordNumber: 13 }], "owner");
      const serverDeleteId = randomUUID();
      const kept = await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: t2,
        erases: "thread",
        id: serverDeleteId,
        recordNumber: 12,
        author: alex.userId,
        authorRole: "owner",
        at: 440,
        payload: encodeCommentPayload({ op: "delete", threadId: t2, commentId: t2 }),
      });
      expect(kept).toBe(true);
      expect((await store.comments.listThreads(spaceId, noteId)).map((t) => t.id)).toEqual([tGuard]);
      // Acknowledging a late slot original numbered AFTER an edit already established the slot drops the original.
      const lateOrigThread = randomUUID();
      const lateOrigId = await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        create(lateOrigThread, "Late superseded original"),
        460,
      );
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: lateOrigThread,
        erases: lateOrigThread,
        origin: 20,
        createdAt: 455,
        id: randomUUID(),
        recordNumber: 20,
        author: alex.userId,
        authorRole: "owner",
        at: 455,
        payload: encodeCommentPayload({
          op: "edit",
          threadId: lateOrigThread,
          commentId: lateOrigThread,
          body: "Earlier filed edit",
          anchor,
        }),
      });
      await store.comments.acknowledgePending(spaceId, [{ id: lateOrigId, recordNumber: 21 }], "owner");
      const lateThreads = await store.comments.listThreads(spaceId, noteId);
      expect(lateThreads.find((t) => t.id === lateOrigThread)?.replies[0]?.body).toBe("Earlier filed edit");
    });
  });

  it("keeps unfiled_by across unrelated remote tree updates and ignores lost Accounts' pending comments", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const localDraft = await store.notes.create(alex.id, spaceId, { title: "Local draft" });
      await store.comments.recordLocal(alex.id, spaceId, localDraft.id, create(randomUUID(), "Draft comment"));

      // An unrelated remote tree update adding a different Page must NOT clear `localDraft.unfiledBy`.
      const remoteTree = new SpaceTree(emptyTreeState, 99);
      const otherNoteId = randomUUID();
      const unrelatedDelta = remoteTree.edit(
        { type: "addNote", id: otherNoteId, parent: null, at: 50 },
        () => undefined,
      );
      remoteTree.destroy();
      if (unrelatedDelta === undefined) throw new Error("Expected unrelated delta");
      await store.notes.applyRemoteTreeUpdate(spaceId, unrelatedDelta, 50, sam.userId);
      expect((await store.notes.get(spaceId, localDraft.id))?.unfiledBy).toBe(alex.id);
      expect(await store.comments.nextSendable(alex.id, spaceId)).toEqual({ sendable: [], waitingOnOther: false });

      // A lost Account's earlier pending comment on a filed Page must NOT block a live Account on the same Page,
      // and a lost Account's pending opening edit on an already-filed thread must NOT block replies to that thread.
      const filedThread = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: filedThread,
        id: filedThread,
        recordNumber: 20,
        author: alex.userId,
        authorRole: "owner",
        at: 100,
        payload: create(filedThread, "Filed thread"),
      });
      await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({ op: "edit", threadId: filedThread, commentId: filedThread, body: "Lost edit", anchor }),
      );
      await store.comments.recordLocal(sam.id, spaceId, noteId, reply(filedThread, "Sam reply on filed thread"));
      const unfiledThread = randomUUID();
      await store.comments.recordLocal(alex.id, spaceId, noteId, create(unfiledThread, "Unfiled by Alex"));
      await store.comments.recordLocal(sam.id, spaceId, noteId, reply(unfiledThread, "Sam reply on unfiled thread"));
      expect(await store.comments.nextSendable(sam.id, spaceId)).toEqual({ sendable: [], waitingOnOther: true });
      await store.spaces.setAccess(alex.id, spaceId, "lost");
      const samAfterLost = await store.comments.nextSendable(sam.id, spaceId);
      expect(samAfterLost.sendable.map((item) => item.threadId)).toEqual([filedThread]);
      expect(samAfterLost.waitingOnOther).toBe(false);
      // Detaching Alex drops Sam's orphaned reply to Alex's unfiled thread while preserving Sam's reply to filedThread.
      await store.spaces.detachAccount(alex.id, spaceId);
      const samAfterDetach = await store.comments.nextSendable(sam.id, spaceId);
      expect(samAfterDetach.sendable.map((item) => item.threadId)).toEqual([filedThread]);
    });
  });

  it("drops other Accounts' pending replies to unfiled threads when removing an Account", async () => {
    await withStore(async (store) => {
      const { alex, sam, spaceId, noteId } = await seed(store);
      const filedThread = randomUUID();
      await store.comments.upsertConfirmed({
        spaceId,
        noteId,
        threadId: filedThread,
        id: filedThread,
        recordNumber: 20,
        author: alex.userId,
        authorRole: "owner",
        at: 100,
        payload: create(filedThread, "Filed thread"),
      });
      // Also queue a pending opening edit + outbox row for Alex so prepareSharedRevertTx runs during accounts.remove.
      await store.comments.recordLocal(
        alex.id,
        spaceId,
        noteId,
        encodeCommentPayload({
          op: "edit",
          threadId: filedThread,
          commentId: filedThread,
          body: "Pending edit",
          anchor,
        }),
      );
      await store.notes.create(alex.id, spaceId, { title: "Pending outbox note" });
      await store.comments.recordLocal(sam.id, spaceId, noteId, reply(filedThread, "Sam reply on filed thread"));
      const unfiledThread = randomUUID();
      await store.comments.recordLocal(alex.id, spaceId, noteId, create(unfiledThread, "Unfiled by Alex"));
      await store.comments.recordLocal(sam.id, spaceId, noteId, reply(unfiledThread, "Sam reply on unfiled thread"));

      await store.accounts.remove(alex.id);
      // Sam's reply to filedThread stays queued (1 pending) while the unfiled reply is gone.
      expect(await store.comments.countPending(sam.id, spaceId)).toBe(1);
    });
  });

  it("marks a pending revert when the reverting Account itself holds a pending comment on a filed Page", async () => {
    await withStore(async (store) => {
      const { alex, spaceId, noteId } = await seed(store);
      await store.comments.recordLocal(alex.id, spaceId, noteId, create(randomUUID(), "Own comment"));
      await store.refusedEdits.revert(alex.id, spaceId);
      expect(await store.refusedEdits.hasPendingRevert(spaceId)).toBe(true);
      expect(await store.comments.nextSendable(alex.id, spaceId)).toEqual({ sendable: [], waitingOnOther: true });
    });
  });
});
