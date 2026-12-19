import { randomUUID } from "node:crypto";
import { encodeBase64, newSpaceKey, parseRecordsAnswer } from "@jukpo/core";
import { encodeCommentPayload, type CommentAnchor } from "@jukpo/core/comments";
import { NoteDoc } from "@jukpo/core/note-doc";
import { recordToWire, sealRecord } from "@jukpo/core/record";
import { describe, expect } from "vitest";
import type { CommentThreadSummary } from "../app/src/bridge";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import { openStore } from "../app/src/client/store";
import { createSyncEngine } from "../app/src/client/sync";
import { loadSpaceKeys } from "../app/src/client/sync/keys";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";
import { test, type TestServer } from "../server/src/test-app";
import { joinUser, setupAdmin, type TestUser } from "../server/src/test-members";
import { deviceOf, origin, shareSpace, waitFor, type Device } from "./devices";

function editDelta(state: Uint8Array, text: string): Uint8Array {
  const doc = new NoteDoc(state);
  const deltas: Uint8Array[] = [];
  doc.onEdit((delta) => deltas.push(delta));
  doc.blocks = [{ type: "paragraph", content: [{ type: "text", text }] }];
  doc.destroy();
  const delta = deltas[0];
  if (!delta) throw new Error("Expected a Note delta");
  return delta;
}

const anchor: CommentAnchor = {
  fromRel: encodeBase64(Uint8Array.of(1, 2, 3)),
  toRel: encodeBase64(Uint8Array.of(4, 5, 6)),
  prefix: "The ",
  quote: "plan",
  suffix: " for spring",
};

async function threadsOn(device: Device, username: string, spaceId: string, noteId: string) {
  return device.bridge.comments.list(device.accountOf(username), spaceId, noteId);
}

/** Waits until `username`'s Device shows the thread as `check` expects, and answers it. */
async function waitForThread(
  device: Device,
  username: string,
  spaceId: string,
  noteId: string,
  threadId: string,
  check: (thread: CommentThreadSummary) => boolean,
): Promise<CommentThreadSummary> {
  let found: CommentThreadSummary | undefined;
  await waitFor(async () => {
    found = (await threadsOn(device, username, spaceId, noteId)).find((thread) => thread.id === threadId);
    return found !== undefined && check(found);
  });
  if (found === undefined) throw new Error("Expected the thread");
  return found;
}

const filedReplies = (count: number) => (thread: CommentThreadSummary) =>
  thread.replies.length === count && thread.replies.every((reply) => !reply.pending);

/** Posts a signed resolve straight to the Server as `user`, past every check their App would make. */
async function postRawResolve(
  server: TestServer,
  device: Device,
  user: TestUser,
  spaceId: string,
  noteId: string,
  threadId: string,
): Promise<number> {
  const { id, username, token, keys: userKeys } = user;
  const account = {
    accountId: device.accountOf(username),
    serverOrigin: origin,
    userId: id,
    username,
    token,
    keys: userKeys,
  };
  const keys = await loadSpaceKeys(device.store, account, spaceId);
  const space = await device.store.spaces.get(spaceId);
  if (keys === undefined || space === undefined) throw new Error("Expected the Space's keys");
  const header = {
    space: spaceId,
    kind: "comment" as const,
    document: noteId,
    thread: threadId,
    id: randomUUID(),
    key: keys.membership.key,
    author: id,
    read: space.readTo,
  };
  const payload = encodeCommentPayload({ op: "resolve", threadId });
  const sealed = await sealRecord(header, payload, keys.currentKey, userKeys.signing);
  const res = await server.request(`/spaces/${spaceId}/records`, {
    method: "POST",
    token,
    body: { records: [recordToWire(sealed)] },
  });
  expect(res.status).toBe(200);
  const number = parseRecordsAnswer(await res.json())?.numbers[0];
  if (number === undefined) throw new Error("Expected a log number");
  return number;
}

