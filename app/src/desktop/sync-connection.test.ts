import { randomUUID } from "node:crypto";
import { encodeBase64 } from "@jukpo/core";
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

describe("SyncEngine Account metadata", () => {
  it("reports the Server name from GET /spaces and the Account's Display name and role from GET /people", async () => {
    const { store, context } = await makeAccountContext();
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const keys = {
      signingKey: encodeBase64(context.keys.signing.publicKey),
      encryptionKey: encodeBase64(context.keys.encryption.publicKey),
    };
    const me = { id: context.userId, username: "ada", displayName: "Ada L.", role: "user", disabled: false, ...keys };
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/spaces") {
        return json({ serverName: "Atelier", history: randomUUID(), spaces: [], lost: [], deletedUntil: null });
      }
      if (pathname === "/people") {
        return json({ state: "user", serverName: "Atelier", users: [me], deleted: [], invites: [] });
      }
      if (pathname === "/events") {
        const body = new ReadableStream<Uint8Array>({ start() {} });
        return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
      }
      return new Response(JSON.stringify({ error: "bad-request", message: "no" }), { status: 400 });
    };
    const reported: unknown[] = [];
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      onAccountMetadata: (accountId, metadata) => reported.push({ accountId, metadata }),
      onError: () => undefined,
    });
    try {
      await sync.follow(context);
      await vi.waitFor(() => expect(reported).toHaveLength(1));
      expect(reported).toEqual([
        { accountId: context.accountId, metadata: { serverName: "Atelier", displayName: "Ada L.", role: "user" } },
      ]);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });

  it("drops stale metadata when metadataEpoch advances while GET /spaces is in flight", async () => {
    const { store, context } = await makeAccountContext();
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const keys = {
      signingKey: encodeBase64(context.keys.signing.publicKey),
      encryptionKey: encodeBase64(context.keys.encryption.publicKey),
    };
    const me = { id: context.userId, username: "ada", displayName: "Ada", role: "admin", disabled: false, ...keys };
    let releaseSpaces: (() => void) | undefined;
    let spacesEntered: (() => void) | undefined;
    const spacesStarted = new Promise<void>((resolve) => {
      spacesEntered = resolve;
    });
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/spaces") {
        spacesEntered?.();
        await new Promise<void>((resolve) => {
          releaseSpaces = resolve;
        });
        return json({ serverName: "Workshop", history: randomUUID(), spaces: [], lost: [], deletedUntil: null });
      }
      if (pathname === "/people") {
        return json({ state: "user", serverName: "Workshop", users: [me], deleted: [], invites: [] });
      }
      if (pathname === "/events") {
        const body = new ReadableStream<Uint8Array>({ start() {} });
        return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
      }
      return new Response(JSON.stringify({ error: "bad-request", message: "no" }), { status: 400 });
    };

    let seq = 0;
    let applied = 0;
    const reported: unknown[] = [];
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      beginMetadataRead: () => ++seq,
      isMetadataCurrent: (_origin, ticket) => ticket >= applied,
      onAccountMetadata: (accountId, metadata) => reported.push({ accountId, metadata }),
      onError: () => undefined,
    });
    try {
      const following = sync.follow(context);
      await spacesStarted;
      await store.accounts.updateServerName(context.serverOrigin, "Atelier");
      applied = ++seq;
      releaseSpaces?.();
      await following;
      expect((await store.accounts.get(context.accountId))?.lastSyncedAt).not.toBeNull();
      expect((await store.accounts.get(context.accountId))?.serverName).toBe("Atelier");
      expect(reported).toEqual([]);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });
});
