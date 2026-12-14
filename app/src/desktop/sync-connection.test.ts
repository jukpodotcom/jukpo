import { randomUUID } from "node:crypto";
import { newUserKeys } from "@jukpo/core/user-keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectionState } from "../bridge";
import { createMemoryAttachmentStore } from "../client/memory-attachment-store";
import type { HttpClient } from "../client/ports";
import { openStore } from "../client/store";
import { createSyncEngine } from "../client/sync";
import { createDesktopSqlDriver } from "./sql-driver";

async function makeAccountContext() {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  const keys = await newUserKeys();
  const account = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: "http://127.0.0.1:4100",
    serverName: "Studio",
    userId: randomUUID(),
    username: "ada",
    displayName: "Ada Lovelace",
    role: "admin",
  });
  return {
    store,
    context: {
      accountId: account.id,
      serverOrigin: account.serverOrigin,
      userId: account.userId,
      username: account.username,
      token: "tok-1",
      keys,
    },
  };
}

function emptySpacesResponse(): Response {
  return new Response(JSON.stringify({ serverName: "Studio", history: 1, deletedUntil: null, spaces: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("SyncEngine connection state", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tracks connecting -> connected -> offline -> connected across stream drops and reconnects", async () => {
    vi.useFakeTimers();
    const { store, context } = await makeAccountContext();
    let closeFirstStream: (() => void) | undefined;
    let eventsAttempt = 0;

    const fetch: HttpClient = async (input) => {
      const url = input;
      if (url.endsWith("/spaces")) return emptySpacesResponse();
      eventsAttempt++;
      if (eventsAttempt === 1) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            closeFirstStream = () => controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
      }
      const body = new ReadableStream<Uint8Array>({ start() {} });
      return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
    };

    const transitions: ConnectionState[] = [];
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      onConnectionChange: (_accountId, state) => transitions.push(state),
    });
    try {
      await sync.follow(context);
      await vi.advanceTimersByTimeAsync(0);
      expect(sync.connectionState(context.accountId)).toBe("connected");

      closeFirstStream?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(sync.connectionState(context.accountId)).toBe("offline");

      await vi.advanceTimersByTimeAsync(1_000);
      expect(sync.connectionState(context.accountId)).toBe("connected");
      expect(transitions).toEqual(["connected", "offline", "connected"]);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });

  it.each<{ status: number; body: Record<string, string>; expected: ConnectionState }>([
    { status: 401, body: { error: "logged-out" }, expected: "unauthorized" },
    { status: 403, body: { error: "disabled" }, expected: "disabled" },
    { status: 403, body: { error: "deleted" }, expected: "deleted" },
    { status: 426, body: { error: "app-too-old" }, expected: "app-too-old" },
    { status: 426, body: { error: "server-too-old" }, expected: "server-too-old" },
  ])("maps fatal /events refusal $status ($body.error) to $expected", async ({ status, body, expected }) => {
    const { store, context } = await makeAccountContext();
    const fetch: HttpClient = async (input) => {
      const url = input;
      if (url.endsWith("/spaces")) return emptySpacesResponse();
      return new Response(JSON.stringify({ ...body, message: "refused" }), {
        status,
        headers: { "content-type": "application/json" },
      });
    };

    const transitions: ConnectionState[] = [];
    const errors: unknown[] = [];
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      onConnectionChange: (_accountId, state) => transitions.push(state),
      onError: (_accountId, error) => errors.push(error),
    });
    try {
      await sync.follow(context);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(sync.connectionState(context.accountId)).toBe(expected);
      expect(transitions).toEqual([expected]);
      expect(errors).toHaveLength(1);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });

  it("does not emit connection changes or errors after stop() during a pending refusal read", async () => {
    const { store, context } = await makeAccountContext();
    let releaseJson: ((value: unknown) => void) | undefined;
    const jsonStarted = new Promise<void>((resolve) => {
      releaseJson = () => resolve();
    });
    let resolveJsonBody: ((value: unknown) => void) | undefined;

    const fetch: HttpClient = async (input) => {
      const url = input;
      if (url.endsWith("/spaces")) return emptySpacesResponse();
      const response = new Response(null, { status: 401 });
      response.json = () => {
        releaseJson?.(undefined);
        return new Promise((resolve) => {
          resolveJsonBody = resolve;
        });
      };
      return response;
    };

    const transitions: ConnectionState[] = [];
    const errors: unknown[] = [];
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      onConnectionChange: (_accountId, state) => transitions.push(state),
      onError: (_accountId, error) => errors.push(error),
    });
    try {
      await sync.follow(context);
      await jsonStarted;
      sync.stop(context.accountId);
      resolveJsonBody?.({ error: "logged-out" });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(transitions).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });
});
