import { randomUUID } from "node:crypto";
import { encodeBase64 } from "@jukpo/core";
import { newUserKeys } from "@jukpo/core/user-keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectionState } from "../bridge";
import { createMemoryAttachmentStore } from "../client/memory-attachment-store";
import type { HttpClient } from "../client/ports";
import { createServerMetadata } from "../client/server-metadata";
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

  it("reconnects a deleted Account once an Admin restores it without logging out (A10, A11)", async () => {
    vi.useFakeTimers();
    const { store, context } = await makeAccountContext();
    let deleted = true;
    let spacesCalls = 0;
    let eventsCalls = 0;

    const fetch: HttpClient = async (input) => {
      if (input.endsWith("/spaces")) {
        spacesCalls++;
        return emptySpacesResponse();
      }
      eventsCalls++;
      if (deleted) {
        return new Response(JSON.stringify({ error: "deleted", message: "deleted" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      }
      const body = new ReadableStream<Uint8Array>({ start() {} });
      return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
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
      await vi.advanceTimersByTimeAsync(0);
      expect(sync.connectionState(context.accountId)).toBe("deleted");
      expect(eventsCalls).toBe(1);
      expect(errors).toHaveLength(1);
      const spacesBeforeRestore = spacesCalls;

      // Retry cadence stays fixed at 5 s (not exponential backoff) and does not repeat errors.
      await vi.advanceTimersByTimeAsync(4_999);
      expect(eventsCalls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(eventsCalls).toBe(2);
      expect(sync.connectionState(context.accountId)).toBe("deleted");
      expect(errors).toHaveLength(1);

      deleted = false;
      await vi.advanceTimersByTimeAsync(4_999);
      expect(eventsCalls).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(eventsCalls).toBe(3);
      expect(sync.connectionState(context.accountId)).toBe("connected");
      expect(transitions).toEqual(["deleted", "connected"]);
      expect(spacesCalls).toBeGreaterThan(spacesBeforeRestore);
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
  it("persists Server name, Display name, and role through ServerMetadata", async () => {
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
    let changes = 0;
    const metadata = createServerMetadata({ store, onChanged: () => changes++ });
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      metadata,
      onError: () => undefined,
    });
    try {
      await sync.follow(context);
      expect(await store.accounts.get(context.accountId)).toMatchObject({
        serverName: "Atelier",
        displayName: "Ada L.",
        role: "user",
      });
      expect(changes).toBe(1);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });

  it("drops a stale read ticket when a ServerMetadata write lands while GET /people is in flight", async () => {
    const { store, context } = await makeAccountContext();
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const keys = {
      signingKey: encodeBase64(context.keys.signing.publicKey),
      encryptionKey: encodeBase64(context.keys.encryption.publicKey),
    };
    const me = { id: context.userId, username: "ada", displayName: "Ada", role: "admin", disabled: false, ...keys };
    let releasePeople: (() => void) | undefined;
    let peopleEntered: (() => void) | undefined;
    const peopleStarted = new Promise<void>((resolve) => {
      peopleEntered = resolve;
    });
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/spaces") {
        return json({ serverName: "Workshop", history: randomUUID(), spaces: [], lost: [], deletedUntil: null });
      }
      if (pathname === "/people") {
        peopleEntered?.();
        await new Promise<void>((resolve) => {
          releasePeople = resolve;
        });
        return json({ state: "user", serverName: "Workshop", users: [me], deleted: [], invites: [] });
      }
      if (pathname === "/events") {
        const body = new ReadableStream<Uint8Array>({ start() {} });
        return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
      }
      return new Response(JSON.stringify({ error: "bad-request", message: "no" }), { status: 400 });
    };

    let changes = 0;
    const metadata = createServerMetadata({ store, onChanged: () => changes++ });
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      metadata,
      onError: () => undefined,
    });
    try {
      const following = sync.follow(context);
      await peopleStarted;
      await metadata.applyWrite(context.serverOrigin, {
        serverName: "Atelier",
        users: [{ id: context.userId, username: "ada", displayName: "Ada Lovelace", role: "admin" }],
      });
      const changesAfterWrite = changes;
      releasePeople?.();
      await following;
      expect((await store.accounts.get(context.accountId))?.lastSyncedAt).not.toBeNull();
      expect((await store.accounts.get(context.accountId))?.serverName).toBe("Atelier");
      expect(changes).toBe(changesAfterWrite);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });

  it("still applies D6 Space losses when metadata persistence fails", async () => {
    const { store, context } = await makeAccountContext();
    const spaceId = randomUUID();
    await store.spaces.ensureRemote({
      id: spaceId,
      accountId: context.accountId,
      serverOrigin: context.serverOrigin,
      role: "editor",
    });
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/spaces") {
        return new Response(
          JSON.stringify({
            serverName: "Studio",
            history: randomUUID(),
            spaces: [],
            lost: [{ id: spaceId, reason: "removed" }],
            deletedUntil: null,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (pathname === "/people") {
        return new Response(
          JSON.stringify({ state: "user", serverName: "Studio", users: [], deleted: [], invites: [] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (pathname === "/events") {
        return new Response(new ReadableStream<Uint8Array>({ start() {} }), {
          status: 200,
          headers: { "content-type": "application/x-ndjson" },
        });
      }
      return new Response(JSON.stringify({ error: "bad-request", message: "no" }), { status: 400 });
    };

    const errors: unknown[] = [];
    const failingMetadata = {
      beginRead: (origin: string) => ({ origin, seq: 1 }),
      applyRead: async () => {
        throw new Error("vault locked");
      },
      applyWrite: async () => undefined,
    };
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      metadata: failingMetadata,
      onError: (_accountId, error) => errors.push(error),
    });
    try {
      await sync.follow(context);
      expect(errors).toHaveLength(1);
      expect(await store.spaces.listForAccount(context.accountId)).toEqual([]);
    } finally {
      sync.stopAll();
      await store.close();
    }
  });

  it("keeps a sibling Account's demotion when two co-signed-in Accounts sync out of order", async () => {
    const { store, context: ada } = await makeAccountContext();
    const beaKeys = await newUserKeys();
    const beaAccount = await store.accounts.upsert({
      id: randomUUID(),
      serverOrigin: ada.serverOrigin,
      serverName: "Studio",
      userId: randomUUID(),
      username: "bea",
      displayName: "Bea",
      role: "admin",
    });
    const bea = {
      accountId: beaAccount.id,
      serverOrigin: beaAccount.serverOrigin,
      userId: beaAccount.userId,
      username: beaAccount.username,
      token: "tok-bea",
      keys: beaKeys,
    };
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const users = [
      {
        id: ada.userId,
        username: "ada",
        displayName: "Ada L.",
        role: "user",
        disabled: false,
        signingKey: encodeBase64(ada.keys.signing.publicKey),
        encryptionKey: encodeBase64(ada.keys.encryption.publicKey),
      },
      {
        id: bea.userId,
        username: "bea",
        displayName: "Bea O.",
        role: "admin",
        disabled: false,
        signingKey: encodeBase64(bea.keys.signing.publicKey),
        encryptionKey: encodeBase64(bea.keys.encryption.publicKey),
      },
    ];
    let releaseAdaSpaces: (() => void) | undefined;
    let adaSpacesEntered: (() => void) | undefined;
    const adaStarted = new Promise<void>((resolve) => {
      adaSpacesEntered = resolve;
    });
    const fetch: HttpClient = async (url, init) => {
      const { pathname } = new URL(url);
      const auth = new Headers(init.headers).get("authorization");
      if (pathname === "/spaces") {
        if (auth === "Bearer tok-1") {
          adaSpacesEntered?.();
          await new Promise<void>((resolve) => {
            releaseAdaSpaces = resolve;
          });
        }
        return json({ serverName: "Atelier", history: randomUUID(), spaces: [], lost: [], deletedUntil: null });
      }
      if (pathname === "/people") {
        return json({ state: "user", serverName: "Atelier", users, deleted: [], invites: [] });
      }
      if (pathname === "/events") {
        const body = new ReadableStream<Uint8Array>({ start() {} });
        return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
      }
      return new Response(JSON.stringify({ error: "bad-request", message: "no" }), { status: 400 });
    };

    const metadata = createServerMetadata({ store });
    const sync = createSyncEngine({
      store,
      attachments: createMemoryAttachmentStore(),
      fetch,
      metadata,
      onError: () => undefined,
    });
    try {
      const adaSync = sync.follow(ada);
      await adaStarted;
      await sync.follow(bea);
      releaseAdaSpaces?.();
      await adaSync;
      expect(await store.accounts.get(ada.accountId)).toMatchObject({
        serverName: "Atelier",
        displayName: "Ada L.",
        role: "user",
      });
      expect(await store.accounts.get(bea.accountId)).toMatchObject({
        serverName: "Atelier",
        displayName: "Bea O.",
        role: "admin",
      });
    } finally {
      sync.stopAll();
      await store.close();
    }
  });
});
