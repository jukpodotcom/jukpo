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
import { attachmentBlockTypes, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect } from "vitest";
import type { MemberChange, SpaceSummary, WorkspaceBridge } from "../app/src/bridge";
import { LEASE_MS } from "../app/src/client/lease";
import { createMemoryAttachmentStore } from "../app/src/client/memory-attachment-store";
import type { HttpClient } from "../app/src/client/ports";
import { createSessionVault } from "../app/src/client/sessions";
import { openStore, type Store } from "../app/src/client/store";
import { createSyncEngine, type SyncEngine } from "../app/src/client/sync";
import { loadSpaceKeys } from "../app/src/client/sync/keys";
import { createWorkspaceClient, type WorkspaceClient } from "../app/src/client/workspace-client";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";
import { test, type TestServer } from "../server/src/test-app";
import { joinUser, post, setupAdmin, type TestUser } from "../server/src/test-members";
import { sweepExpired } from "../server/src/sweeper";

const origin = "https://notes.example";

/** A User signing in on a Device, with the Password the Device can check offline when one is set (D7). */
type SignIn = TestUser & { password?: string };

type Device = {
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

type DeviceOptions = {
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

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 8_000): Promise<void> {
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
async function deviceOf(server: TestServer, users: readonly SignIn[], options: DeviceOptions = {}): Promise<Device> {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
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
      workspace.stopAll();
      await store.close();
    },
  };
}

async function spaceOn(device: Device, username: string, spaceId: string): Promise<SpaceSummary | undefined> {
  const catalog = await device.bridge.spaces.catalog();
  const entry = catalog.find((item) => item.account.username === username);
  return entry?.spaces.find((space) => space.id === spaceId);
}

async function titleOn(device: Device, spaceId: string, noteId: string): Promise<string | undefined> {
  return (await device.store.notes.get(spaceId, noteId))?.title;
}

/** Retitles a Page through the Bridge, as an editor typing into it would. */
async function retitle(device: Device, username: string, spaceId: string, noteId: string, title: string) {
  const snapshot = await device.bridge.notes.load(spaceId, noteId);
  const doc = new NoteDoc(snapshot?.state ?? new Uint8Array());
  let delta: Uint8Array | undefined;
  doc.onEdit((update) => {
    delta = update;
  });
  doc.title = title;
  doc.destroy();
  if (delta === undefined) throw new Error("Expected an edit");
  await device.bridge.notes.saveUpdate(device.accountOf(username), spaceId, noteId, delta);
}

/** The Owner opens a Space on their Device, uploads it, and applies `changes` to its Members. */
async function shareSpace(owner: Device, username: string, changes: readonly MemberChange[]): Promise<string> {
  const accountId = owner.accountOf(username);
  const space = await owner.bridge.spaces.create(accountId, "Team");
  await owner.sync.syncNow(accountId);
  expect(await owner.bridge.spaces.updateMembers(accountId, space.id, changes)).toEqual({ missing: [] });
  return space.id;
}

async function membershipOn(device: Device, username: string, spaceId: string, user: TestUser) {
  const account = {
    accountId: device.accountOf(username),
    serverOrigin: origin,
    userId: user.id,
    username: user.username,
    token: user.token,
    keys: user.keys,
  };
  return (await loadSpaceKeys(device.store, account, spaceId))?.membership;
}

