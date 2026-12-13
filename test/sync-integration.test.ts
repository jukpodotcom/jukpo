import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  encodeBase64,
  exportUserKeys,
  newUserKeys,
  parseSessionAnswer,
  type NewUserBody,
  type UserKeys,
} from "@jukpo/core";
import { entryToWire, writeOpenEntry } from "@jukpo/core/membership";
import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect } from "vitest";
import type { HttpClient } from "../app/src/client/ports";
import { createSessionVault } from "../app/src/client/sessions";
import { openStore, type Store } from "../app/src/client/store";
import { createSyncEngine, type SyncAccountContext, type SyncEngine } from "../app/src/client/sync";
import { createWorkspaceClient } from "../app/src/client/workspace-client";
import { createDesktopSqlDriver } from "../app/src/desktop/sql-driver";
import { test, type TestServer } from "../server/src/test-app";

type SyncDevice = {
  store: Store;
  sync: SyncEngine;
  account: SyncAccountContext;
  stop: () => Promise<void>;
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

async function setupServerUser(
  server: TestServer,
  username = "alex",
): Promise<{ userId: string; username: string; token: string; keys: UserKeys }> {
  const keys = await newUserKeys();
  const code = (await server.setupCode()) ?? "";
  const user: NewUserBody = {
    username,
    displayName: "Alex",
    salt: encodeBase64(randomBytes(16)),
    proof: encodeBase64(randomBytes(32)),
    wrappedKeys: encodeBase64(randomBytes(105)),
    recoveryProof: encodeBase64(randomBytes(32)),
    recoveryWrappedKeys: encodeBase64(randomBytes(105)),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
  const res = await server.request("/setup", {
    method: "POST",
    body: { setupCode: code, serverName: "The House", ...user },
  });
  expect(res.status).toBe(200);
  const session = parseSessionAnswer(await res.json());
  if (!session) throw new Error("Expected setup session");
  return { userId: session.userId, username, token: session.token, keys };
}

async function createDevice(
  server: TestServer,
  user: { userId: string; username: string; token: string; keys: UserKeys },
  origin = "https://notes.example",
  onNoteUpdated?: (accountId: string, spaceId: string, noteId: string, update: Uint8Array) => void,
): Promise<SyncDevice> {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  const stored = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: origin,
    serverName: "The House",
    userId: user.userId,
    username: user.username,
    displayName: "Alex",
    role: "admin",
  });
  const account: SyncAccountContext = {
    accountId: stored.id,
    serverOrigin: origin,
    userId: user.userId,
    username: user.username,
    token: user.token,
    keys: user.keys,
  };
  const sync = createSyncEngine({ store, fetch: fetchToServer(server), ...(onNoteUpdated ? { onNoteUpdated } : {}) });
  return {
    store,
    sync,
    account,
    stop: async () => {
      sync.stopAll();
      await store.close();
    },
  };
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(25);
  }
  throw new Error("Timed out waiting for sync condition.");
}