describe("Page comments against a real Server", () => {
  test("lets every Member comment and reply, and only allowed Members resolve, leaving the Page untouched", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    const kimPhone = await deviceOf(server, [kim]);
    try {
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "reader" },
      ]);
      const note = await laptop.bridge.notes.create(laptop.accountOf("alex"), teamId, null, "Plan");
      await waitFor(async () => (await kimPhone.store.notes.get(teamId, note.id))?.title === "Plan");
      await waitFor(async () => (await samPhone.store.notes.get(teamId, note.id))?.title === "Plan");
      const before = await Promise.all([laptop, samPhone, kimPhone].map((d) => d.store.notes.get(teamId, note.id)));

      // A Reader opens a thread, an Editor replies, and the Owner sees both from the events stream alone.
      const kimId = kimPhone.accountOf("kim");
      const opened = await kimPhone.bridge.comments.create(kimId, teamId, note.id, anchor, "  Is spring right?  ");
      expect(opened).toMatchObject({
        creator: { userId: kim.id, username: "kim", displayName: "KIM" },
        anchor,
        status: "open",
        canResolve: true,
        replies: [{ body: "Is spring right?", pending: true }],
      });
      await waitForThread(samPhone, "sam", teamId, note.id, opened.id, filedReplies(1));
      await samPhone.bridge.comments.reply(samPhone.accountOf("sam"), teamId, note.id, opened.id, "Summer, I think");
      const seen = await waitForThread(laptop, "alex", teamId, note.id, opened.id, filedReplies(2));
      expect(seen.replies.map((reply) => [reply.author.username, reply.body])).toEqual([
        ["kim", "Is spring right?"],
        ["sam", "Summer, I think"],
      ]);
      await waitForThread(kimPhone, "kim", teamId, note.id, opened.id, filedReplies(2));

      // The Reader resolves and reopens their own thread on every Device.
      await kimPhone.bridge.comments.setStatus(kimId, teamId, note.id, opened.id, "resolved");
      await waitForThread(laptop, "alex", teamId, note.id, opened.id, (thread) => thread.status === "resolved");
      await kimPhone.bridge.comments.setStatus(kimId, teamId, note.id, opened.id, "open");
      await waitForThread(samPhone, "sam", teamId, note.id, opened.id, (thread) => thread.status === "open");

      // The Reader may not resolve an Editor's thread: their App refuses, and every Device ignores a forged resolve.
      const samsThread = await samPhone.bridge.comments.create(
        samPhone.accountOf("sam"),
        teamId,
        note.id,
        anchor,
        "Mine",
      );
      const onKim = await waitForThread(kimPhone, "kim", teamId, note.id, samsThread.id, filedReplies(1));
      expect(onKim.canResolve).toBe(false);
      await expect(
        kimPhone.bridge.comments.setStatus(kimId, teamId, note.id, samsThread.id, "resolved"),
      ).rejects.toThrow("permission");
      const forged = await postRawResolve(server, kimPhone, kim, teamId, note.id, samsThread.id);
      for (const device of [laptop, samPhone, kimPhone]) {
        await waitFor(async () => ((await device.store.spaces.get(teamId))?.readTo ?? 0) >= forged);
      }
      expect((await threadsOn(laptop, "alex", teamId, note.id)).find((t) => t.id === samsThread.id)?.status).toBe(
        "open",
      );
      for (const [device, username] of [
        [samPhone, "sam"],
        [kimPhone, "kim"],
      ] as const) {
        const thread = (await threadsOn(device, username, teamId, note.id)).find((t) => t.id === samsThread.id);
        expect(thread?.status).toBe("open");
      }

      // An Editor resolves the Reader's thread for everyone.
      await samPhone.bridge.comments.setStatus(samPhone.accountOf("sam"), teamId, note.id, opened.id, "resolved");
      await waitForThread(kimPhone, "kim", teamId, note.id, opened.id, (thread) => thread.status === "resolved");
      await waitForThread(laptop, "alex", teamId, note.id, opened.id, (thread) => thread.status === "resolved");

      // Only a comment's author may edit or delete it: the Owner is refused, and the author's changes reach everyone.
      const onKimNow = await waitForThread(kimPhone, "kim", teamId, note.id, opened.id, filedReplies(2));
      expect(onKimNow.replies.map((reply) => reply.mine)).toEqual([true, false]);
      const samsReply = onKimNow.replies[1]?.id ?? "";
      await expect(kimPhone.bridge.comments.delete(kimId, teamId, note.id, opened.id, samsReply)).rejects.toThrow(
        "permission",
      );
      const samsOpening = samsThread.replies[0]?.id ?? "";
      const alexId = laptop.accountOf("alex");
      await expect(
        laptop.bridge.comments.edit(alexId, teamId, note.id, samsThread.id, samsOpening, "Hm"),
      ).rejects.toThrow("permission");
      await expect(laptop.bridge.comments.delete(alexId, teamId, note.id, samsThread.id, samsOpening)).rejects.toThrow(
        "permission",
      );
      const samId = samPhone.accountOf("sam");
      await samPhone.bridge.comments.edit(samId, teamId, note.id, opened.id, samsReply, "Summer, surely");
      const edited = await waitForThread(kimPhone, "kim", teamId, note.id, opened.id, (thread) =>
        thread.replies.some((reply) => reply.body === "Summer, surely" && !reply.pending),
      );
      expect(edited.replies[1]?.editedAt).not.toBeNull();
      await samPhone.bridge.comments.delete(samId, teamId, note.id, samsThread.id, samsOpening);
      for (const [device, username] of [
        [laptop, "alex"],
        [samPhone, "sam"],
        [kimPhone, "kim"],
      ] as const) {
        await waitFor(
          async () => !(await threadsOn(device, username, teamId, note.id)).some((t) => t.id === samsThread.id),
        );
      }

      // Comments never touch the Page itself, so its state and anything exported from it stay byte for byte the same.
      const after = await Promise.all([laptop, samPhone, kimPhone].map((d) => d.store.notes.get(teamId, note.id)));
      expect(after).toEqual(before);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("re-seals a Reader's offline comment under a rotated key and drops comments with an erased Page", async ({
    server,
    sql,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const kim = await joinUser(server, alex, "kim");
    await joinUser(server, alex, "bob");
    const laptop = await deviceOf(server, [alex]);
    const kimPhone = await deviceOf(server, [kim]);
    try {
      const alexId = laptop.accountOf("alex");
      const kimId = kimPhone.accountOf("kim");
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "kim", role: "reader" },
        { kind: "grant", username: "bob", role: "editor" },
      ]);
      const kept = await laptop.bridge.notes.create(alexId, teamId, null, "Kept");
      const doomed = await laptop.bridge.notes.create(alexId, teamId, null, "Doomed");
      await waitFor(async () => (await kimPhone.store.notes.get(teamId, doomed.id))?.title === "Doomed");
      const filed = await laptop.bridge.comments.create(alexId, teamId, doomed.id, anchor, "Before the erase");
      await waitForThread(kimPhone, "kim", teamId, doomed.id, filed.id, filedReplies(1));

      // Offline, the Reader comments on both Pages while the Owner removes a Member and rotates the key (N12).
      kimPhone.setOffline(true);
      const offline = await kimPhone.bridge.comments.create(kimId, teamId, kept.id, anchor, "Written offline");
      await kimPhone.bridge.comments.reply(kimId, teamId, doomed.id, filed.id, "Never sent");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "remove", username: "bob" }]);
      expect(await kimPhone.store.comments.countPending(kimId, teamId)).toBe(2);

      // The Owner erases one of the Pages (N8).
      await laptop.bridge.trash.add(alexId, teamId, { kind: "note", id: doomed.id });
      await laptop.bridge.trash.erase(alexId, teamId, { kind: "note", id: doomed.id });
      expect(await threadsOn(laptop, "alex", teamId, doomed.id)).toEqual([]);

      // Sent under key 1, the comments are refused once; the pull brings key 2 and the erasure, which drops the reply.
      kimPhone.setOffline(false);
      expect(await kimPhone.sync.flushSpace(kimId, teamId)).toMatchObject({ ok: true, pushed: 1 });
      expect(kimPhone.refusals).toContain(`POST /spaces/${teamId}/records old-key`);
      expect(await kimPhone.store.comments.countPending(kimId, teamId)).toBe(0);
      const [filedOffline] = await sql<
        { key: number }[]
      >`select key from records where id = ${offline.replies[0]?.id ?? ""}`;
      expect(filedOffline?.key).toBe(2);
      await waitForThread(laptop, "alex", teamId, kept.id, offline.id, filedReplies(1));
      expect((await kimPhone.store.notes.get(teamId, doomed.id))?.erased).toBe(true);
      expect(await threadsOn(kimPhone, "kim", teamId, doomed.id)).toEqual([]);
      expect(await threadsOn(laptop, "alex", teamId, doomed.id)).toEqual([]);
      expect(await kimPhone.store.spaces.getForAccount(kimId, teamId)).toMatchObject({ refusal: null, role: "reader" });
    } finally {
      await Promise.all([laptop.stop(), kimPhone.stop()]);
    }
  });

  test("keeps commenting on filed Pages after demotion, blocks orphan comments, and converges without SSE", async ({
    server,
    sql,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const alexDev = await deviceOf(server, [alex]);
    const samDev = await deviceOf(server, [sam]);
    try {
      const alexId = alexDev.accountOf("alex");
      const samId = samDev.accountOf("sam");
      const spaceId = await shareSpace(alexDev, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const filed = await alexDev.bridge.notes.create(alexId, spaceId, null, "Filed");
      const alexThread = await alexDev.bridge.comments.create(alexId, spaceId, filed.id, anchor, "Owner thread");
      await alexDev.sync.flushSpace(alexId, spaceId);
      await waitForThread(samDev, "sam", spaceId, filed.id, alexThread.id, filedReplies(1));

      // Offline: Sam opens a thread on the filed Page, edits it, creates an unfiled Page with a comment, and resolves
      // Alex's thread.
      samDev.setOffline(true);
      const samThread = await samDev.bridge.comments.create(samId, spaceId, filed.id, anchor, "Sam thread");
      const snap = await samDev.bridge.notes.load(spaceId, filed.id);
      if (!snap) throw new Error("Expected filed Page");
      await samDev.bridge.notes.saveUpdate(samId, spaceId, filed.id, editDelta(snap.state, "Offline edit"));
      const localOnly = await samDev.bridge.notes.create(samId, spaceId, null, "Never Filed");
      await samDev.bridge.comments.create(samId, spaceId, localOnly.id, anchor, "Must not orphan-file");
      await samDev.bridge.comments.setStatus(samId, spaceId, filed.id, alexThread.id, "resolved");

      // Alex also makes an unrelated tree edit and demotes Sam to Reader before Sam reconnects.
      await alexDev.bridge.notes.create(alexId, spaceId, null, "Unrelated Remote Page");
      await alexDev.sync.flushSpace(alexId, spaceId);
      await alexDev.bridge.spaces.updateMembers(alexId, spaceId, [{ kind: "role", username: "sam", role: "reader" }]);

      samDev.setOffline(false);
      expect(await samDev.sync.flushSpace(samId, spaceId)).toMatchObject({ ok: false, refusal: "read-only" });
      expect(await samDev.store.spaces.getForAccount(samId, spaceId)).toMatchObject({
        role: "reader",
        refusal: "read-only",
      });

      // The comment on the refused local-only Page never reached the Server.
      const orphanRows = await sql<{ id: string }[]>`
        select id from records where space_id = ${spaceId} and kind = 'comment' and document = ${localOnly.id}`;
      expect(orphanRows).toEqual([]);

      // While read-only edits wait, Sam can still comment and resolve their own thread on filed Pages,
      // not unfiled ones.
      const listed = await threadsOn(samDev, "sam", spaceId, filed.id);
      expect(listed.find((thread) => thread.id === samThread.id)?.canResolve).toBe(true);
      expect(listed.find((thread) => thread.id === alexThread.id)?.status).toBe("open");
      await samDev.bridge.comments.reply(samId, spaceId, filed.id, alexThread.id, "Still allowed as Reader");
      await samDev.bridge.comments.setStatus(samId, spaceId, filed.id, samThread.id, "resolved");
      await expect(samDev.bridge.comments.create(samId, spaceId, localOnly.id, anchor, "Blocked")).rejects.toThrow(
        "unsaved changes",
      );
      await waitForThread(alexDev, "alex", spaceId, filed.id, alexThread.id, filedReplies(2));
      await waitForThread(alexDev, "alex", spaceId, filed.id, samThread.id, (thread) => thread.status === "resolved");

      // Dropping refused edits removes the unfiled Page and its unsent orphan comment.
      await samDev.bridge.spaces.dropRefusedEdits(samId, spaceId);
      expect(await samDev.store.comments.countPending(samId, spaceId)).toBe(0);
      expect(await samDev.store.notes.get(spaceId, localOnly.id)).toBeUndefined();
    } finally {
      await Promise.all([alexDev.stop(), samDev.stop()]);
    }
  });

  test("converges an offline resolve without SSE and aborts leaveSpace on comment push 503", async ({
    server,
    sql,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const alexDev = await deviceOf(server, [alex]);
    const samStore = await openStore(createDesktopSqlDriver(":memory:"));
    const samAccount = await samStore.accounts.upsert({
      id: randomUUID(),
      serverOrigin: origin,
      serverName: "The House",
      userId: sam.id,
      username: sam.username,
      displayName: "SAM",
      role: "user",
    });
    const samCtx = {
      accountId: samAccount.id,
      serverOrigin: origin,
      userId: sam.id,
      username: sam.username,
      token: sam.token,
      keys: sam.keys,
    };
    let failCommentPost = false;
    let seenEditPost = false;
    const samSync = createSyncEngine({
      store: samStore,
      attachments: createMemoryAttachmentStore(),
      fetch: async (url, init) => {
        const parsed = new URL(url);
        if (parsed.pathname === "/events") return Promise.reject(new TypeError("SSE unavailable"));
        const method = init.method ?? "GET";
        if (failCommentPost && method === "POST" && parsed.pathname.endsWith("/records")) {
          if (seenEditPost) return new Response(null, { status: 503 });
          seenEditPost = true;
        }
        const headers: Record<string, string> = {};
        new Headers(init.headers).forEach((value, key) => {
          headers[key] = value;
        });
        const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        return server.request(`${parsed.pathname}${parsed.search}`, { method, headers, body, protocol: null });
      },
    });
    try {
      const alexId = alexDev.accountOf("alex");
      const spaceId = await shareSpace(alexDev, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await alexDev.bridge.notes.create(alexId, spaceId, null, "Spec");
      const thread = await alexDev.bridge.comments.create(alexId, spaceId, note.id, anchor, "Owner thread");
      await alexDev.sync.flushSpace(alexId, spaceId);

      await samSync.follow(samCtx);
      await alexDev.bridge.spaces.updateMembers(alexId, spaceId, [{ kind: "role", username: "sam", role: "reader" }]);
      await samStore.comments.recordLocal(
        samAccount.id,
        spaceId,
        note.id,
        encodeCommentPayload({ op: "resolve", threadId: thread.id }),
      );

      // Without SSE, syncNow pulls the demotion, pushes the resolve, and converges immediately to open.
      await samSync.syncNow(samAccount.id);
      const samThreads = await samStore.comments.listThreads(spaceId, note.id);
      expect(samThreads.find((candidate) => candidate.id === thread.id)?.status).toBe("open");

      // Now queue a refused edit plus a new comment and fail the comment POST with 503: leaveSpace must abort.
      const snap = await samStore.notes.get(spaceId, note.id);
      if (!snap) throw new Error("Expected synced Page");
      await samStore.notes.saveLocalUpdate(samAccount.id, spaceId, note.id, editDelta(snap.state, "Refused edit"));
      await samStore.comments.recordLocal(
        samAccount.id,
        spaceId,
        note.id,
        encodeCommentPayload({ op: "create", threadId: randomUUID(), anchor, body: "Must not drop" }),
      );
      failCommentPost = true;
      await expect(samSync.leaveSpace(samAccount.id, spaceId)).rejects.toThrow();
      expect((await samStore.spaces.getForAccount(samAccount.id, spaceId))?.access).toBe("live");
      expect(await samStore.comments.countPending(samAccount.id, spaceId)).toBe(1);
      const serverCreates = await sql<{ id: string }[]>`
        select id from records where space_id = ${spaceId} and kind = 'comment' and author = ${sam.id}`;
      expect(serverCreates).toHaveLength(1);
    } finally {
      samSync.stopAll();
      await Promise.all([alexDev.stop(), samStore.close()]);
    }
  });

  test("pushes independent comments past a waiting Page edit and orders cross-Account replies behind creates", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const shared = await deviceOf(server, [alex, sam]);
    const observer = await deviceOf(server, [alex]);
    try {
      const alexId = shared.accountOf("alex");
      const samId = shared.accountOf("sam");
      const spaceId = await shareSpace(shared, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      await shared.sync.syncNow(samId);
      const pageA = await shared.bridge.notes.create(alexId, spaceId, null, "Page A");
      const pageB = await shared.bridge.notes.create(alexId, spaceId, null, "Page B");
      await shared.sync.flushSpace(alexId, spaceId);
      await shared.sync.syncNow(samId);
      await waitFor(async () => (await observer.store.notes.get(spaceId, pageB.id))?.title === "Page B");

      // Offline: Sam then Alex edit Page A; Alex opens a thread on Page B; Sam replies to Alex's pending thread.
      shared.setOffline(true);
      const snap1 = await shared.bridge.notes.load(spaceId, pageA.id);
      if (!snap1) throw new Error("Expected Page A");
      await shared.bridge.notes.saveUpdate(samId, spaceId, pageA.id, editDelta(snap1.state, "Sam edit"));
      const snap2 = await shared.bridge.notes.load(spaceId, pageA.id);
      if (!snap2) throw new Error("Expected Page A");
      await shared.bridge.notes.saveUpdate(alexId, spaceId, pageA.id, editDelta(snap2.state, "Alex edit"));
      const thread = await shared.bridge.comments.create(alexId, spaceId, pageB.id, anchor, "Alex opens");
      await shared.bridge.comments.reply(samId, spaceId, pageB.id, thread.id, "Sam replies");

      // While only Sam is online, Sam's reply waits behind Alex's earlier pending create (no out-of-order loss),
      // yet erasing an unrelated trashed Page still succeeds.
      const trashMe = await shared.bridge.notes.create(samId, spaceId, null, "Trash Me");
      await shared.bridge.trash.add(samId, spaceId, { kind: "note", id: trashMe.id });
      shared.setOffline(["alex"]);
      expect(await shared.sync.flushSpace(samId, spaceId)).toMatchObject({ ok: false, waiting: "comments" });
      expect(await shared.store.comments.countPending(samId, spaceId)).toBe(1);
      await shared.bridge.trash.erase(samId, spaceId, { kind: "note", id: trashMe.id });
      expect((await shared.store.notes.get(spaceId, trashMe.id))?.erased).toBe(true);

      // While only Alex is online (with Page A still waiting behind Sam), Alex's comment on Page B still pushes.
      shared.setOffline(["sam"]);
      await shared.bridge.notes.saveUpdate(samId, spaceId, pageA.id, editDelta(snap2.state, "Sam edit 2"));
      await shared.bridge.notes.saveUpdate(alexId, spaceId, pageA.id, editDelta(snap2.state, "Alex edit 2"));
      expect(await shared.sync.flushSpace(alexId, spaceId)).toMatchObject({ ok: false, waiting: "edits" });
      expect(await shared.store.comments.countPending(alexId, spaceId)).toBe(0);
      await waitForThread(observer, "alex", spaceId, pageB.id, thread.id, filedReplies(1));

      // When an Account has BOTH a waiting edit AND a waiting comment, permanent erasure still refuses.
      await shared.bridge.comments.reply(alexId, spaceId, pageB.id, thread.id, "Alex waits behind Sam");
      const trashBlocked = await shared.bridge.notes.create(alexId, spaceId, null, "Blocked Trash");
      await shared.bridge.trash.add(alexId, spaceId, { kind: "note", id: trashBlocked.id });
      await expect(shared.bridge.trash.erase(alexId, spaceId, { kind: "note", id: trashBlocked.id })).rejects.toThrow(
        "pending edits",
      );

      // Once Sam comes online, Sam's reply pushes after Alex's create and every comment survives on every Device.
      shared.setOffline(false);
      await waitForThread(observer, "alex", spaceId, pageB.id, thread.id, filedReplies(3));
      const finalRemote = (await threadsOn(observer, "alex", spaceId, pageB.id)).find((t) => t.id === thread.id);
      expect(finalRemote?.replies.map((reply) => reply.body)).toEqual([
        "Alex opens",
        "Sam replies",
        "Alex waits behind Sam",
      ]);
    } finally {
      await Promise.all([shared.stop(), observer.stop()]);
    }
  });

  test("skips a Reader's corrupt comment ciphertext, drops unknown-Page comments, and chunks large queues", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const kim = await joinUser(server, alex, "kim");
    const laptop = await deviceOf(server, [alex]);
    const kimPhone = await deviceOf(server, [kim]);
    try {
      const alexId = laptop.accountOf("alex");
      const kimId = kimPhone.accountOf("kim");
      const spaceId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "kim", role: "reader" }]);
      const note = await laptop.bridge.notes.create(alexId, spaceId, null, "Plan");
      await waitFor(async () => (await kimPhone.store.notes.get(spaceId, note.id))?.title === "Plan");

      const keys = await loadSpaceKeys(
        kimPhone.store,
        {
          accountId: kimId,
          serverOrigin: origin,
          userId: kim.id,
          username: kim.username,
          token: kim.token,
          keys: kim.keys,
        },
        spaceId,
      );
      const space = await kimPhone.store.spaces.get(spaceId);
      if (keys === undefined || space === undefined) throw new Error("Expected Space keys");

      // 1) Reader posts a validly signed comment record encrypted under the wrong key (corrupt ciphertext).
      const wrongKey = await newSpaceKey();
      const corruptThreadId = randomUUID();
      const corrupt = await sealRecord(
        {
          space: spaceId,
          kind: "comment",
          document: note.id,
          thread: corruptThreadId,
          id: corruptThreadId,
          key: keys.membership.key,
          author: kim.id,
          read: space.readTo,
        },
        encodeCommentPayload({ op: "create", threadId: corruptThreadId, anchor, body: "Unreadable" }),
        wrongKey,
        kim.keys.signing,
      );
      // 2) Reader also posts a valid comment targeting a random nonexistent Page UUID.
      const phantomNoteId = randomUUID();
      const phantomThreadId = randomUUID();
      const phantom = await sealRecord(
        {
          space: spaceId,
          kind: "comment",
          document: phantomNoteId,
          thread: phantomThreadId,
          id: phantomThreadId,
          key: keys.membership.key,
          author: kim.id,
          read: space.readTo,
        },
        encodeCommentPayload({ op: "create", threadId: phantomThreadId, anchor, body: "Phantom" }),
        keys.currentKey,
        kim.keys.signing,
      );
      const rawRes = await server.request(`/spaces/${spaceId}/records`, {
        method: "POST",
        token: kim.token,
        body: { records: [recordToWire(corrupt), recordToWire(phantom)] },
      });
      expect(rawRes.status).toBe(200);

      // 3) Queue a large batch of offline comments and verify every comment lands cleanly across chunks.
      kimPhone.setOffline(true);
      const opened = await kimPhone.bridge.comments.create(kimId, spaceId, note.id, anchor, "First");
      const total = 120;
      for (let index = 1; index < total; index++) {
        await kimPhone.bridge.comments.reply(kimId, spaceId, note.id, opened.id, `Reply ${index}`);
      }
      kimPhone.setOffline(false);
      expect(await kimPhone.sync.flushSpace(kimId, spaceId)).toMatchObject({ ok: true, pushed: total });

      // Owner skips the corrupt ciphertext, drops the unknown-Page comment once caught up, and sees all replies.
      const synced = await waitForThread(laptop, "alex", spaceId, note.id, opened.id, filedReplies(total));
      expect(synced.replies[0]?.body).toBe("First");
      expect(synced.replies.at(-1)?.body).toBe(`Reply ${total - 1}`);
      expect(await laptop.store.comments.listThreads(spaceId, phantomNoteId)).toEqual([]);
    } finally {
      await Promise.all([laptop.stop(), kimPhone.stop()]);
    }
  });

  test("erases superseded comment wording on the Server and every Device, including for newly invited Members", async ({
    server,
    sql,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    const kimPhone = await deviceOf(server, [kim]);

    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const kimId = kimPhone.accountOf("kim");

      const spaceId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "reader" }]);
      const note = await laptop.bridge.notes.create(alexId, spaceId, null, "Secret");
      await waitFor(async () => (await samPhone.store.notes.get(spaceId, note.id)) !== undefined);

      // Thread 1: Sam opens with secret wording, Alex replies with secret wording, both edit their comments.
      const t1 = await samPhone.bridge.comments.create(samId, spaceId, note.id, anchor, "Sam old secret");
      await waitForThread(laptop, "alex", spaceId, note.id, t1.id, filedReplies(1));
      await laptop.bridge.comments.reply(alexId, spaceId, note.id, t1.id, "Alex old secret");
      const t1WithReply = await waitForThread(samPhone, "sam", spaceId, note.id, t1.id, filedReplies(2));
      const openingId = t1WithReply.replies[0]?.id;
      const replyId = t1WithReply.replies[1]?.id;
      if (openingId === undefined || replyId === undefined) throw new Error("Expected opening and reply IDs");

      await samPhone.bridge.comments.edit(samId, spaceId, note.id, t1.id, openingId, "Sam revised public");
      await laptop.bridge.comments.edit(alexId, spaceId, note.id, t1.id, replyId, "Alex revised public");
      await waitForThread(
        laptop,
        "alex",
        spaceId,
        note.id,
        t1.id,
        (t) =>
          t.replies[0]?.body === "Sam revised public" &&
          t.replies[1]?.body === "Alex revised public" &&
          t.replies.every((r) => !r.pending),
      );
      await waitForThread(
        samPhone,
        "sam",
        spaceId,
        note.id,
        t1.id,
        (t) =>
          t.replies[0]?.body === "Sam revised public" &&
          t.replies[1]?.body === "Alex revised public" &&
          t.replies.every((r) => !r.pending),
      );

      // Thread 2: Sam opens, Alex replies, then Sam deletes the whole thread.
      const t2 = await samPhone.bridge.comments.create(samId, spaceId, note.id, anchor, "Thread2 secret");
      await waitForThread(laptop, "alex", spaceId, note.id, t2.id, filedReplies(1));
      await laptop.bridge.comments.reply(alexId, spaceId, note.id, t2.id, "Thread2 reply secret");
      await waitForThread(samPhone, "sam", spaceId, note.id, t2.id, filedReplies(2));
      const t2OpeningId = t2.replies[0]?.id;
      if (t2OpeningId === undefined) throw new Error("Expected thread 2 opening ID");
      await samPhone.bridge.comments.delete(samId, spaceId, note.id, t2.id, t2OpeningId);
      await waitFor(async () =>
        (await laptop.bridge.comments.list(alexId, spaceId, note.id)).every((t) => t.id !== t2.id),
      );

      // Postgres holds ONLY the two revised edit records for Thread 1 and the single delete tombstone for Thread 2.
      const serverComments = await sql<{ id: string; thread: string; erases: string | null }[]>`
        select id, thread, erases from records where space_id = ${spaceId} and kind = 'comment' order by number`;
      expect(serverComments).toHaveLength(3);
      expect(serverComments.filter((row) => row.thread === t1.id)).toHaveLength(2);
      expect(serverComments.filter((row) => row.thread === t2.id).map((row) => row.erases)).toEqual(["thread"]);

      // Neither Alex's nor Sam's local SQLite `comment_events` retains any old or deleted wording.
      const decodeAll = async (device: Device): Promise<string> => {
        const rows = await device.sql.query(`select payload from comment_events where space_id = ?`, [spaceId]);
        return rows
          .map((row) => (row.payload instanceof Uint8Array ? Buffer.from(row.payload).toString("utf8") : ""))
          .join("\n");
      };
      for (const device of [laptop, samPhone]) {
        const dump = await decodeAll(device);
        expect(dump).not.toContain("Sam old secret");
        expect(dump).not.toContain("Alex old secret");
        expect(dump).not.toContain("Thread2 secret");
        expect(dump).not.toContain("Thread2 reply secret");
        expect(dump).toContain("Sam revised public");
        expect(dump).toContain("Alex revised public");
      }

      // Newly invited Member Kim syncs from scratch: sees Thread 1 with original createdAt, anchor, and revised text,
      // does not see Thread 2, and never receives any erased wording.
      await laptop.bridge.spaces.updateMembers(alexId, spaceId, [
        { kind: "grant", username: kim.username, role: "reader" },
      ]);
      let kimThreads: CommentThreadSummary[] = [];
      await waitFor(async () => {
        kimThreads = await kimPhone.bridge.comments.list(kimId, spaceId, note.id).catch(() => []);
        return kimThreads.length === 1;
      });
      expect(kimThreads[0]).toMatchObject({
        id: t1.id,
        anchor,
        replies: [
          expect.objectContaining({
            id: openingId,
            body: "Sam revised public",
            createdAt: t1WithReply.replies[0]?.createdAt,
            editedAt: expect.any(Number),
          }),
          expect.objectContaining({
            id: replyId,
            body: "Alex revised public",
            createdAt: t1WithReply.replies[1]?.createdAt,
            editedAt: expect.any(Number),
          }),
        ],
      });
      const kimDump = await decodeAll(kimPhone);
      expect(kimDump).not.toContain("Sam old secret");
      expect(kimDump).not.toContain("Alex old secret");
      expect(kimDump).not.toContain("Thread2 secret");
      expect(kimDump).not.toContain("Thread2 reply secret");
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("blocks forged edits, preserves order across edits, and converges offline/concurrent edits cleanly", async ({
    server,
    sql,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOf(server, [alex]);
    const alexTablet = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);

    try {
      const alexId = laptop.accountOf("alex");
      const tabletId = alexTablet.accountOf("alex");
      const samId = samPhone.accountOf("sam");

      const spaceId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "reader" }]);
      const note = await laptop.bridge.notes.create(alexId, spaceId, null, "Order");
      await Promise.all([
        waitFor(async () => (await alexTablet.store.notes.get(spaceId, note.id)) !== undefined),
        waitFor(async () => (await samPhone.store.notes.get(spaceId, note.id)) !== undefined),
      ]);

      // Two threads + two replies in one batch (same server timestamp) to test thread and reply ordering.
      const t1 = await laptop.bridge.comments.create(alexId, spaceId, note.id, anchor, "Thread 1 v1");
      await waitForThread(samPhone, "sam", spaceId, note.id, t1.id, filedReplies(1));
      const t2 = await laptop.bridge.comments.create(alexId, spaceId, note.id, anchor, "Thread 2");
      await waitForThread(samPhone, "sam", spaceId, note.id, t2.id, filedReplies(1));

      laptop.setOffline(true);
      await laptop.bridge.comments.reply(alexId, spaceId, note.id, t1.id, "Reply A v1");
      await laptop.bridge.comments.reply(alexId, spaceId, note.id, t1.id, "Reply B");
      laptop.setOffline(false);
      await laptop.sync.flushSpace(alexId, spaceId);
      const t1WithReplies = await waitForThread(samPhone, "sam", spaceId, note.id, t1.id, filedReplies(3));
      const openingId = t1WithReplies.replies[0]?.id;
      const replyAId = t1WithReplies.replies[1]?.id;
      if (openingId === undefined || replyAId === undefined) throw new Error("Expected opening and reply A IDs");

      // Forged opening edit by Sam without `erases` is accepted by Server (opaque) but dropped by pullers;
      // forged opening edit by Sam WITH `erases: openingId` is refused 400 by the Server.
      const samKeys = await loadSpaceKeys(
        samPhone.store,
        {
          accountId: samId,
          serverOrigin: origin,
          userId: sam.id,
          username: sam.username,
          token: sam.token,
          keys: sam.keys,
        },
        spaceId,
      );
      const samSpace = await samPhone.store.spaces.get(spaceId);
      if (samKeys === undefined || samSpace === undefined) throw new Error("Expected Sam Space keys");
      const forgedWithErase = await sealRecord(
        {
          space: spaceId,
          kind: "comment",
          document: note.id,
          thread: t1.id,
          erases: openingId,
          id: randomUUID(),
          key: samKeys.membership.key,
          author: sam.id,
          read: samSpace.readTo,
        },
        encodeCommentPayload({
          op: "edit",
          threadId: t1.id,
          commentId: openingId,
          body: "Hijacked",
          anchor,
        }),
        samKeys.currentKey,
        sam.keys.signing,
      );
      const badRes = await server.request(`/spaces/${spaceId}/records`, {
        method: "POST",
        token: sam.token,
        body: { records: [recordToWire(forgedWithErase)] },
      });
      expect(badRes.status).toBe(400);

      const forgedWithoutErase = await sealRecord(
        {
          space: spaceId,
          kind: "comment",
          document: note.id,
          thread: t1.id,
          id: randomUUID(),
          key: samKeys.membership.key,
          author: sam.id,
          read: samSpace.readTo,
        },
        encodeCommentPayload({
          op: "edit",
          threadId: t1.id,
          commentId: openingId,
          body: "Hijacked silently",
          anchor,
        }),
        samKeys.currentKey,
        sam.keys.signing,
      );
      const opaqueRes = await server.request(`/spaces/${spaceId}/records`, {
        method: "POST",
        token: sam.token,
        body: { records: [recordToWire(forgedWithoutErase)] },
      });
      expect(opaqueRes.status).toBe(200);

      // B1 attack: Sam claims a fresh slot with an anchored edit targeting thread t1; pullers must drop it.
      const freshSlot = randomUUID();
      const forgedFreshSlot = await sealRecord(
        {
          space: spaceId,
          kind: "comment",
          document: note.id,
          thread: t1.id,
          erases: freshSlot,
          id: randomUUID(),
          key: samKeys.membership.key,
          author: sam.id,
          read: samSpace.readTo,
        },
        encodeCommentPayload({
          op: "edit",
          threadId: t1.id,
          commentId: freshSlot,
          body: "Fresh-slot hijack",
          anchor,
        }),
        samKeys.currentKey,
        sam.keys.signing,
      );
      const freshSlotRes = await server.request(`/spaces/${spaceId}/records`, {
        method: "POST",
        token: sam.token,
        body: { records: [recordToWire(forgedFreshSlot)] },
      });
      expect(freshSlotRes.status).toBe(200);

      // Sequential offline edits to opening comment + concurrent edit on alexTablet (offline) survive pull and win.
      await waitForThread(alexTablet, "alex", spaceId, note.id, t1.id, filedReplies(3));
      laptop.setOffline(true);
      await laptop.bridge.comments.edit(alexId, spaceId, note.id, t1.id, openingId, "Thread 1 v2");
      await laptop.bridge.comments.edit(alexId, spaceId, note.id, t1.id, openingId, "Thread 1 v3");
      await laptop.bridge.comments.edit(alexId, spaceId, note.id, t1.id, replyAId, "Reply A v2");
      laptop.setOffline(false);
      await laptop.sync.flushSpace(alexId, spaceId);

      // alexTablet edits Reply A while offline, then reconnects: its pending edit must survive pulling v2 and win!
      alexTablet.setOffline(true);
      await alexTablet.bridge.comments.edit(tabletId, spaceId, note.id, t1.id, replyAId, "Reply A tablet");
      alexTablet.setOffline(false);
      await alexTablet.sync.syncNow(tabletId);
      await alexTablet.sync.flushSpace(tabletId, spaceId);

      await waitForThread(
        samPhone,
        "sam",
        spaceId,
        note.id,
        t1.id,
        (t) =>
          t.replies[0]?.body === "Thread 1 v3" &&
          t.replies[1]?.body === "Reply A tablet" &&
          t.replies[2]?.body === "Reply B" &&
          t.replies.every((r) => !r.pending),
      );
      // Thread 1 stayed BEFORE Thread 2, and Alex stayed the creator (forged edit ignored).
      const samThreads = await samPhone.bridge.comments.list(samId, spaceId, note.id);
      expect(samThreads.map((t) => [t.id, t.creator.userId])).toEqual([
        [t1.id, alex.id],
        [t2.id, alex.id],
      ]);
      // Postgres holds only the latest edit for openingId and replyAId (no v1/v2 left behind).
      const replyASlots = await sql<{ id: string }[]>`
        select id from records where space_id = ${spaceId} and kind = 'comment'
          and (id = ${replyAId}::uuid or erases = ${replyAId})`;
      expect(replyASlots).toHaveLength(1);
      const openingSlots = await sql<{ id: string }[]>`
        select id from records where space_id = ${spaceId} and kind = 'comment'
          and (id = ${openingId}::uuid or erases = ${openingId})`;
      expect(openingSlots).toHaveLength(1);

      // Stale offline reply edit after another Device deleted the reply must NOT resurrect the deleted reply.
      await waitForThread(laptop, "alex", spaceId, note.id, t1.id, (t) => t.replies[1]?.body === "Reply A tablet");
      alexTablet.setOffline(true);
      await alexTablet.bridge.comments.edit(tabletId, spaceId, note.id, t1.id, replyAId, "Stale resurrected reply");
      await laptop.bridge.comments.delete(alexId, spaceId, note.id, t1.id, replyAId);
      await waitForThread(samPhone, "sam", spaceId, note.id, t1.id, (t) => t.replies.length === 2);
      alexTablet.setOffline(false);
      await alexTablet.sync.flushSpace(tabletId, spaceId);
      await alexTablet.sync.syncNow(tabletId);
      await samPhone.sync.syncNow(samId);
      expect((await samPhone.bridge.comments.list(samId, spaceId, note.id))[0]?.replies.length).toBe(2);
      expect((await alexTablet.bridge.comments.list(tabletId, spaceId, note.id))[0]?.replies.length).toBe(2);

      // Concurrent thread deletes on laptop and alexTablet converge cleanly without stalling or keeping old rows.
      alexTablet.setOffline(true);
      await laptop.bridge.comments.delete(alexId, spaceId, note.id, t2.id, t2.id);
      await waitFor(async () => (await samPhone.bridge.comments.list(samId, spaceId, note.id)).length === 1);
      await alexTablet.bridge.comments.delete(tabletId, spaceId, note.id, t2.id, t2.id);
      alexTablet.setOffline(false);
      await alexTablet.sync.flushSpace(tabletId, spaceId);
      await alexTablet.sync.syncNow(tabletId);
      expect((await alexTablet.bridge.comments.list(tabletId, spaceId, note.id)).map((t) => t.id)).toEqual([t1.id]);

      // A corrupt-ciphertext replacement carrying a signed `erases: "thread"` header still prunes synced Devices.
      const alexKeys = await loadSpaceKeys(
        laptop.store,
        {
          accountId: alexId,
          serverOrigin: origin,
          userId: alex.id,
          username: alex.username,
          token: alex.token,
          keys: alex.keys,
        },
        spaceId,
      );
      const alexSpace = await laptop.store.spaces.get(spaceId);
      if (alexKeys === undefined || alexSpace === undefined) throw new Error("Expected Alex Space keys");
      const corruptErase = await sealRecord(
        {
          space: spaceId,
          kind: "comment",
          document: note.id,
          thread: t1.id,
          erases: "thread",
          id: randomUUID(),
          key: alexKeys.membership.key,
          author: alex.id,
          read: alexSpace.readTo,
        },
        new Uint8Array([1, 2, 3]),
        await newSpaceKey(),
        alex.keys.signing,
      );
      const corruptRes = await server.request(`/spaces/${spaceId}/records`, {
        method: "POST",
        token: alex.token,
        body: { records: [recordToWire(corruptErase)] },
      });
      expect(corruptRes.status).toBe(200);
      await waitFor(async () => (await samPhone.bridge.comments.list(samId, spaceId, note.id)).length === 0);

      // Offline create -> edit opening -> sync, and offline create -> delete thread -> sync both succeed cleanly.
      laptop.setOffline(true);
      const offlineEdited = await laptop.bridge.comments.create(alexId, spaceId, note.id, anchor, "Offline draft");
      await laptop.bridge.comments.edit(alexId, spaceId, note.id, offlineEdited.id, offlineEdited.id, "Offline final");
      const offlineDeleted = await laptop.bridge.comments.create(alexId, spaceId, note.id, anchor, "Offline secret");
      await laptop.bridge.comments.delete(alexId, spaceId, note.id, offlineDeleted.id, offlineDeleted.id);
      laptop.setOffline(false);
      await laptop.sync.flushSpace(alexId, spaceId);
      await waitFor(async () => {
        const list = await samPhone.bridge.comments.list(samId, spaceId, note.id);
        return list.length === 1 && list[0]?.id === offlineEdited.id && list[0]?.replies[0]?.body === "Offline final";
      });
    } finally {
      await Promise.all([laptop.stop(), alexTablet.stop(), samPhone.stop()]);
    }
  });
});
