import { inspect } from "node:util";
import { newUserKeys } from "@jukpo/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import { openStore, type Store } from "../app/src/client/store";
import { createFileLane } from "../app/src/client/sync/file-lane";
import { pullSpace } from "../app/src/client/sync/puller";
import { createSyncHttp, type SyncHttp } from "../app/src/client/sync/http";
import type { SyncAccountContext } from "../app/src/client/sync/keys";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";

const spaceId = crypto.randomUUID();
const isSettled = (promise: Promise<unknown>): boolean => !inspect(promise).includes("<pending>");

const depths = Array.from({ length: 40 }, (_, index) => index + 1);

/** Calls `probe` once, `depth` microtasks from now. */
function afterMicrotasks(depth: number, probe: () => void): void {
  queueMicrotask(depth <= 1 ? probe : () => afterMicrotasks(depth - 1, probe));
}

type HandOut = { settled: boolean; same: boolean };

describe("file lane runs", () => {
  let store: Store;
  let account: SyncAccountContext;
  const http: SyncHttp = createSyncHttp(async () => Response.json({}, { status: 500 }));

  beforeEach(async () => {
    store = await openStore(createDesktopSqlDriver(":memory:"));
    const keys = await newUserKeys();
    const userId = crypto.randomUUID();
    account = {
      accountId: crypto.randomUUID(),
      serverOrigin: "https://notes.example",
      userId,
      username: "alex",
      token: "t",
      keys,
    };
  });

  afterEach(async () => {
    await store.close();
  });

  it("never hands out an upload run that has already settled", async () => {
    const handedOut: HandOut[] = [];
    for (const depth of depths) {
      let first: Promise<unknown> | undefined;
      const watched: Store = {
        ...store,
        attachments: {
          ...store.attachments,
          async listPendingUploads(accountId, id) {
            const pending = await store.attachments.listPendingUploads(accountId, id);
            const run = first;
            first = undefined;
            if (run !== undefined) {
              afterMicrotasks(depth, () => {
                const settled = isSettled(run);
                handedOut.push({ settled, same: lane.flushUploads(account, spaceId) === run });
              });
            }
            return pending;
          },
        },
      };
      const lane = createFileLane(watched, createMemoryAttachmentStore(), http, {
        pullSpace: (acc, id, opts) => pullSpace(watched, http, acc, id, opts),
      });
      first = lane.flushUploads(account, spaceId);
      expect(await first).toEqual({ ok: true, uploaded: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(handedOut).toHaveLength(depths.length);
    expect(handedOut.some(({ settled }) => settled)).toBe(true);
    expect(handedOut.filter(({ settled, same }) => settled && same)).toEqual([]);
  });

  it("never hands out a download that has already failed", async () => {
    const handedOut: HandOut[] = [];
    const attachmentId = crypto.randomUUID();
    for (const depth of depths) {
      let first: Promise<unknown> | undefined;
      const dlHttp = {
        ...http,
        async getAttachment() {
          const run = first;
          first = undefined;
          if (run !== undefined) {
            afterMicrotasks(depth, () => {
              const settled = isSettled(run);
              handedOut.push({ settled, same: lane.ensureDownloaded(account, spaceId, attachmentId) === run });
            });
          }
          return { ok: false as const, status: 404 };
        },
      };
      const lane = createFileLane(store, createMemoryAttachmentStore(), dlHttp, {
        pullSpace: (acc, id, opts) => pullSpace(store, dlHttp, acc, id, opts),
      });
      first = lane.ensureDownloaded(account, spaceId, attachmentId);
      expect(await first).toEqual({ ok: false, status: 404 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(handedOut).toHaveLength(depths.length);
    expect(handedOut.some(({ settled }) => settled)).toBe(true);
    expect(handedOut.filter(({ settled, same }) => settled && same)).toEqual([]);
  });

  it("uploads a pending Attachment only through the Account that added it", async () => {
    const alex = account;
    const sam = { ...account, accountId: crypto.randomUUID(), userId: crypto.randomUUID(), keys: await newUserKeys() };
    for (const context of [alex, sam]) {
      await store.accounts.upsert({
        id: context.accountId,
        serverOrigin: context.serverOrigin,
        serverName: "The House",
        userId: context.userId,
        username: context.accountId,
        displayName: context.accountId,
        role: "user",
      });
    }
    await store.spaces.create({
      id: spaceId,
      accountId: alex.accountId,
      serverOrigin: alex.serverOrigin,
      name: "Team",
    });
    await store.spaces.attachAccount(sam.accountId, spaceId, "editor");
    const note = await store.notes.create(alex.accountId, spaceId, { title: "Ours" });
    const files = createMemoryAttachmentStore();
    const attachmentId = crypto.randomUUID();
    await files.write(spaceId, attachmentId, Uint8Array.of(1, 2, 3));
    await store.attachments.recordLocal({
      accountId: alex.accountId,
      spaceId,
      id: attachmentId,
      name: "a.png",
      mime: "image/png",
      size: 3,
    });
    await store.attachments.setNoteAttachments(spaceId, note.id, [attachmentId]);
    const readsFor: string[] = [];
    const putsBy: string[] = [];
    const upHttp = {
      ...http,
      async putAttachment(_origin: string, token: string) {
        putsBy.push(token);
        return { ok: false as const, status: 500 };
      },
    };
    const lane = createFileLane(
      store,
      {
        ...files,
        async read(space, id) {
          readsFor.push(id);
          return files.read(space, id);
        },
      },
      upHttp,
      { pullSpace: (acc, id, opts) => pullSpace(store, upHttp, acc, id, opts) },
    );

    expect(await lane.flushUploads(sam, spaceId)).toEqual({ ok: true, uploaded: 0 });
    expect(readsFor).toEqual([]);
    expect(putsBy).toEqual([]);
    expect(await store.attachments.get(spaceId, attachmentId)).toMatchObject({ state: "pending-upload" });

    // Alex has no Space keys here, so the upload stops before sealing, but only after picking the Attachment up.
    expect(await lane.flushUploads(alex, spaceId)).toEqual({ ok: false, status: 409 });
    expect(readsFor).toEqual([attachmentId]);
  });

  it("runs once more for an upload requested during a run that then fails", async () => {
    await store.accounts.upsert({
      id: account.accountId,
      serverOrigin: account.serverOrigin,
      serverName: "The House",
      userId: account.userId,
      username: "alex",
      displayName: "Alex",
      role: "user",
    });
    await store.spaces.create({
      id: spaceId,
      accountId: account.accountId,
      serverOrigin: account.serverOrigin,
      name: "Team",
    });
    const note = await store.notes.create(account.accountId, spaceId, { title: "Ours" });
    const files = createMemoryAttachmentStore();
    const attachmentId = crypto.randomUUID();
    await files.write(spaceId, attachmentId, Uint8Array.of(1, 2, 3));
    await store.attachments.recordLocal({
      accountId: account.accountId,
      spaceId,
      id: attachmentId,
      name: "a.png",
      mime: "image/png",
      size: 3,
    });
    await store.attachments.setNoteAttachments(spaceId, note.id, [attachmentId]);
    let reads = 0;
    const lane = createFileLane(
      store,
      {
        ...files,
        async read(space, id) {
          reads++;
          // Asked again mid-run, as when the cause of a failure clears while the run is still failing.
          if (reads === 1) lane.scheduleUpload(account, spaceId);
          return files.read(space, id);
        },
      },
      http,
      { pullSpace: (acc, id, opts) => pullSpace(store, http, acc, id, opts) },
    );

    // The Account has no Space keys here, so each run stops at 409 after reading the Attachment.
    expect(await lane.flushUploads(account, spaceId)).toEqual({ ok: false, status: 409 });
    await vi.waitFor(() => expect(reads).toBe(2));
  });
});
