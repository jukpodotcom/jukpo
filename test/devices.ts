// Devices running the whole client engine against a real test Server, for integration tests of sync between Users.
import { setTimeout as sleep } from "node:timers/promises";
import {
  deriveLoginKeys,
  encodeBase64,
  exportUserKeys,
  newSalt,
  parseRefusal,
  wrapUserKeys,
  type UserKeys,
} from "@jukpo/core";
import { expect } from "vitest";
import type { MemberChange, SpaceSummary, WorkspaceBridge } from "../app/src/bridge";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import type { HttpClient, SqlDriver } from "../app/src/client/ports";
import { createSessionVault } from "../app/src/client/sessions";
import { openStore, type Store } from "../app/src/client/store";
import { createSyncEngine, type SyncEngine } from "../app/src/client/sync";
import { createWorkspaceClient, type WorkspaceClient } from "../app/src/client/workspace-client";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";
import type { TestServer } from "../server/src/test-app";
import type { TestUser } from "../server/src/test-members";

export const origin = "https://notes.example";

/** A User signing in on a Device, with the Password the Device can check offline when one is set (D7). */
export type SignIn = TestUser & { password?: string };

export type Device = {
  sql: SqlDriver;
  store: Store;
  sync: SyncEngine;
  workspace: WorkspaceClient;
  bridge: WorkspaceBridge;
  /** The Device's Account for each signed-in username. */
  accountOf(username: string): string;
  /** Takes the Device off the network, or only the named Users' requests. */
  setOffline(offline: boolean | readonly string[]): void;
  /** Every refusal the Server answered this Device with, as `method path refusal`. */
  refusals: string[];
  stop(): Promise<void>;
};

export type DeviceOptions = {
  now?: () => number;
  /** Rewrites a Server answer before the Device reads it, as a Server lying about keys would. */
  tamper?: (path: string, res: Response) => Promise<Response>;
  /** Blocks matching requests as network failures even while the rest of the Device is online. */
  block?: (method: string, path: string) => boolean;
};

function fetchToServer(server: TestServer): HttpClient {
  return (url, init) => {
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const path = `${parsed.pathname}${parsed.search}`;
    const method = init.method ?? "GET";
    if (init.body instanceof Uint8Array) {
      return server.request(path, { method, headers, rawBody: Uint8Array.from(init.body), protocol: null });
    }
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    return server.request(path, { method, headers, body, protocol: null });
  };
}

export async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(25);
  }
  throw new Error("Timed out waiting for sync condition.");
}

async function wrappedFor(keys: UserKeys, password: string | undefined): Promise<{ salt: string; wrapped: string }> {
  if (password === undefined) return { salt: "", wrapped: "" };
  const salt = await newSalt();
  const { keyEncryptionKey } = await deriveLoginKeys(password, salt);
  return { salt: encodeBase64(salt), wrapped: encodeBase64(await wrapUserKeys(keys, keyEncryptionKey)) };
}

/** A Device running the whole client engine for `users`, signed in and through its first sync. */
export async function deviceOf(
  server: TestServer,
  users: readonly SignIn[],
  options: DeviceOptions = {},
): Promise<Device> {
  const sql = createDesktopSqlDriver(":memory:");
  const store = await openStore(sql);
  let saved: string | undefined;
  const vault = createSessionVault({
    read: async () => saved,
    write: async (value) => {
      saved = value;
    },
  });
  for (const user of users) {
    const { salt, wrapped } = await wrappedFor(user.keys, user.password);
    await vault.keep({
      origin,
      serverName: "The House",
      username: user.username,
      displayName: user.username.toUpperCase(),
      role: "user",
      token: user.token,
      userId: user.id,
      keys: encodeBase64(await exportUserKeys(user.keys)),
      salt,
      wrappedKeys: wrapped,
    });
  }
  let offline: boolean | ReadonlySet<string> = false;
  const tokens = new Map(users.map((user) => [user.token, user.username]));
  const refusals: string[] = [];
  const toServer = fetchToServer(server);
  const fetch: HttpClient = async (url, init) => {
    const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    const username = tokens.get(token) ?? "";
    if (offline === true || (offline !== false && offline.has(username))) throw new TypeError("fetch failed");
    const { pathname } = new URL(url);
    if (options.block?.(init.method ?? "GET", pathname)) throw new TypeError("fetch failed");
    const res = await toServer(url, init);
    if (!res.ok && res.status !== 404) {
      const refusal = parseRefusal(
        await res
          .clone()
          .json()
          .catch(() => undefined),
      );
      refusals.push(`${init.method ?? "GET"} ${pathname} ${refusal?.error ?? res.status}`);
    }
    return options.tamper ? options.tamper(pathname, res) : res;
  };
  const attachments = createMemoryAttachmentStore();
  const sync = createSyncEngine({ store, attachments, fetch, ...(options.now ? { now: options.now } : {}) });
  const workspace = createWorkspaceClient({
    store,
    attachments,
    vault,
    sync,
    emitEvent: () => {},
    ...(options.now ? { now: options.now } : {}),
  });
  const catalog = await workspace.bridge.spaces.catalog();
  const ids = new Map(catalog.map((entry) => [entry.account.username, entry.accountId]));
  const accountOf = (username: string): string => {
    const id = ids.get(username);
    if (id === undefined) throw new Error(`${username} is not signed in on this Device`);
    return id;
  };
  for (const user of users) {
    await sync.syncNow(accountOf(user.username));
    await waitFor(async () => sync.connectionState(accountOf(user.username)) === "connected");
  }
  return {
    sql,
    store,
    sync,
    workspace,
    bridge: workspace.bridge,
    accountOf,
    setOffline(next) {
      offline = typeof next === "boolean" ? next : new Set(next);
    },
    refusals,
    stop: async () => {
      await workspace.close();
      await store.close();
    },
  };
}

export async function spaceOn(device: Device, username: string, spaceId: string): Promise<SpaceSummary | undefined> {
  const catalog = await device.bridge.spaces.catalog();
  const entry = catalog.find((item) => item.account.username === username);
  return entry?.spaces.find((space) => space.id === spaceId);
}

/** The Owner opens a Space on their Device, uploads it, and applies `changes` to its Members. */
export async function shareSpace(owner: Device, username: string, changes: readonly MemberChange[]): Promise<string> {
  const accountId = owner.accountOf(username);
  const space = await owner.bridge.spaces.create(accountId, "Team");
  await owner.sync.syncNow(accountId);
  expect(await owner.bridge.spaces.updateMembers(accountId, space.id, changes)).toEqual({ missing: [] });
  return space.id;
}