describe("membership sync against a real Server", () => {
  test("grants and recasts Members live and shows every Member their roles and names (M11, M12)", async ({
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
      // Each Member's Device learns of the grant from the events stream alone (M12).
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.role === "editor");
      await waitFor(async () => {
        const team = await spaceOn(kimPhone, "kim", teamId);
        return team?.shared === true && team.name === "Team";
      });
      expect(await spaceOn(kimPhone, "kim", teamId)).toMatchObject({ role: "reader", locked: false });
      const roster = [
        { userId: alex.id, username: "alex", displayName: "ALEX", role: "owner" },
        { userId: sam.id, username: "sam", displayName: "SAM", role: "editor" },
        { userId: kim.id, username: "kim", displayName: "KIM", role: "reader" },
      ];
      expect(await kimPhone.bridge.spaces.members(teamId)).toEqual(roster);
      expect(await laptop.bridge.spaces.members(teamId)).toEqual(roster);
      expect(await laptop.bridge.spaces.people(laptop.accountOf("alex"))).toEqual([
        { id: kim.id, username: "kim", displayName: "KIM" },
        { id: sam.id, username: "sam", displayName: "SAM" },
      ]);

      // A Reader's Device shows the current Display name after its next sync (M11).
      expect((await post(server, "/me/display-name", kim, { displayName: "Kim K" })).status).toBe(200);
      await samPhone.sync.syncNow(samPhone.accountOf("sam"));
      expect((await samPhone.bridge.spaces.members(teamId))[2]).toMatchObject({ displayName: "Kim K" });

      // Role changes reach both Devices without a reload, and a Reader cannot write.
      const alexId = laptop.accountOf("alex");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [
        { kind: "role", username: "kim", role: "editor" },
        { kind: "role", username: "sam", role: "reader" },
      ]);
      await waitFor(async () => (await spaceOn(kimPhone, "kim", teamId))?.role === "editor");
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.role === "reader");
      await expect(samPhone.bridge.notes.create(samPhone.accountOf("sam"), teamId, null, "No")).rejects.toThrow(
        "permission",
      );
      const note = await kimPhone.bridge.notes.create(kimPhone.accountOf("kim"), teamId, null, "From Kim");
      await waitFor(async () => (await titleOn(laptop, teamId, note.id)) === "From Kim");
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("removes a Member, rotates the key, and re-seals a remaining Member's offline edits (M13, M14, N12)", async ({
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
        { kind: "grant", username: "kim", role: "editor" },
      ]);
      const note = await laptop.bridge.notes.create(laptop.accountOf("alex"), teamId, null, "Plan");
      await waitFor(async () => (await titleOn(samPhone, teamId, note.id)) === "Plan");
      await waitFor(async () => (await titleOn(kimPhone, teamId, note.id)) === "Plan");

      samPhone.setOffline(true);
      await retitle(samPhone, "sam", teamId, note.id, "Plan from Sam offline");
      await laptop.bridge.spaces.updateMembers(laptop.accountOf("alex"), teamId, [{ kind: "remove", username: "kim" }]);
      expect((await membershipOn(laptop, "alex", teamId, alex))?.key).toBe(2);
      // Kim's Device had nothing unsent, so it drops the Space at once (M14).
      await waitFor(
        async () => (await kimPhone.store.spaces.getForAccount(kimPhone.accountOf("kim"), teamId)) === undefined,
      );
      expect(await kimPhone.store.spaces.get(teamId)).toBeUndefined();

      // Sam's edit was sealed under key 1 offline: the Server refuses it once, then it goes under key 2 (N12).
      samPhone.setOffline(false);
      expect(await samPhone.sync.flushSpace(samPhone.accountOf("sam"), teamId)).toMatchObject({ ok: true, pushed: 1 });
      expect(samPhone.refusals).toContain(`POST /spaces/${teamId}/records old-key`);
      await waitFor(async () => (await titleOn(laptop, teamId, note.id)) === "Plan from Sam offline");
      expect((await laptop.bridge.spaces.members(teamId)).map((member) => member.username)).toEqual(["alex", "sam"]);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("writes a leaving Member's removal and a new key from the Owner's Device (M13, M15)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    try {
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId)) !== undefined);
      await expect(laptop.bridge.spaces.leave(laptop.accountOf("alex"), teamId)).rejects.toThrow("Hand this space");

      await samPhone.bridge.spaces.leave(samPhone.accountOf("sam"), teamId);
      expect(await spaceOn(samPhone, "sam", teamId)).toBeUndefined();
      await waitFor(async () => (await membershipOn(laptop, "alex", teamId, alex))?.key === 2);
      expect((await membershipOn(laptop, "alex", teamId, alex))?.members).toEqual([]);
      expect(await laptop.bridge.spaces.members(teamId)).toEqual([
        { userId: alex.id, username: "alex", displayName: "ALEX", role: "owner" },
      ]);
      expect(await spaceOn(laptop, "alex", teamId)).toMatchObject({ shared: false });
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("hands a Space over, drops it from the old Owner, and has the new Owner rotate the key (M16)", async ({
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
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId)) !== undefined);
      await waitFor(async () => (await spaceOn(kimPhone, "kim", teamId)) !== undefined);

      await laptop.bridge.spaces.handOver(laptop.accountOf("alex"), teamId, "sam");
      expect(await spaceOn(laptop, "alex", teamId)).toBeUndefined();
      // The hand-over owes a rotation, which Sam's Device writes as soon as it learns it is the Owner.
      await waitFor(async () => (await membershipOn(samPhone, "sam", teamId, sam))?.key === 2);
      const membership = await membershipOn(samPhone, "sam", teamId, sam);
      expect(membership).toMatchObject({ key: 2, owner: { id: sam.id } });
      expect(membership?.members.map((member) => member.username)).toEqual(["kim"]);
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ role: "owner" });
      await waitFor(async () => (await membershipOn(kimPhone, "kim", teamId, kim))?.key === 2);
      expect((await kimPhone.bridge.spaces.members(teamId)).map(({ username, role }) => `${username}:${role}`)).toEqual(
        ["sam:owner", "kim:reader"],
      );
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("drops a deleted Space from every Member's Device (D1, D6)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    try {
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "reader" }]);
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId)) !== undefined);
      await expect(samPhone.bridge.spaces.remove(samPhone.accountOf("sam"), teamId)).rejects.toThrow("owner");

      await laptop.bridge.spaces.remove(laptop.accountOf("alex"), teamId);
      expect(await laptop.store.spaces.get(teamId)).toBeUndefined();
      await waitFor(async () => (await samPhone.store.spaces.get(teamId)) === undefined);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("holds a deleted Owner's Space read-only until Undo, and drops it once the Lease ends (D4, M20)", async ({
    server,
    sql,
  }) => {
    const root = await setupAdmin(server, "root");
    const alex = await joinUser(server, root, "alex");
    const sam = await joinUser(server, root, "sam");
    const laptop = await deviceOf(server, [alex]);
    const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
    // Sam's first Device signs in after the grant, so the shared Space is the only one Sam can write to.
    const samPhone = await deviceOf(server, [sam]);
    try {
      const samId = samPhone.accountOf("sam");
      const note = await laptop.bridge.notes.create(laptop.accountOf("alex"), teamId, null, "Notes");
      await waitFor(async () => (await titleOn(samPhone, teamId, note.id)) === "Notes");
      expect((await samPhone.store.spaces.listForAccount(samId)).map((space) => space.id)).toEqual([teamId]);
      samPhone.setOffline(true);
      await retitle(samPhone, "sam", teamId, note.id, "Notes before the deletion");
      samPhone.setOffline(false);

      expect((await post(server, "/users/alex/delete", root)).status).toBe(200);
      await samPhone.sync.syncNow(samId);
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ held: true, refusal: null });
      // A held Space opens no Personal Space, keeps Sam's unsent edit, and refuses new ones (M20, D4).
      expect((await samPhone.store.spaces.listForAccount(samId)).map((space) => space.id)).toEqual([teamId]);
      expect(await samPhone.store.outbox.hasPendingChanges(samId, teamId)).toBe(true);
      await expect(retitle(samPhone, "sam", teamId, note.id, "No")).rejects.toThrow("read-only");
      expect(await samPhone.bridge.spaces.load(teamId)).toMatchObject({ notes: [{ id: note.id }] });
      await laptop.sync.syncNow(laptop.accountOf("alex"));
      expect(await spaceOn(laptop, "alex", teamId)).toMatchObject({ held: true });

      // Undo lets everyone back in with their roles, and the held edit goes through.
      expect((await post(server, "/users/alex/restore", root)).status).toBe(200);
      await samPhone.sync.syncNow(samId);
      await laptop.sync.syncNow(laptop.accountOf("alex"));
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ held: false, role: "editor" });
      expect(await spaceOn(laptop, "alex", teamId)).toMatchObject({ held: false, role: "owner" });
      await waitFor(async () => (await titleOn(laptop, teamId, note.id)) === "Notes before the deletion");
      await retitle(samPhone, "sam", teamId, note.id, "Notes after Undo");
      await waitFor(async () => (await titleOn(laptop, teamId, note.id)) === "Notes after Undo");

      // Deleted again and never restored, the Space goes once the Lease ends.
      expect((await post(server, "/users/alex/delete", root)).status).toBe(200);
      await samPhone.sync.syncNow(samId);
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ held: true });
      server.wait(LEASE_MS + 1);
      await sweepExpired(sql, server.now());
      await samPhone.sync.syncNow(samId);
      expect(await samPhone.store.spaces.get(teamId)).toBeUndefined();
      // With nothing held any more, Sam's Device opens a Personal Space (M20).
      expect((await samPhone.store.spaces.listForAccount(samId)).map((space) => space.name)).toEqual(["Personal"]);
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("reports a deleted User a grant names and saves the rest (M22)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    await joinUser(server, alex, "kim");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const team = await laptop.bridge.spaces.create(alexId, "Team");
      await laptop.sync.syncNow(alexId);
      expect((await laptop.bridge.spaces.people(alexId)).map((person) => person.username)).toEqual(["kim", "sam"]);
      expect((await post(server, "/users/kim/delete", alex)).status).toBe(200);

      expect(
        await laptop.bridge.spaces.updateMembers(alexId, team.id, [
          { kind: "grant", username: "kim", role: "editor" },
          { kind: "grant", username: "sam", role: "reader" },
        ]),
      ).toEqual({ missing: ["kim"] });
      expect((await laptop.bridge.spaces.members(team.id)).map((member) => member.username)).toEqual(["alex", "sam"]);
      await waitFor(async () => (await spaceOn(samPhone, "sam", team.id))?.role === "reader");
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("pins keys on first sight and removes Members of unknown keys when rotating (E11)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const forged = encodeBase64(kim.keys.signing.publicKey.map((byte) => byte ^ 1));
    let lying = false;
    const lie = async (path: string, res: Response): Promise<Response> => {
      if (!lying || path !== "/people") return res;
      const json: unknown = await res.json();
      if (typeof json !== "object" || json === null) return Response.json(json);
      const users: unknown = Reflect.get(json, "users");
      const forge = (user: unknown) =>
        typeof user === "object" && user !== null && Reflect.get(user, "username") === "kim"
          ? { ...user, signingKey: forged }
          : user;
      return Response.json({ ...json, users: Array.isArray(users) ? users.map(forge) : users });
    };
    const laptop = await deviceOf(server, [alex], { tamper: lie });
    const samPhone = await deviceOf(server, [sam]);
    const kimPhone = await deviceOf(server, [kim]);
    try {
      const alexId = laptop.accountOf("alex");
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "editor" },
      ]);
      // Kim's keys are pinned, so a Server swapping them is refused, and the share picker leaves Kim out.
      lying = true;
      expect((await laptop.bridge.spaces.people(alexId)).map((person) => person.username)).toEqual(["sam"]);
      expect((await laptop.store.knownUsers.get(origin, kim.id))?.signingKey).toEqual(kim.keys.signing.publicKey);

      // A second Device of Alex's meets Kim first through the lying Server, so it pins the forged keys.
      const tablet = await deviceOf(server, [alex], { tamper: lie });
      try {
        await waitFor(async () => (await spaceOn(tablet, "alex", teamId)) !== undefined);
        expect(encodeBase64((await tablet.store.knownUsers.get(origin, kim.id))?.signingKey ?? new Uint8Array())).toBe(
          forged,
        );
        // Removing Sam rotates the key, and the new key reaches only Members whose keys this Device holds.
        await tablet.bridge.spaces.updateMembers(tablet.accountOf("alex"), teamId, [
          { kind: "remove", username: "sam" },
        ]);
        expect((await membershipOn(tablet, "alex", teamId, alex))?.members).toEqual([]);
        await waitFor(async () => (await samPhone.store.spaces.get(teamId)) === undefined);
        await waitFor(async () => (await kimPhone.store.spaces.get(teamId)) === undefined);
      } finally {
        await tablet.stop();
      }
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop(), kimPhone.stop()]);
    }
  });

  test("locks shared Spaces a Lease after the last sync until a local Password check (D7)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    let clock = Date.now();
    const now = () => clock;
    const laptop = await deviceOf(server, [{ ...alex, password: "alex password" }], { now });
    // Sam and Kim share one Device, as two Accounts holding the same Space.
    const kim = await joinUser(server, alex, "kim");
    const shared = await deviceOf(server, [sam, { ...kim, password: "kim password" }], { now });
    try {
      const alexId = laptop.accountOf("alex");
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "reader" },
      ]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Team plan");
      const personal = (await laptop.store.spaces.listForAccount(alexId)).find((space) => space.name === "Personal");
      if (personal === undefined) throw new Error("Expected a Personal Space");
      await laptop.sync.syncNow(alexId);
      await waitFor(async () => (await titleOn(shared, teamId, note.id)) === "Team plan");

      // A week offline locks the shared Space, but never the Personal one.
      laptop.setOffline(true);
      clock += LEASE_MS + 1;
      expect(await spaceOn(laptop, "alex", teamId)).toMatchObject({ locked: true });
      expect(await spaceOn(laptop, "alex", personal.id)).toMatchObject({ locked: false });
      await expect(laptop.bridge.spaces.load(teamId)).rejects.toThrow("Unlock this space");
      await expect(laptop.bridge.notes.load(teamId, note.id)).rejects.toThrow("Unlock this space");
      expect((await laptop.bridge.index.recentPages()).map((page) => page.spaceId)).not.toContain(teamId);
      await laptop.bridge.spaces.load(personal.id);

      // The Password unlocks it with no Server at all.
      expect(await laptop.bridge.spaces.unlockOffline(alexId, "wrong password")).toBe(false);
      expect(await laptop.bridge.spaces.unlockOffline(alexId, "alex password")).toBe(true);
      expect(await laptop.bridge.notes.load(teamId, note.id)).toMatchObject({ title: "Team plan" });
      expect((await laptop.bridge.index.recentPages()).map((page) => page.spaceId)).toContain(teamId);

      // A sync resets the Lease, even after a restart forgets the unlock.
      laptop.workspace.stopAccount(origin, "alex");
      expect(await spaceOn(laptop, "alex", teamId)).toMatchObject({ locked: true });
      laptop.setOffline(false);
      await laptop.sync.syncNow(alexId);
      expect(await spaceOn(laptop, "alex", teamId)).toMatchObject({ locked: false });

      // Two Accounts on one Device: the Space stays open while either is synced or unlocked.
      const samId = shared.accountOf("sam");
      const kimId = shared.accountOf("kim");
      shared.setOffline(["sam"]);
      clock += LEASE_MS / 2;
      await shared.sync.syncNow(kimId);
      clock += LEASE_MS / 2 + 1;
      expect(await spaceOn(shared, "sam", teamId)).toMatchObject({ locked: false });
      shared.setOffline(true);
      clock += LEASE_MS;
      expect(await spaceOn(shared, "sam", teamId)).toMatchObject({ locked: true });
      expect(await shared.bridge.spaces.unlockOffline(samId, "anything")).toBe(false);
      expect(await shared.bridge.spaces.unlockOffline(kimId, "kim password")).toBe(true);
      expect(await spaceOn(shared, "sam", teamId)).toMatchObject({ locked: false });
      await retitle(shared, "sam", teamId, note.id, "Edited while unlocked");
    } finally {
      await Promise.all([laptop.stop(), shared.stop()]);
    }
  });

  test("sets aside edits refused as read-only, lists them, and reverts to the Server's state (N13)", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Draft");
      await waitFor(async () => (await titleOn(samPhone, teamId, note.id)) === "Draft");

      samPhone.setOffline(true);
      await retitle(samPhone, "sam", teamId, note.id, "Draft by Sam");
      await samPhone.bridge.tree.createFolder(samId, teamId, null, "Sam's folder");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      samPhone.setOffline(false);
      await samPhone.sync.flushSpace(samId, teamId);

      expect(samPhone.refusals).toContain(`POST /spaces/${teamId}/records read-only`);
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({
        role: "reader",
        refusal: "read-only",
        hasRefusedEdits: true,
      });
      const refused = await samPhone.bridge.spaces.refusedEdits(samId, teamId);
      expect(refused).toMatchObject({ refusal: "read-only", hasSpaceChanges: true });
      expect(refused.notes.map(({ noteId, title, reason }) => ({ noteId, title, reason }))).toEqual([
        { noteId: note.id, title: "Draft by Sam", reason: "read-only" },
      ]);
      expect(new NoteDoc(refused.notes[0]?.state ?? new Uint8Array()).title).toBe("Draft by Sam");

      await samPhone.bridge.spaces.dropRefusedEdits(samId, teamId);
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ refusal: null, hasRefusedEdits: false });
      expect(await titleOn(samPhone, teamId, note.id)).toBe("Draft");
      expect(await samPhone.bridge.spaces.load(teamId)).toMatchObject({ folders: [], notes: [{ id: note.id }] });
      expect(await samPhone.store.outbox.countPending(samId, teamId)).toBe(0);
      expect(await titleOn(laptop, teamId, note.id)).toBe("Draft");

      // Made an Editor again, Sam writes as before.
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "editor" }]);
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.role === "editor");
      await retitle(samPhone, "sam", teamId, note.id, "Draft, edited again");
      await waitFor(async () => (await titleOn(laptop, teamId, note.id)) === "Draft, edited again");
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("keeps a lost Space with unsent edits for export until they are dropped (M14, N13)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Shared");
      await waitFor(async () => (await titleOn(samPhone, teamId, note.id)) === "Shared");

      samPhone.setOffline(true);
      await retitle(samPhone, "sam", teamId, note.id, "Unsent by Sam");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "remove", username: "sam" }]);
      samPhone.setOffline(false);
      await samPhone.sync.syncNow(samId);

      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ refusal: "not-a-member", hasRefusedEdits: true });
      const refused = await samPhone.bridge.spaces.refusedEdits(samId, teamId);
      expect(refused.notes.map(({ title, reason }) => ({ title, reason }))).toEqual([
        { title: "Unsent by Sam", reason: "not-a-member" },
      ]);
      await expect(retitle(samPhone, "sam", teamId, note.id, "No")).rejects.toThrow("access");
      expect(await titleOn(laptop, teamId, note.id)).toBe("Shared");

      await samPhone.bridge.spaces.dropRefusedEdits(samId, teamId);
      expect(await spaceOn(samPhone, "sam", teamId)).toBeUndefined();
      expect(await samPhone.store.spaces.get(teamId)).toBeUndefined();
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("keeps an erased Page's unsent edits for export while the rest still upload (N10, N13)", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const doomed = await laptop.bridge.notes.create(alexId, teamId, null, "Doomed");
      const kept = await laptop.bridge.notes.create(alexId, teamId, null, "Kept");
      await waitFor(async () => (await titleOn(samPhone, teamId, kept.id)) === "Kept");
      await waitFor(async () => (await titleOn(samPhone, teamId, doomed.id)) === "Doomed");

      samPhone.setOffline(true);
      await retitle(samPhone, "sam", teamId, doomed.id, "Doomed, edited by Sam");
      await retitle(samPhone, "sam", teamId, kept.id, "Kept, edited by Sam");
      await laptop.bridge.trash.add(alexId, teamId, { kind: "note", id: doomed.id });
      await laptop.bridge.trash.erase(alexId, teamId, { kind: "note", id: doomed.id });
      samPhone.setOffline(false);
      expect(await samPhone.sync.flushSpace(samId, teamId)).toMatchObject({ ok: true });

      expect(samPhone.refusals).toContain(`POST /spaces/${teamId}/records erased`);
      await waitFor(async () => (await titleOn(laptop, teamId, kept.id)) === "Kept, edited by Sam");
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ refusal: null, hasRefusedEdits: true });
      const refused = await samPhone.bridge.spaces.refusedEdits(samId, teamId);
      expect(refused.notes.map(({ noteId, title, reason }) => ({ noteId, title, reason }))).toEqual([
        { noteId: doomed.id, title: "Doomed, edited by Sam", reason: "erased" },
      ]);

      await samPhone.bridge.spaces.dropRefusedEdits(samId, teamId, doomed.id);
      expect(await samPhone.bridge.spaces.refusedEdits(samId, teamId)).toEqual({
        refusal: null,
        notes: [],
        hasSpaceChanges: false,
      });
      expect(await spaceOn(samPhone, "sam", teamId)).toMatchObject({ hasRefusedEdits: false });
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("multi-Account guards checkpoints, lost-drop revert, erased fallbacks, and Attachment reads", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const laptop = await deviceOf(server, [alex]);
    const shared = await deviceOf(server, [sam, kim]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = shared.accountOf("sam");
      const kimId = shared.accountOf("kim");
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "editor" },
      ]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Draft");
      const doomed = await laptop.bridge.notes.create(alexId, teamId, null, "Doomed");
      await waitFor(async () => (await spaceOn(shared, "kim", teamId))?.role === "editor");
      await waitFor(async () => (await titleOn(shared, teamId, doomed.id)) === "Doomed");

      // 1. Sam's read-only refused edit must never reach the Server through Kim's checkpoint.
      shared.setOffline(["sam", "kim"]);
      const loaded = await shared.bridge.notes.load(teamId, note.id);
      if (loaded === undefined) throw new Error("Expected loaded note");
      const doc = new NoteDoc(loaded.state);
      let bigDelta: Uint8Array | undefined;
      doc.onEdit((u) => {
        bigDelta = u;
      });
      doc.setProperty("blob", { type: "text", value: "x".repeat(22_000) });
      doc.destroy();
      if (bigDelta === undefined) throw new Error("Expected property delta");
      await shared.bridge.notes.saveUpdate(kimId, teamId, note.id, bigDelta);
      await retitle(shared, "sam", teamId, note.id, "Draft by Sam");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      shared.setOffline(["sam"]);
      const pushed = await shared.sync.flushSpace(kimId, teamId);
      expect(pushed).toEqual({ ok: true, pushed: 1, checkpointsSent: 0 });
      shared.setOffline(false);
      await shared.sync.flushSpace(samId, teamId);
      await waitFor(async () => (await spaceOn(shared, "sam", teamId))?.refusal === "read-only");
      await laptop.sync.syncNow(alexId);
      expect(await titleOn(laptop, teamId, note.id)).toBe("Draft");

      // 2. Reverting Sam's read-only edits preserves Kim's unsent edit to a Page erased meanwhile.
      shared.setOffline(["kim"]);
      await retitle(shared, "kim", teamId, doomed.id, "Doomed by Kim");
      await laptop.bridge.trash.add(alexId, teamId, { kind: "note", id: doomed.id });
      await laptop.bridge.trash.erase(alexId, teamId, { kind: "note", id: doomed.id });
      await shared.bridge.spaces.dropRefusedEdits(samId, teamId);
      const kimRefused = await shared.bridge.spaces.refusedEdits(kimId, teamId);
      expect(kimRefused.notes.map(({ noteId, title, reason }) => ({ noteId, title, reason }))).toEqual([
        { noteId: doomed.id, title: "Doomed by Kim", reason: "erased" },
      ]);
      await shared.bridge.spaces.dropRefusedEdits(kimId, teamId, doomed.id);

      // 3. Dropping Sam's lost Space reverts Kim's copy, and Attachment reads prefer live Kim over lost Sam.
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "editor" }]);
      await waitFor(async () => (await spaceOn(shared, "sam", teamId))?.role === "editor");
      const att = await laptop.workspace.attachments.add(alexId, teamId, note.id, {
        name: "hello.txt",
        mime: "text/plain",
        data: new TextEncoder().encode("hello world"),
      });
      const noteForAtt = await laptop.bridge.notes.load(teamId, note.id);
      if (noteForAtt === undefined) throw new Error("Expected note for attachment");
      const attDoc = new NoteDoc(noteForAtt.state);
      let attDelta: Uint8Array | undefined;
      attDoc.onEdit((u) => {
        attDelta = u;
      });
      attDoc.blocks = [{ type: attachmentBlockTypes.file, attrs: { attachment: att.id } }];
      attDoc.destroy();
      if (attDelta === undefined) throw new Error("Expected attachment delta");
      await laptop.bridge.notes.saveUpdate(alexId, teamId, note.id, attDelta);
      await laptop.sync.flushSpace(alexId, teamId);
      await waitFor(async () => (await laptop.store.attachments.get(teamId, att.id))?.state === "ready");
      await waitFor(async () => (await shared.store.attachments.get(teamId, att.id)) !== undefined);

      shared.setOffline(false);
      shared.setOffline(["sam"]);
      await retitle(shared, "sam", teamId, note.id, "Sam Lost Edit");
      await shared.bridge.tree.createFolder(samId, teamId, null, "Sam Lost Folder");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "remove", username: "sam" }]);
      shared.setOffline(false);
      await shared.sync.syncNow(samId);
      expect(await spaceOn(shared, "sam", teamId)).toMatchObject({ refusal: "not-a-member" });

      // Sam is signed in first and lost, yet reading the remote Attachment succeeds through live Kim.
      const readAtt = await shared.workspace.attachments.read(teamId, att.id);
      expect(new TextDecoder().decode(readAtt.data)).toBe("hello world");

      // Dropping Sam's lost Space reverts Sam's refused title & folder so Kim sees clean Server state.
      await shared.bridge.spaces.dropRefusedEdits(samId, teamId);
      const kimContents = await shared.bridge.spaces.load(teamId);
      expect(kimContents.folders).toEqual([]);
      expect(await titleOn(shared, teamId, note.id)).toBe("Draft");
    } finally {
      await Promise.all([laptop.stop(), shared.stop()]);
    }
  });

  test("protects held Spaces on read-only drop, survives offline drop, and filters recentPages", async ({ server }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    let now = Date.parse("2026-12-16T00:00:00.000Z");
    const laptop = await deviceOf(server, [alex]);
    const phone = await deviceOf(server, [{ ...sam, password: "sam-password-123" }, kim], { now: () => now });
    try {
      const alexId = laptop.accountOf("alex");
      const samId = phone.accountOf("sam");
      const kimId = phone.accountOf("kim");
      const personalId = (await phone.bridge.spaces.catalog())
        .find((entry) => entry.accountId === samId)
        ?.spaces.find((space) => !space.shared)?.id;
      if (personalId === undefined) throw new Error("Expected Sam's Personal Space");

      const p1 = await phone.bridge.notes.create(samId, personalId, null, "Personal 1");
      await sleep(5);
      const p2 = await phone.bridge.notes.create(samId, personalId, null, "Personal 2");
      await sleep(5);

      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "editor" },
      ]);
      const plan = await laptop.bridge.notes.create(alexId, teamId, null, "Plan");
      await waitFor(async () => (await spaceOn(phone, "sam", teamId))?.role === "editor");
      await waitFor(async () => (await spaceOn(phone, "kim", teamId))?.role === "editor");
      await waitFor(async () => (await titleOn(phone, teamId, plan.id)) === "Plan");

      // Create 3 newer Pages in the shared Space so they outrank Personal 1 & 2, then expire the Lease.
      for (const title of ["Team 1", "Team 2", "Team 3"]) {
        now += 10;
        await phone.bridge.notes.create(samId, teamId, null, title);
      }
      await phone.sync.flushSpace(samId, teamId);
      const lockedClock = now + LEASE_MS + 1_000;
      now = lockedClock;
      const recent = await phone.bridge.index.recentPages(3);
      expect(recent.map((page) => page.noteId).sort()).toEqual([p1.id, p2.id].sort());

      // Refresh Lease by syncing, then make Sam read-only with refused edits.
      await phone.sync.syncNow(samId);
      await phone.sync.syncNow(kimId);
      phone.setOffline(["sam"]);
      await retitle(phone, "sam", teamId, plan.id, "Plan by Sam");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      phone.setOffline(false);
      await phone.sync.flushSpace(samId, teamId);
      await waitFor(async () => (await spaceOn(phone, "sam", teamId))?.refusal === "read-only");

      // Deleting Owner Alex holds the Space; dropping read-only edits while held must refuse rather than wipe.
      const admin2 = await joinUser(server, alex, "admin2");
      expect((await post(server, "/users/admin2/make-admin", alex)).status).toBe(200);
      expect((await post(server, "/users/alex/delete", admin2)).status).toBe(200);
      await waitFor(async () => (await spaceOn(phone, "sam", teamId))?.held === true);
      await expect(phone.bridge.spaces.dropRefusedEdits(samId, teamId)).rejects.toThrow("owner's account is deleted");
      expect(await titleOn(phone, teamId, plan.id)).toBe("Plan by Sam");

      // After Undo reopens the Space, dropping Sam's read-only edits offline still preserves Kim's pending Page.
      expect((await post(server, "/users/alex/restore", admin2)).status).toBe(200);
      await waitFor(async () => (await spaceOn(phone, "sam", teamId))?.held === false);
      phone.setOffline(true);
      const kimOffline = await phone.bridge.notes.create(kimId, teamId, null, "Kim Offline Page");
      await expect(phone.bridge.spaces.dropRefusedEdits(samId, teamId)).resolves.toBeUndefined();
      expect(await titleOn(phone, teamId, kimOffline.id)).toBe("Kim Offline Page");
    } finally {
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("preserves pending Attachments on read-only/loss and syncs live deleted User automatically", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const admin2 = await joinUser(server, alex, "admin2");
    expect((await post(server, "/users/admin2/make-admin", alex)).status).toBe(200);

    let blockUploads = true;
    const laptop = await deviceOf(server, [alex]);
    const samPhone = await deviceOf(server, [sam], {
      block: (method, path) => blockUploads && method === "PUT" && path.includes("/attachments/"),
    });
    try {
      const alexId = laptop.accountOf("alex");
      const samId = samPhone.accountOf("sam");
      const teamId = await shareSpace(laptop, "alex", [{ kind: "grant", username: "sam", role: "editor" }]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "With File");
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.role === "editor");
      await waitFor(async () => (await titleOn(samPhone, teamId, note.id)) === "With File");

      // Sam attaches a file; Note text syncs while Attachment upload stays blocked.
      const att = await samPhone.workspace.attachments.add(samId, teamId, note.id, {
        name: "photo.png",
        mime: "image/png",
        data: Uint8Array.of(1, 2, 3, 4),
      });
      const loaded = await samPhone.bridge.notes.load(teamId, note.id);
      if (loaded === undefined) throw new Error("Expected note");
      const doc = new NoteDoc(loaded.state);
      let delta: Uint8Array | undefined;
      doc.onEdit((u) => {
        delta = u;
      });
      doc.blocks = [{ type: attachmentBlockTypes.file, attrs: { attachment: att.id } }];
      doc.destroy();
      if (delta === undefined) throw new Error("Expected delta");
      await samPhone.bridge.notes.saveUpdate(samId, teamId, note.id, delta);
      expect(await samPhone.sync.flushSpace(samId, teamId)).toMatchObject({ ok: true, pushed: 1 });
      expect(await samPhone.store.outbox.hasPendingChanges(samId, teamId)).toBe(false);

      // Demoting Sam + unblocking upload marks read-only AND lists the referencing Page in refusedEdits.
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.role === "reader");
      blockUploads = false;
      samPhone.sync.notifyAttachmentAdded(samId, teamId);
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.refusal === "read-only");
      const readOnlyRefused = await samPhone.bridge.spaces.refusedEdits(samId, teamId);
      expect(readOnlyRefused.notes.map(({ noteId, reason }) => ({ noteId, reason }))).toEqual([
        { noteId: note.id, reason: "read-only" },
      ]);

      // Removing Sam while the Attachment is still pending keeps the Space as lost instead of deleting it.
      await samPhone.store.spaces.setRefusal(samId, teamId, null);
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "remove", username: "sam" }]);
      await waitFor(async () => (await spaceOn(samPhone, "sam", teamId))?.refusal === "not-a-member");
      const lostRefused = await samPhone.bridge.spaces.refusedEdits(samId, teamId);
      expect(lostRefused.notes.map(({ noteId, reason }) => ({ noteId, reason }))).toEqual([
        { noteId: note.id, reason: "not-a-member" },
      ]);

      // Deleting Alex on a live Device marks owned Space held, drops removed Spaces, and sets deletedUntil.
      const samOwned = await shareSpace(samPhone, "sam", [{ kind: "grant", username: "alex", role: "editor" }]);
      await waitFor(async () => (await spaceOn(laptop, "alex", samOwned))?.role === "editor");
      expect((await post(server, "/users/alex/delete", admin2)).status).toBe(200);
      await waitFor(async () => {
        const alexTeam = await spaceOn(laptop, "alex", teamId);
        const alexSam = await spaceOn(laptop, "alex", samOwned);
        const acct = await laptop.store.accounts.get(alexId);
        return alexTeam?.held === true && alexSam === undefined && acct?.deletedUntil !== null;
      });
    } finally {
      await Promise.all([laptop.stop(), samPhone.stop()]);
    }
  });

  test("flushes before leave/hand-over, resets lost copies for logged-out holders, and keeps reverted edits", async ({
    server,
  }) => {
    const alex = await setupAdmin(server, "alex");
    const sam = await joinUser(server, alex, "sam");
    const kim = await joinUser(server, alex, "kim");
    const laptop = await deviceOf(server, [alex]);
    const shared = await deviceOf(server, [sam, kim]);
    try {
      const alexId = laptop.accountOf("alex");
      const samId = shared.accountOf("sam");
      const kimId = shared.accountOf("kim");

      // M2: Editor edits inside the debounce window and leaves; Owner edits and hands over -> both flush first.
      const leaveSpaceId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "editor" },
      ]);
      const leaveNote = await laptop.bridge.notes.create(alexId, leaveSpaceId, null, "Before Leave");
      await waitFor(async () => (await titleOn(shared, leaveSpaceId, leaveNote.id)) === "Before Leave");
      await retitle(shared, "sam", leaveSpaceId, leaveNote.id, "Saved Before Leave");
      await shared.bridge.spaces.leave(samId, leaveSpaceId);
      await waitFor(async () => (await titleOn(laptop, leaveSpaceId, leaveNote.id)) === "Saved Before Leave");
      expect(await spaceOn(shared, "sam", leaveSpaceId)).toBeUndefined();

      await retitle(laptop, "alex", leaveSpaceId, leaveNote.id, "Saved Before Hand-Over");
      await laptop.bridge.spaces.handOver(alexId, leaveSpaceId, "kim");
      await waitFor(async () => (await titleOn(shared, leaveSpaceId, leaveNote.id)) === "Saved Before Hand-Over");
      await waitFor(async () => (await spaceOn(shared, "kim", leaveSpaceId))?.role === "owner");
      expect(await spaceOn(laptop, "alex", leaveSpaceId)).toBeUndefined();

      // M3 (both online + tree dependency): Sam and Kim edit the same Page and Folder offline, then BOTH come online.
      // Kim's dependent rows wait behind Sam's seq so they never reach the Server before Sam's revert catches them.
      const teamId = await shareSpace(laptop, "alex", [
        { kind: "grant", username: "sam", role: "editor" },
        { kind: "grant", username: "kim", role: "editor" },
      ]);
      const note = await laptop.bridge.notes.create(alexId, teamId, null, "Draft");
      await waitFor(async () => (await spaceOn(shared, "kim", teamId))?.role === "editor");
      await waitFor(async () => (await titleOn(shared, teamId, note.id)) === "Draft");

      shared.setOffline(["sam", "kim"]);
      await retitle(shared, "sam", teamId, note.id, "Draft by Sam");
      await retitle(shared, "kim", teamId, note.id, "Draft by Sam + Kim");
      const samFolder = await shared.bridge.tree.createFolder(samId, teamId, null, "Sam Folder");
      await shared.bridge.tree.renameFolder(kimId, teamId, samFolder.id, "Kim Renamed Folder");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      shared.setOffline(false);

      // Even if Kim flushes before Sam's refusal lands, Kim's dependent edits stay held back and leaving rejects.
      expect(await shared.sync.flushSpace(kimId, teamId)).toEqual({ ok: false, status: 0, waiting: true });
      await expect(shared.bridge.spaces.leave(kimId, teamId)).rejects.toThrow("another account's pending edits");
      await shared.sync.flushSpace(samId, teamId);
      await waitFor(async () => (await spaceOn(shared, "sam", teamId))?.refusal === "read-only");
      await expect(shared.bridge.spaces.leave(kimId, teamId)).rejects.toThrow("another account's pending edits");

      await shared.bridge.spaces.dropRefusedEdits(samId, teamId);
      expect(await titleOn(shared, teamId, note.id)).toBe("Draft");
      const kimRefused = await shared.bridge.spaces.refusedEdits(kimId, teamId);
      expect(kimRefused.hasSpaceChanges).toBe(true);
      expect(kimRefused.notes.map(({ noteId, title, reason }) => ({ noteId, title, reason }))).toEqual([
        { noteId: note.id, title: "Draft by Sam + Kim", reason: "reverted" },
      ]);
      expect(new NoteDoc(kimRefused.notes[0]?.state ?? new Uint8Array()).title).toBe("Draft by Sam + Kim");
      expect(await spaceOn(shared, "kim", teamId)).toMatchObject({ hasRefusedEdits: true });
      expect(await shared.store.outbox.hasPendingChanges(kimId, teamId)).toBe(false);
      await shared.bridge.spaces.dropRefusedEdits(kimId, teamId);
      expect(await shared.bridge.spaces.refusedEdits(kimId, teamId)).toEqual({
        refusal: null,
        notes: [],
        hasSpaceChanges: false,
      });
      expect(await spaceOn(shared, "kim", teamId)).toMatchObject({ hasRefusedEdits: false });

      // M3 (offline drop + continued offline typing): Sam drops refused edits while offline, Kim keeps editing the
      // Page offline, and once back online Kim's first clean pull preserves the latest post-drop edit in `reverted`
      // while syncing Kim's independent offline Page cleanly to the Server.
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "editor" }]);
      await waitFor(async () => (await spaceOn(shared, "sam", teamId))?.role === "editor");
      shared.setOffline(["sam", "kim"]);
      await retitle(shared, "sam", teamId, note.id, "Draft Offline Sam");
      await retitle(shared, "kim", teamId, note.id, "Draft Offline Sam + Kim");
      const openKimNote = await shared.bridge.notes.load(teamId, note.id);
      if (openKimNote === undefined) throw new Error("Expected open note for Kim");
      const openKimDoc = new NoteDoc(openKimNote.state);
      const kimSolo = await shared.bridge.notes.create(kimId, teamId, null, "Kim Solo Page");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "reader" }]);
      shared.setOffline(["kim"]);
      await shared.sync.flushSpace(samId, teamId);
      await waitFor(async () => (await spaceOn(shared, "sam", teamId))?.refusal === "read-only");

      shared.setOffline(true);
      await shared.bridge.spaces.dropRefusedEdits(samId, teamId);
      expect(await titleOn(shared, teamId, kimSolo.id)).toBe("Kim Solo Page");
      // Kim keeps typing in her open editor while still offline after Sam's drop (merged into her outbox row).
      let extraDelta: Uint8Array | undefined;
      openKimDoc.onEdit((u) => {
        extraDelta = u;
      });
      openKimDoc.title = "Draft Offline Sam + Kim (Edited Again)";
      openKimDoc.destroy();
      if (extraDelta === undefined) throw new Error("Expected post-drop delta");
      await shared.bridge.notes.saveUpdate(kimId, teamId, note.id, extraDelta);

      shared.setOffline(false);
      await shared.sync.syncNow(kimId);
      await waitFor(async () => (await titleOn(laptop, teamId, kimSolo.id)) === "Kim Solo Page");
      expect(await titleOn(laptop, teamId, note.id)).toBe("Draft");
      const kimOfflineRefused = await shared.bridge.spaces.refusedEdits(kimId, teamId);
      expect(kimOfflineRefused.notes.map(({ noteId, title, reason }) => ({ noteId, title, reason }))).toEqual([
        { noteId: note.id, title: "Draft Offline Sam + Kim (Edited Again)", reason: "reverted" },
      ]);
      await shared.bridge.spaces.dropRefusedEdits(kimId, teamId, note.id);

      // B1: Sam drops a lost Space while Kim is stopped/logged out -> shared copy resets immediately so Kim never
      // sees or checkpoints Sam's refused edit after logging back in.
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "role", username: "sam", role: "editor" }]);
      await waitFor(async () => (await spaceOn(shared, "sam", teamId))?.role === "editor");
      shared.setOffline(["sam"]);
      await retitle(shared, "sam", teamId, note.id, "Leaked Lost Title");
      await laptop.bridge.spaces.updateMembers(alexId, teamId, [{ kind: "remove", username: "sam" }]);
      shared.setOffline(false);
      await shared.sync.syncNow(samId);
      expect(await spaceOn(shared, "sam", teamId)).toMatchObject({ refusal: "not-a-member" });

      // Log Kim out (stops sync, keeps SQLite rows) before Sam drops the lost Space.
      shared.workspace.stopAccount(origin, "kim");
      await shared.bridge.spaces.dropRefusedEdits(samId, teamId);
      expect((await shared.store.spaces.get(teamId))?.readTo).toBe(0);
      expect(await shared.store.notes.get(teamId, note.id)).toBeUndefined();

      // Kim logs back in and syncs; Server state returns cleanly and checkpointing never leaks Sam's title.
      await shared.bridge.spaces.catalog();
      await waitFor(async () => (await titleOn(shared, teamId, note.id)) === "Draft");
      const reloaded = await shared.bridge.notes.load(teamId, note.id);
      if (reloaded === undefined) throw new Error("Expected reloaded note");
      const doc = new NoteDoc(reloaded.state);
      let bigDelta: Uint8Array | undefined;
      doc.onEdit((u) => {
        bigDelta = u;
      });
      doc.setProperty("blob", { type: "text", value: "y".repeat(22_000) });
      doc.destroy();
      if (bigDelta === undefined) throw new Error("Expected property delta");
      await shared.bridge.notes.saveUpdate(kimId, teamId, note.id, bigDelta);
      expect(await shared.sync.flushSpace(kimId, teamId)).toMatchObject({ ok: true, pushed: 1, checkpointsSent: 1 });
      await laptop.sync.syncNow(alexId);
      expect(await titleOn(laptop, teamId, note.id)).toBe("Draft");
    } finally {
      await Promise.all([laptop.stop(), shared.stop()]);
    }
  });
});
