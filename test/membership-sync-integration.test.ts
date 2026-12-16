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
import { NoteDoc } from "@jukpo/core/note-doc";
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
};

function fetchToServer(server: TestServer): HttpClient {
  return (url, init) => {
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    return server.request(`${parsed.pathname}${parsed.search}`, {
      method: init.method ?? "GET",
      headers,
      body,
      protocol: null,
    });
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
});
