import { newUserKeys } from "@jukpo/core";
import { NoteDoc } from "@jukpo/core/note-doc";
import { describe, expect, it, vi } from "vitest";
import type { Account, WorkspaceEvent } from "../bridge";
import type { HttpClient } from "../client/ports";
import type { Session, SessionVault } from "../client/sessions";
import { openStore } from "../client/store";
import { createSyncEngine, type SyncAccountContext, type SyncEngine } from "../client/sync";
import { createWorkspaceClient } from "../client/workspace-client";
import { createDesktopSqlDriver } from "./sql-driver";

async function makeHarness() {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  const keys = await newUserKeys();
  const origin = "http://127.0.0.1:4100";
  const account: Account = {
    serverAddress: origin,
    serverName: "Studio",
    username: "ada",
    displayName: "Ada Lovelace",
    role: "admin",
  };
  let accounts: Account[] = [account];
  const session: Session = { token: "tok-1", userId: "user-1", keys };

  const vault: SessionVault = {
    list: async () => [...accounts],
    tokenOf: async () => session.token,
    session: async (o, u) => (accounts.some((a) => a.serverAddress === o && a.username === u) ? session : undefined),
    isPassword: async () => true,
    keep: async () => undefined,
    rewrap: async () => undefined,
    take: async (o, u) => {
      accounts = accounts.filter((a) => !(a.serverAddress === o && a.username === u));
      return session.token;
    },
  };

  const followed: SyncAccountContext[] = [];
  const stopped: string[] = [];
  const notified: { accountId: string; spaceId: string }[] = [];
  const sync: SyncEngine = {
    follow: vi.fn(async (ctx: SyncAccountContext) => {
      followed.push(ctx);
    }),
    syncNow: vi.fn(async () => {}),
    notifyLocalEdit: vi.fn((accountId: string, spaceId: string) => {
      notified.push({ accountId, spaceId });
    }),
    flushSpace: vi.fn(async () => ({ ok: true as const, pushed: 0, checkpointsSent: 0 })),
    stop: vi.fn((accountId: string) => {
      stopped.push(accountId);
    }),
    stopAll: vi.fn(() => {}),
  };

  const events: WorkspaceEvent[] = [];
  const workspace = createWorkspaceClient({
    store,
    vault,
    sync,
    emitEvent: (event) => events.push(event),
  });

  return {
    store,
    vault,
    sync,
    workspace,
    events,
    followed,
    stopped,
    notified,
  };
}

