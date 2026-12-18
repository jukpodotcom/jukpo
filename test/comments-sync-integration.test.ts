import { randomUUID } from "node:crypto";
import { encodeBase64, parseRecordsAnswer } from "@jukpo/core";
import { encodeCommentPayload, type CommentAnchor } from "@jukpo/core/comments";
import { recordToWire, sealRecord } from "@jukpo/core/record";
import { describe, expect } from "vitest";
import type { CommentThreadSummary } from "../app/src/bridge";
import { loadSpaceKeys } from "../app/src/client/sync/keys";
import { test, type TestServer } from "../server/src/test-app";
import { joinUser, setupAdmin, type TestUser } from "../server/src/test-members";
import { deviceOf, origin, shareSpace, waitFor, type Device } from "./devices";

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
});
