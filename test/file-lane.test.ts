import { inspect } from "node:util";
import { newUserKeys } from "@jukpo/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import { openStore, type Store } from "../app/src/client/store";
import { createFileLane } from "../app/src/client/sync/file-lane";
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
          async listPendingUploads(id) {
            const pending = await store.attachments.listPendingUploads(id);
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
      const lane = createFileLane(watched, createMemoryAttachmentStore(), http);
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
      const lane = createFileLane(store, createMemoryAttachmentStore(), {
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
          return { ok: false, status: 404 };
        },
      });
      first = lane.ensureDownloaded(account, spaceId, attachmentId);
      expect(await first).toEqual({ ok: false, status: 404 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(handedOut).toHaveLength(depths.length);
    expect(handedOut.some(({ settled }) => settled)).toBe(true);
    expect(handedOut.filter(({ settled, same }) => settled && same)).toEqual([]);
  });
});
