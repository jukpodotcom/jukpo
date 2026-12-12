// In-process Server test fixture with fake socket remote addresses and deterministic lock-based concurrency testing.
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import type { Sql } from "postgres";
import { createApi } from "./api";
import { migrate } from "./migrate";
import { migrations } from "./migrations";
import { test as pgTest } from "./test-postgres";

export type TestRequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  remoteAddress?: string;
  protocol?: string | null;
};

export type TestServer = {
  request: (path: string, options?: TestRequestOptions) => Promise<Response>;
  atOnce: <T>(table: string, work: readonly (() => Promise<T>)[]) => Promise<T[]>;
};

export const test = pgTest.extend("server", async ({ sql, connect }) => {
  await migrate(sql, migrations);
  return createTestServer(sql, connect);
});

export function createTestServer(sql: Sql, connect: () => Sql): TestServer {
  const api = createApi({ sql });

  const request = (path: string, options: TestRequestOptions = {}) => {
    const headers = new Headers(options.headers);
    if (options.protocol !== null) {
      headers.set(PROTOCOL_HEADER, options.protocol ?? String(PROTOCOL_VERSION));
    }
    let body: string | undefined;
    if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.body);
    }
    const req = new Request(`http://localhost${path}`, {
      method: options.method ?? "GET",
      headers,
      body,
    });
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
    } finally {
      releaseLock();
      await txDone;
    }

    return Promise.all(pending);
  };

  return { request, atOnce };
}