describe("sync engine against real server", () => {
  test("bootstraps Personal Space, converges two Devices, and syncs live via /events (M20, M21, N1, N2, N18)", async ({
    server,
  }) => {
    const user = await setupServerUser(server);
    const laptop = await createDevice(server, user);
    const phoneNoteUpdates: { spaceId: string; noteId: string; update: Uint8Array }[] = [];
    const phone = await createDevice(server, user, undefined, (_accountId, spaceId, noteId, update) =>
      phoneNoteUpdates.push({ spaceId, noteId, update }),
    );

    try {
      await Promise.all([laptop.sync.follow(laptop.account), phone.sync.follow(phone.account)]);

      const laptopSpaces = await laptop.store.spaces.listForAccount(laptop.account.accountId);
      const phoneSpaces = await phone.store.spaces.listForAccount(phone.account.accountId);
      expect(laptopSpaces).toHaveLength(1);
      expect(phoneSpaces).toHaveLength(1);
      const spaceId = laptopSpaces[0]?.id ?? "";
      expect(spaceId).toBe(phoneSpaces[0]?.id);
      expect(laptopSpaces[0]?.name).toBe("Personal");
      expect(phoneSpaces[0]?.name).toBe("Personal");

      // Laptop creates a Folder and a Note, then edits the Note with 250ms debounced push.
      const folder = await laptop.store.folders.create(laptop.account.accountId, spaceId, { name: "Journal" });
      const note = await laptop.store.notes.create(laptop.account.accountId, spaceId, {
        parentId: folder.id,
        title: "Day 1",
      });
      const doc = new NoteDoc(note.state);
      let delta: Uint8Array | undefined;
      doc.onEdit((u) => {
        delta = u;
      });
      doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Hello from laptop" }] }];
      doc.destroy();
      if (!delta) throw new Error("Expected delta");
      await laptop.store.notes.saveLocalUpdate(laptop.account.accountId, spaceId, note.id, delta);
      laptop.sync.notifyLocalEdit(laptop.account.accountId, spaceId);

      // Phone receives the update automatically over GET /events and decrypts both Folder and Note.
      await waitFor(async () => {
        const syncedNote = await phone.store.notes.get(spaceId, note.id);
        return syncedNote?.title === "Day 1" && syncedNote.parentId === folder.id;
      });

      const phoneFolders = await phone.store.folders.list(spaceId);
      expect(phoneFolders.map((f) => f.name)).toEqual(["Journal"]);
      const phoneNote = await phone.store.notes.get(spaceId, note.id);
      const phoneDoc = new NoteDoc(phoneNote?.state ?? new Uint8Array());
      expect(phoneDoc.blocks).toEqual([{ type: "paragraph", content: [{ type: "text", text: "Hello from laptop" }] }]);
      phoneDoc.destroy();

      // Open editors learn about the stored Note updates without re-reading SQLite.
      const delivered = new NoteDoc(emptyNoteState);
      for (const { spaceId: updatedSpace, noteId, update } of phoneNoteUpdates) {
        expect([updatedSpace, noteId]).toEqual([spaceId, note.id]);
        delivered.apply(update);
      }
      expect(delivered.title).toBe("Day 1");
      expect(delivered.blocks).toEqual([{ type: "paragraph", content: [{ type: "text", text: "Hello from laptop" }] }]);
      delivered.destroy();
    } finally {
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("merges offline edits from two Devices and uploads locally-created Spaces (N4, M2)", async ({ server }) => {
    const user = await setupServerUser(server);
    const laptop = await createDevice(server, user);
    const phone = await createDevice(server, user);

    try {
      await laptop.sync.follow(laptop.account);
      await phone.sync.follow(phone.account);
      const spaceId = (await laptop.store.spaces.listForAccount(laptop.account.accountId))[0]?.id ?? "";

      const note = await laptop.store.notes.create(laptop.account.accountId, spaceId, { title: "Shared" });
      await laptop.sync.flushSpace(laptop.account.accountId, spaceId);
      await phone.sync.syncNow(phone.account.accountId);
      expect((await phone.store.notes.get(spaceId, note.id))?.title).toBe("Shared");

      // Both devices go offline (stop syncing), make concurrent edits to the same Note.
      laptop.sync.stop(laptop.account.accountId);
      phone.sync.stop(phone.account.accountId);

      const laptopNote = await laptop.store.notes.get(spaceId, note.id);
      const lDoc = new NoteDoc(laptopNote?.state ?? new Uint8Array());
      let lDelta: Uint8Array | undefined;
      lDoc.onEdit((u) => {
        lDelta = u;
      });
      lDoc.title = "Shared — Laptop";
      lDoc.destroy();
      if (!lDelta) throw new Error("Expected laptop delta");
      await laptop.store.notes.saveLocalUpdate(laptop.account.accountId, spaceId, note.id, lDelta);

      const phoneNote = await phone.store.notes.get(spaceId, note.id);
      const pDoc = new NoteDoc(phoneNote?.state ?? new Uint8Array());
      let pDelta: Uint8Array | undefined;
      pDoc.onEdit((u) => {
        pDelta = u;
      });
      pDoc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Offline body from phone" }] }];
      pDoc.destroy();
      if (!pDelta) throw new Error("Expected phone delta");
      await phone.store.notes.saveLocalUpdate(phone.account.accountId, spaceId, note.id, pDelta);

      // Laptop also creates a brand new Space while offline.
      const secondSpaceId = randomUUID();
      await laptop.store.spaces.create({
        id: secondSpaceId,
        accountId: laptop.account.accountId,
        serverOrigin: laptop.account.serverOrigin,
        name: "Side Project",
      });

      // Reconnect both and sync -> both converge to the exact same merged title + body and both have Side Project.
      await laptop.sync.follow(laptop.account);
      await phone.sync.follow(phone.account);
      await laptop.sync.syncNow(laptop.account.accountId);
      await phone.sync.syncNow(phone.account.accountId);

      const finalLaptop = await laptop.store.notes.get(spaceId, note.id);
      const finalPhone = await phone.store.notes.get(spaceId, note.id);
      expect(finalLaptop?.title).toBe("Shared — Laptop");
      expect(finalPhone?.title).toBe("Shared — Laptop");

      const checkPhoneDoc = new NoteDoc(finalPhone?.state ?? new Uint8Array());
      expect(checkPhoneDoc.blocks).toEqual([
        { type: "paragraph", content: [{ type: "text", text: "Offline body from phone" }] },
      ]);
      checkPhoneDoc.destroy();

      const phoneSpaceNames = (await phone.store.spaces.listForAccount(phone.account.accountId)).map((s) => s.name);
      expect(phoneSpaceNames).toContain("Side Project");
    } finally {
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("opens cached Spaces offline and converges through /events after the Server returns", async ({ server }) => {
    const user = await setupServerUser(server);
    const laptop = await createDevice(server, user);
    const phone = await createDevice(server, user);
    const { accountId, serverOrigin } = laptop.account;
    let savedSession: string | undefined;
    const vault = createSessionVault({
      read: async () => savedSession,
      write: async (value) => {
        savedSession = value;
      },
    });

    let online = false;
    const offlineRequests: string[] = [];
    const updatedSpaces: string[] = [];
    const serverFetch = fetchToServer(server);
    const sync = createSyncEngine({
      store: laptop.store,
      fetch: async (url, init) => {
        if (online) return serverFetch(url, init);
        offlineRequests.push(new URL(url).pathname);
        throw new TypeError("fetch failed");
      },
      onSpaceUpdated: (_accountId, spaceId) => updatedSpaces.push(spaceId),
    });
    const workspace = createWorkspaceClient({ store: laptop.store, vault, sync, emitEvent: () => {} });

    try {
      await vault.keep({
        origin: serverOrigin,
        serverName: "The House",
        username: user.username,
        displayName: "Alex",
        role: "admin",
        token: user.token,
        userId: user.userId,
        keys: encodeBase64(await exportUserKeys(user.keys)),
        salt: "",
        wrappedKeys: "",
      });
      await laptop.sync.follow(laptop.account);
      const [space] = await laptop.store.spaces.listForAccount(accountId);
      if (!space) throw new Error("Expected Personal Space");
      const spaceId = space.id;
      const cachedFolder = await laptop.store.folders.create(accountId, spaceId, { name: "Journal" });
      const cachedNote = await laptop.store.notes.create(accountId, spaceId, {
        parentId: cachedFolder.id,
        title: "Cached note",
      });
      await laptop.sync.flushSpace(accountId, spaceId);
      laptop.sync.stop(accountId);
      await phone.sync.follow(phone.account);
      expect(await laptop.store.outbox.countPending(accountId, spaceId)).toBe(0);

      expect(await workspace.catalog()).toMatchObject([
        {
          accountId,
          account: { serverAddress: serverOrigin, username: user.username },
          spaces: [{ id: spaceId, name: "Personal", folderCount: 1, noteCount: 1 }],
        },
      ]);
      expect(offlineRequests).toEqual(["/events", "/spaces"]);
      expect(await workspace.loadSpace(spaceId)).toMatchObject({
        folders: [{ id: cachedFolder.id, name: "Journal" }],
        notes: [{ id: cachedNote.id, title: "Cached note", parentId: cachedFolder.id }],
      });

      const newFolder = await workspace.createFolder(accountId, spaceId, null, "Drafts");
      const newNote = await workspace.createNote(accountId, spaceId, cachedFolder.id, "Written offline");
      await workspace.renameFolder(accountId, spaceId, newFolder.id, "Field Notes");
      await workspace.moveItem(accountId, spaceId, { kind: "note", id: newNote.id }, newFolder.id);
      await workspace.deleteItem(accountId, spaceId, { kind: "note", id: cachedNote.id });

      expect(await workspace.loadSpace(spaceId)).toMatchObject({
        folders: expect.arrayContaining([{ ...newFolder, name: "Field Notes" }]),
        notes: [{ id: newNote.id, title: "Written offline", parentId: newFolder.id }],
      });
      await waitFor(async () => offlineRequests.includes(`/spaces/${spaceId}/records`));
      expect(await laptop.store.outbox.countPending(accountId, spaceId)).toBeGreaterThan(0);

      const phoneNote = await phone.store.notes.create(phone.account.accountId, spaceId, { title: "From phone" });
      await phone.sync.flushSpace(phone.account.accountId, spaceId);
      const newSpaceId = randomUUID();
      const { entry } = await writeOpenEntry(newSpaceId, { id: user.userId, username: user.username, keys: user.keys });
      const created = await server.request(`/spaces/${newSpaceId}`, {
        method: "PUT",
        token: user.token,
        body: { entry: entryToWire(entry) },
      });
      expect(created.status).toBe(204);
      online = true;

      await waitFor(async () => {
        const pending = await laptop.store.outbox.countPending(accountId, spaceId);
        const pulled = await laptop.store.notes.get(spaceId, phoneNote.id);
        const received = await phone.store.notes.get(spaceId, newNote.id);
        return pending === 0 && pulled?.title === "From phone" && received?.parentId === newFolder.id;
      });
      expect(await phone.store.folders.list(spaceId)).toContainEqual(
        expect.objectContaining({ id: newFolder.id, name: "Field Notes" }),
      );
      expect((await phone.store.notes.list(spaceId)).map((note) => note.id).sort()).toEqual(
        [newNote.id, phoneNote.id].sort(),
      );
      expect(updatedSpaces).toContain(newSpaceId);
      expect((await workspace.catalog())[0]?.spaces.map((space) => space.id)).toContain(newSpaceId);
    } finally {
      workspace.stopAll();
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });

  test("sends checkpoints when prompted by Server and lets a fresh Device sync cleanly (N17)", async ({
    server,
    sql,
  }) => {
    const user = await setupServerUser(server);
    const laptop = await createDevice(server, user);
    const tablet = await createDevice(server, user);

    try {
      await laptop.sync.follow(laptop.account);
      const spaceId = (await laptop.store.spaces.listForAccount(laptop.account.accountId))[0]?.id ?? "";
      const note = await laptop.store.notes.create(laptop.account.accountId, spaceId, { title: "Long Note" });
      await laptop.sync.flushSpace(laptop.account.accountId, spaceId);

      // Push enough changes (> 16 KB wire weight) to trigger wantedCheckpoints from the Server.
      let currentState = (await laptop.store.notes.get(spaceId, note.id))?.state ?? new Uint8Array();
      let checkpointSent = false;
      for (let i = 0; i < 4; i++) {
        const doc = new NoteDoc(currentState);
        let delta: Uint8Array | undefined;
        doc.onEdit((u) => {
          delta = u;
        });
        doc.blocks = [
          ...doc.blocks,
          { type: "paragraph", content: [{ type: "text", text: `Chunk ${i}: ${"x".repeat(4_500)}` }] },
        ];
        currentState = doc.state;
        doc.destroy();
        if (!delta) throw new Error("Expected delta");
        await laptop.store.notes.saveLocalUpdate(laptop.account.accountId, spaceId, note.id, delta);
        const result = await laptop.sync.flushSpace(laptop.account.accountId, spaceId);
        if (result.ok && result.checkpointsSent > 0) {
          checkpointSent = true;
          break;
        }
      }
      expect(checkpointSent).toBe(true);

      // Server pruned older change records for this Note, keeping the checkpoint.
      const kept = await sql<
        { kind: string }[]
      >`select kind from records where space_id = ${spaceId} and document = ${note.id}`;
      expect(kept.map((r) => r.kind)).toEqual(["checkpoint"]);

      // A fresh Device syncs from scratch and gets the exact Note content.
      await tablet.sync.follow(tablet.account);
      const tabletNote = await tablet.store.notes.get(spaceId, note.id);
      expect(tabletNote?.title).toBe("Long Note");
      const laptopDoc = new NoteDoc(currentState);
      const tabletDoc = new NoteDoc(tabletNote?.state ?? new Uint8Array());
      expect(tabletDoc.blocks).toEqual(laptopDoc.blocks);
      expect(tabletDoc.blocks.length).toBeGreaterThanOrEqual(2);
      laptopDoc.destroy();
      tabletDoc.destroy();
    } finally {
      await Promise.all([laptop.stop(), tablet.stop()]);
    }
  });

  test("rejects forged membership without poisoning known_users, and drains edits arriving mid-push (E11, N15)", async ({
    server,
  }) => {
    const user = await setupServerUser(server);
    const laptop = await createDevice(server, user);
    const phone = await createDevice(server, user);

    try {
      await laptop.sync.follow(laptop.account);
      await phone.sync.follow(phone.account);
      const spaceId = (await laptop.store.spaces.listForAccount(laptop.account.accountId))[0]?.id ?? "";

      // Regression: forged membership entry delivered over HTTP must be rejected without persisting or pinning.
      const tamperedStore = await openStore(createDesktopSqlDriver(":memory:"));
      const tamperedAccountRow = await tamperedStore.accounts.upsert({
        id: randomUUID(),
        serverOrigin: laptop.account.serverOrigin,
        serverName: "The House",
        userId: user.userId,
        username: user.username,
        displayName: "Alex",
        role: "admin",
      });
      const baseFetch = fetchToServer(server);
      const tamperingFetch: HttpClient = async (url, init) => {
        const res = await baseFetch(url, init);
        if (url.includes("/records?after=") && res.ok) {
          const json: unknown = await res.json();
          if (typeof json === "object" && json !== null) {
            const entries: unknown = Reflect.get(json, "entries");
            if (Array.isArray(entries) && entries.length > 0 && typeof entries[0] === "object" && entries[0] !== null) {
              const tamperedEntries = [
                { ...entries[0], signature: encodeBase64(randomBytes(64)) },
                ...entries.slice(1),
              ];
              return new Response(JSON.stringify({ ...json, entries: tamperedEntries }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
          }
        }
        return res;
      };
      const tamperedSync = createSyncEngine({ store: tamperedStore, fetch: tamperingFetch });
      try {
        await tamperedSync.follow({ ...laptop.account, accountId: tamperedAccountRow.id });
        expect(await tamperedStore.membership.list(spaceId)).toHaveLength(0);
        expect((await tamperedStore.spaces.get(spaceId))?.readTo).toBe(0);
      } finally {
        tamperedSync.stopAll();
        await tamperedStore.close();
      }

      // Regression: edits enqueued while a push is already in flight must not be stranded in the outbox.
      const note = await laptop.store.notes.create(laptop.account.accountId, spaceId, { title: "Initial" });
      const firstFlush = laptop.sync.flushSpace(laptop.account.accountId, spaceId);

      const doc = new NoteDoc(note.state);
      let midPushDelta: Uint8Array | undefined;
      doc.onEdit((u) => {
        midPushDelta = u;
      });
      doc.title = "Updated Mid-Push";
      doc.destroy();
      if (!midPushDelta) throw new Error("Expected delta");
      await laptop.store.notes.saveLocalUpdate(laptop.account.accountId, spaceId, note.id, midPushDelta);
      laptop.sync.notifyLocalEdit(laptop.account.accountId, spaceId);
      await firstFlush;

      await waitFor(async () => (await laptop.store.outbox.countPending(laptop.account.accountId, spaceId)) === 0);
      await phone.sync.syncNow(phone.account.accountId);
      expect((await phone.store.notes.get(spaceId, note.id))?.title).toBe("Updated Mid-Push");
    } finally {
      await Promise.all([laptop.stop(), phone.stop()]);
    }
  });
});