describe("createWorkspaceClient", () => {
  it("assembles catalog with SQLite folder/note counts, validates input, and emits events", async () => {
    const { store, workspace, events, notified } = await makeHarness();
    try {
      const initial = await workspace.catalog();
      expect(initial).toHaveLength(1);
      const accountId = initial[0]?.accountId ?? "";
      expect(accountId).not.toBe("");

      await expect(workspace.createSpace(accountId, "   ")).rejects.toThrow("Space name cannot be blank.");

      const space = await workspace.createSpace(accountId, "Research", { color: "delft", icon: "flask" });
      expect(space.name).toBe("Research");
      expect(space.color).toBe("delft");
      expect(space.icon).toBe("flask");

      const folder = await workspace.createFolder(accountId, space.id, null, "Fieldwork");
      await expect(workspace.renameFolder(accountId, space.id, folder.id, "   ")).rejects.toThrow(
        "Folder name cannot be blank.",
      );
      await workspace.renameFolder(accountId, space.id, folder.id, "Field Notes");

      const note = await workspace.createNote(accountId, space.id, folder.id, "Kickoff");
      await workspace.setItemIcon(accountId, space.id, { kind: "note", id: note.id }, "rocket");
      await workspace.moveItem(accountId, space.id, { kind: "note", id: note.id }, null);

      await expect(workspace.updateSpaceLook(accountId, space.id, { name: "   " })).rejects.toThrow(
        "Space name cannot be blank.",
      );
      await workspace.updateSpaceLook(accountId, space.id, { name: "Lab", color: "fern", icon: "letter:LB" });

      const loaded = await workspace.loadSpace(space.id);
      expect(loaded.folders.map((f) => f.name)).toEqual(["Field Notes"]);
      expect(loaded.notes.map((n) => ({ title: n.title, icon: n.icon, parentId: n.parentId }))).toEqual([
        { title: "Kickoff", icon: "rocket", parentId: null },
      ]);

      const updatedCatalog = await workspace.catalog();
      expect(updatedCatalog[0]?.spaces[0]?.name).toBe("Lab");
      expect(updatedCatalog[0]?.spaces[0]?.color).toBe("fern");
      expect(updatedCatalog[0]?.spaces[0]?.icon).toBe("letter:LB");
      expect(updatedCatalog[0]?.spaces[0]?.folderCount).toBe(1);
      expect(updatedCatalog[0]?.spaces[0]?.noteCount).toBe(1);

      await workspace.deleteItem(accountId, space.id, { kind: "note", id: note.id });
      await workspace.deleteItem(accountId, space.id, { kind: "folder", id: folder.id });
      const afterDelete = await workspace.loadSpace(space.id);
      expect(afterDelete.folders).toEqual([]);
      expect(afterDelete.notes).toEqual([]);

      expect(notified.length).toBeGreaterThanOrEqual(7);
      expect(events.some((e) => e.kind === "catalog-changed")).toBe(true);
      expect(events.some((e) => e.kind === "space-changed" && e.spaceId === space.id)).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("enforces Space roles: readers cannot mutate items and editors cannot change Space look", async () => {
    const { store, workspace } = await makeHarness();
    try {
      const [entry] = await workspace.catalog();
      const accountId = entry?.accountId ?? "";

      const readerSpace = await store.spaces.create({
        id: "reader-space",
        accountId,
        serverOrigin: "http://127.0.0.1:4100",
        role: "reader",
        name: "Read Only",
      });
      await expect(workspace.createNote(accountId, readerSpace.id, null)).rejects.toThrow("permission");
      await expect(workspace.createFolder(accountId, readerSpace.id, null, "X")).rejects.toThrow("permission");
      await expect(workspace.updateSpaceLook(accountId, readerSpace.id, { name: "Hacked" })).rejects.toThrow(
        "permission",
      );

      const editorSpace = await store.spaces.create({
        id: "editor-space",
        accountId,
        serverOrigin: "http://127.0.0.1:4100",
        role: "editor",
        name: "Shared Team",
      });
      const note = await workspace.createNote(accountId, editorSpace.id, null, "Allowed");
      expect(note.title).toBe("Allowed");
      await expect(workspace.updateSpaceLook(accountId, editorSpace.id, { color: "rose" })).rejects.toThrow(
        "permission",
      );
    } finally {
      await store.close();
    }
  });

  it("loads Note snapshots and saves editor deltas, reporting title changes and restores", async () => {
    const { store, workspace, events, notified } = await makeHarness();
    try {
      const [entry] = await workspace.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.createSpace(accountId, "Desk");
      const note = await workspace.createNote(accountId, space.id, null, "Plan");

      const snapshot = await workspace.loadNote(space.id, note.id);
      expect(snapshot).toMatchObject({ id: note.id, spaceId: space.id, title: "Plan" });
      const doc = new NoteDoc(snapshot.state);
      const deltas: Uint8Array[] = [];
      doc.onEdit((delta) => deltas.push(delta));

      // A body-only edit is saved and queued without reloading the Space.
      doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }];
      events.length = 0;
      notified.length = 0;
      await workspace.editNote(accountId, space.id, note.id, deltas.at(-1) ?? new Uint8Array());
      expect(events).toEqual([]);
      expect(notified).toEqual([{ accountId, spaceId: space.id }]);

      // A title edit asks the Space to reload so lists show the new title.
      doc.title = "Plan B";
      await workspace.editNote(accountId, space.id, note.id, deltas.at(-1) ?? new Uint8Array());
      expect(events).toEqual([{ kind: "space-changed", spaceId: space.id }]);
      const reloaded = await workspace.loadNote(space.id, note.id);
      expect(reloaded.title).toBe("Plan B");
      const reopened = new NoteDoc(reloaded.state);
      expect(reopened.blocks).toEqual(doc.blocks);
      reopened.destroy();

      // Editing a trashed Note restores it.
      await workspace.deleteItem(accountId, space.id, { kind: "note", id: note.id });
      expect((await workspace.loadSpace(space.id)).notes).toEqual([]);
      events.length = 0;
      doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Back" }] }];
      await workspace.editNote(accountId, space.id, note.id, deltas.at(-1) ?? new Uint8Array());
      expect(events).toEqual([{ kind: "space-changed", spaceId: space.id }, { kind: "catalog-changed" }]);
      expect((await workspace.loadSpace(space.id)).notes.map((n) => n.id)).toEqual([note.id]);
      doc.destroy();

      await expect(workspace.loadNote(space.id, "missing-note")).rejects.toThrow("no longer exists");
      await store.notes.markErased(space.id, note.id);
      await expect(workspace.loadNote(space.id, note.id)).rejects.toThrow("no longer exists");
    } finally {
      await store.close();
    }
  });

  it("refuses Note edits from readers and Note access after logging out", async () => {
    const { store, vault, workspace } = await makeHarness();
    try {
      const [entry] = await workspace.catalog();
      const accountId = entry?.accountId ?? "";
      const readerSpace = await store.spaces.create({
        id: "reader-space",
        accountId,
        serverOrigin: "http://127.0.0.1:4100",
        role: "reader",
        name: "Read Only",
      });
      const shared = await store.notes.create(accountId, readerSpace.id, { title: "Shared" });
      expect((await workspace.loadNote(readerSpace.id, shared.id)).title).toBe("Shared");
      const doc = new NoteDoc(shared.state);
      let delta: Uint8Array = new Uint8Array();
      doc.onEdit((update) => (delta = update));
      doc.title = "Hacked";
      doc.destroy();
      await expect(workspace.editNote(accountId, readerSpace.id, shared.id, delta)).rejects.toThrow("permission");
      expect((await store.notes.get(readerSpace.id, shared.id))?.title).toBe("Shared");

      const space = await workspace.createSpace(accountId, "Private");
      const note = await workspace.createNote(accountId, space.id, null, "Mine");
      await vault.take("http://127.0.0.1:4100", "ada");
      workspace.stopAccount("http://127.0.0.1:4100", "ada");
      await expect(workspace.loadNote(space.id, note.id)).rejects.toThrow("access");
      await expect(workspace.editNote(accountId, space.id, note.id, delta)).rejects.toThrow("not signed in");
    } finally {
      await store.close();
    }
  });

  it("keeps the catalog available and stops sync while the initial snapshot is pending", async () => {
    const { store, vault } = await makeHarness();
    const snapshot = Promise.withResolvers<Response>();
    const fetch = vi.fn<HttpClient>((url) =>
      url.endsWith("/events") ? Promise.resolve(new Response(new ReadableStream())) : snapshot.promise,
    );
    const updateSyncState = vi.spyOn(store.accounts, "updateSyncState");
    const sync = createSyncEngine({ store, fetch });
    const workspace = createWorkspaceClient({ store, vault, sync, emitEvent: () => {} });
    try {
      const origin = "http://127.0.0.1:4100";
      const [entry] = await workspace.catalog();
      if (!entry) throw new Error("Expected the signed-in Account");
      const space = await workspace.createSpace(entry.accountId, "Private");
      const queuedSync = sync.syncNow(entry.accountId);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${origin}/events`, `${origin}/spaces`]);

      await vault.take(origin, "ada");
      workspace.stopAccount(origin, "ada");
      snapshot.resolve(
        Response.json({ serverName: "Studio", history: crypto.randomUUID(), deletedUntil: null, spaces: [] }),
      );
      await queuedSync;

      expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(updateSyncState).not.toHaveBeenCalled();
      expect(await workspace.catalog()).toEqual([]);
      await expect(workspace.loadSpace(space.id)).rejects.toThrow("access");
      await expect(workspace.createNote(entry.accountId, space.id, null)).rejects.toThrow("not signed in");
    } finally {
      workspace.stopAll();
      snapshot.resolve(new Response(null, { status: 503 }));
      await store.close();
    }
  });

  it("blocks reads and writes to Spaces belonging to a logged-out Account", async () => {
    const { store, vault, workspace } = await makeHarness();
    try {
      const [entry] = await workspace.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.createSpace(accountId, "Private");

      await vault.take("http://127.0.0.1:4100", "ada");
      workspace.stopAccount("http://127.0.0.1:4100", "ada");

      expect(await workspace.catalog()).toEqual([]);
      await expect(workspace.loadSpace(space.id)).rejects.toThrow("access");
      await expect(workspace.createSpace(accountId, "Nope")).rejects.toThrow("not signed in");
      await expect(workspace.createNote(accountId, space.id, null, "Nope")).rejects.toThrow("not signed in");
    } finally {
      await store.close();
    }
  });

  it("does not let a stale vault lookup replace or stop a re-logged-in Account", async () => {
    const { store, vault, workspace, followed, stopped } = await makeHarness();
    try {
      const origin = "http://127.0.0.1:4100";
      const staleSession = await vault.session(origin, "ada");
      const lookup = Promise.withResolvers<Session | undefined>();
      const session = vi.spyOn(vault, "session").mockReturnValueOnce(lookup.promise);

      const firstCatalog = workspace.catalog();
      await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(1));

      workspace.stopAccount(origin, "ada");
      session.mockResolvedValueOnce(staleSession && { ...staleSession, token: "new-token" });
      const nextCatalog = await workspace.catalog();
      expect(nextCatalog).toHaveLength(1);
      lookup.resolve(staleSession);
      await firstCatalog;

      expect(followed.map((ctx) => ctx.token)).toEqual(["new-token"]);
      expect(stopped).toEqual([]);
      expect(await workspace.catalog()).toEqual(nextCatalog);
    } finally {
      await store.close();
    }
  });

  it("discards a stale vault lookup that finishes before a newer lookup", async () => {
    const { store, vault, workspace, followed, stopped } = await makeHarness();
    try {
      const origin = "http://127.0.0.1:4100";
      const savedSession = await vault.session(origin, "ada");
      const staleLookup = Promise.withResolvers<Session | undefined>();
      const newLookup = Promise.withResolvers<Session | undefined>();
      const session = vi
        .spyOn(vault, "session")
        .mockReturnValueOnce(staleLookup.promise)
        .mockReturnValueOnce(newLookup.promise);

      const firstCatalog = workspace.catalog();
      await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(1));

      workspace.stopAccount(origin, "ada");
      const secondCatalog = workspace.catalog();
      await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(2));

      staleLookup.resolve(savedSession);
      expect(await firstCatalog).toEqual([]);
      expect(followed).toEqual([]);

      newLookup.resolve(savedSession);
      expect(await secondCatalog).toHaveLength(1);
      expect(followed).toHaveLength(1);
      expect(stopped).toEqual([]);
    } finally {
      await store.close();
    }
  });
});
