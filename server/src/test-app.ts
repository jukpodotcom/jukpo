// In-process Server test fixture with controllable clock, fake socket addresses, and deterministic concurrency races.
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeBase64, PROTOCOL_HEADER, PROTOCOL_VERSION, type NewUserBody } from "@jukpo/core";
import type { Sql } from "postgres";
import { createApi } from "./api";
import { createDiskAttachmentVolume, type AttachmentVolume } from "./attachment-volume";
import { migrate } from "./migrate";
import { migrations } from "./migrations";
import { setupCode } from "./server-state";
import { test as pgTest } from "./test-postgres";

export type TestRequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Sent as-is instead of a JSON `body`, with `contentType` defaulting to `application/octet-stream`. */
  rawBody?: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;
  contentType?: string;
  token?: string;
  remoteAddress?: string;
  protocol?: string | null;
};

export type TestServer = {
  request: (path: string, options?: TestRequestOptions) => Promise<Response>;
  wait: (ms: number) => void;
  now: () => Date;
  setupCode: () => Promise<string | undefined>;
  atOnce: <T>(table: string, work: readonly (() => Promise<T>)[]) => Promise<T[]>;
  attachments: AttachmentVolume;
  /** This Server's private attachment volume directory, deleted when the test ends. */
  attachmentsDir: string;
};

export const test = pgTest
  .extend("makeServer", async ({ sql, connect }, { onCleanup }) => {
    const dirs: string[] = [];
    onCleanup(async () => void (await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))));
    return async (trustedProxies: ReadonlySet<string> = new Set()) => {
      const server = await createTestServer(sql, connect, trustedProxies);
      dirs.push(server.attachmentsDir);
      return server;
    };
  })
  .extend("server", ({ makeServer }) => makeServer());

async function createTestServer(
  sql: Sql,
  connect: () => Sql,
  trustedProxies: ReadonlySet<string>,
): Promise<TestServer> {
  await migrate(sql, migrations);
  const attachmentsDir = await mkdtemp(join(tmpdir(), "jukpo-attachments-"));
  const attachments = createDiskAttachmentVolume(attachmentsDir);
  let time = new Date("2026-12-12T12:00:00Z").getTime();
  const now = () => new Date(time);
  const wait = (ms: number) => {
    time += ms;
  };
  const api = createApi({ sql, now, trustedProxies, attachments });

  const request = (path: string, options: TestRequestOptions = {}) => {
    const headers = new Headers(options.headers);
    if (options.protocol !== null) {
      headers.set(PROTOCOL_HEADER, options.protocol ?? String(PROTOCOL_VERSION));
    }
    if (options.token !== undefined) {
      headers.set("authorization", `Bearer ${options.token}`);
    }
    let body: BodyInit | undefined;
    if (options.rawBody !== undefined) {
      headers.set("content-type", options.contentType ?? "application/octet-stream");
      body = options.rawBody;
    } else if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.body);
    }
    // Streamed bodies need `duplex`, which Node's RequestInit typings omit.
    const init = { method: options.method ?? "GET", headers, body, duplex: "half" };
    const req = new Request(`http://localhost${path}`, init);
    const env = { incoming: { socket: { remoteAddress: options.remoteAddress ?? "127.0.0.1" } } };
    return Promise.resolve(api.fetch(req, env));
  };

  const atOnce = async <T>(table: string, work: readonly (() => Promise<T>)[]): Promise<T[]> => {
    const blocker = connect();
    const inspector = connect();
    let releaseLock: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let resolveLocked: () => void = () => {};
    let rejectLocked: (error: unknown) => void = () => {};
    const lockAcquired = new Promise<void>((resolve, reject) => {
      resolveLocked = resolve;
      rejectLocked = reject;
    });

    const txDone = blocker
      .begin(async (tx) => {
        await tx`lock table ${tx(table)} in access exclusive mode`;
        resolveLocked();
        await hold;
      })
      .catch((error: unknown) => {
        rejectLocked(error);
        throw error;
      });
    txDone.catch(() => {});

    await lockAcquired;
    const pending = work.map((run) => run());

    try {
      const deadline = Date.now() + 5_000;
      let allWaiting = false;
      while (Date.now() < deadline) {
        const waiting = await inspector`
          select count(*)::int as n
          from pg_stat_activity
          where datname = current_database()
            and wait_event_type = 'Lock'
        `;
        if ((waiting[0]?.n ?? 0) >= work.length) {
          allWaiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (!allWaiting) {
        throw new Error(`atOnce timed out waiting for ${work.length} queries to block on ${table}`);
      }
    } catch (error) {
      releaseLock();
      await txDone.catch(() => {});
      await Promise.allSettled(pending);
      throw error;
    }

    releaseLock();
    await txDone;
    return Promise.all(pending);
  };

  return { request, wait, now, setupCode: () => setupCode(sql), atOnce, attachments, attachmentsDir };
}

export function makeNewUserBody(username: string, displayName = ""): NewUserBody {
  return {
    username,
    displayName,
    salt: encodeBase64(randomBytes(16)),
    proof: encodeBase64(randomBytes(32)),
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(randomBytes(32)),
    signingKey: encodeBase64(randomBytes(32)),
  };
}
