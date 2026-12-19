import { encodeBase64, newUserKeys, PROTOCOL_HEADER, PROTOCOL_VERSION } from "@jukpo/core";
import type { CommentAnchor } from "@jukpo/core/comments";
import { mergeDocumentUpdates, NoteDoc, noteLinkTypes, type BlockJson } from "@jukpo/core/note-doc";
import { describe, expect, it, vi } from "vitest";
import type { Account, SearchResult, WorkspaceEvent } from "../bridge";
import { createAppClient } from "../client/app-client";
import { createMemoryAttachmentStore } from "../client/memory-attachment-store";
import type { HttpClient, SecretStore, SqlDriver } from "../client/ports";
import { createSessionVault, type Session, type SessionVault } from "../client/sessions";
import { openStore } from "../client/store";
import { createSyncEngine, type SyncAccountContext, type SyncEngine } from "../client/sync";
import { createWorkspaceClient } from "../client/workspace-client";
import { createDesktopSqlDriver } from "./sql-driver";

async function makeHarness(now?: () => number) {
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
    syncServerMetadata: async () => false,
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
    connectionState: vi.fn(() => "connected" as const),
    syncNow: vi.fn(async () => {}),
    notifyLocalEdit: vi.fn((accountId: string, spaceId: string) => {
      notified.push({ accountId, spaceId });
    }),
    flushSpace: vi.fn(async () => ({ ok: true as const, pushed: 0, checkpointsSent: 0 })),
    notifyAttachmentAdded: vi.fn(),
    downloadAttachment: vi.fn(async () => ({ ok: false as const, status: 0 })),
    eraseFromTrash: vi.fn(async () => ({ ok: true as const, erasedNotes: [], removedFiles: [] })),
    stop: vi.fn((accountId: string) => {
      stopped.push(accountId);
    }),
    stopAll: vi.fn(() => {}),
    listPeople: vi.fn(async () => []),
    updateMembers: vi.fn(async () => ({ missing: [] })),
    handOverSpace: vi.fn(async () => {}),
    leaveSpace: vi.fn(async () => {}),
    deleteSpace: vi.fn(async () => {}),
    dropRefusedEdits: vi.fn(async () => {}),
  };

  const events: WorkspaceEvent[] = [];
  const files = createMemoryAttachmentStore();
  const removedSpaces: string[] = [];
  const workspace = createWorkspaceClient({
    store,
    attachments: files,
    vault,
    sync,
    emitEvent: (event) => events.push(event),
    onSpaceRemoved: (spaceId) => {
      removedSpaces.push(spaceId);
    },
    ...(now === undefined ? {} : { now }),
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
    files,
    removedSpaces,
  };
}

describe("createWorkspaceClient", () => {
  it("assembles catalog with SQLite folder/note counts, validates input, and emits events", async () => {
    const { store, workspace, events, notified } = await makeHarness();
    try {
      const initial = await workspace.bridge.spaces.catalog();
      expect(initial).toHaveLength(1);
      const accountId = initial[0]?.accountId ?? "";
      expect(accountId).not.toBe("");

      await expect(workspace.bridge.spaces.create(accountId, "   ")).rejects.toThrow("Space name cannot be blank.");

      const space = await workspace.bridge.spaces.create(accountId, "Research", { color: "delft", icon: "flask" });
      expect(space.name).toBe("Research");
      expect(space.color).toBe("delft");
      expect(space.icon).toBe("flask");

      const folder = await workspace.bridge.tree.createFolder(accountId, space.id, null, "Fieldwork");
      await expect(workspace.bridge.tree.renameFolder(accountId, space.id, folder.id, "   ")).rejects.toThrow(
        "Folder name cannot be blank.",
      );
      await workspace.bridge.tree.renameFolder(accountId, space.id, folder.id, "Field Notes");

      const note = await workspace.bridge.notes.create(accountId, space.id, folder.id, "Kickoff");
      await workspace.bridge.tree.setIcon(accountId, space.id, { kind: "note", id: note.id }, "rocket");
      await workspace.bridge.tree.move(accountId, space.id, { kind: "note", id: note.id }, null);

      await expect(workspace.bridge.spaces.updateLook(accountId, space.id, { name: "   " })).rejects.toThrow(
        "Space name cannot be blank.",
      );
      await workspace.bridge.spaces.updateLook(accountId, space.id, { name: "Lab", color: "fern", icon: "letter:LB" });

      const loaded = await workspace.bridge.spaces.load(space.id);
      expect(loaded.folders.map((f) => f.name)).toEqual(["Field Notes"]);
      expect(loaded.notes.map((n) => ({ title: n.title, icon: n.icon, parentId: n.parentId }))).toEqual([
        { title: "Kickoff", icon: "rocket", parentId: null },
      ]);

      const updatedCatalog = await workspace.bridge.spaces.catalog();
      expect(updatedCatalog[0]?.spaces[0]?.name).toBe("Lab");
      expect(updatedCatalog[0]?.spaces[0]?.color).toBe("fern");
      expect(updatedCatalog[0]?.spaces[0]?.icon).toBe("letter:LB");
      expect(updatedCatalog[0]?.spaces[0]?.folderCount).toBe(1);
      expect(updatedCatalog[0]?.spaces[0]?.noteCount).toBe(1);

      await workspace.bridge.trash.add(accountId, space.id, { kind: "note", id: note.id });
      await workspace.bridge.trash.add(accountId, space.id, { kind: "folder", id: folder.id });
      const afterDelete = await workspace.bridge.spaces.load(space.id);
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
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";

      const readerSpace = await store.spaces.create({
        id: "reader-space",
        accountId,
        serverOrigin: "http://127.0.0.1:4100",
        role: "reader",
        name: "Read Only",
      });
      await expect(workspace.bridge.notes.create(accountId, readerSpace.id, null)).rejects.toThrow("permission");
      await expect(workspace.bridge.tree.createFolder(accountId, readerSpace.id, null, "X")).rejects.toThrow(
        "permission",
      );
      await expect(workspace.bridge.spaces.updateLook(accountId, readerSpace.id, { name: "Hacked" })).rejects.toThrow(
        "permission",
      );

      const editorSpace = await store.spaces.create({
        id: "editor-space",
        accountId,
        serverOrigin: "http://127.0.0.1:4100",
        role: "editor",
        name: "Shared Team",
      });
      const note = await workspace.bridge.notes.create(accountId, editorSpace.id, null, "Allowed");
      expect(note.title).toBe("Allowed");
      await expect(workspace.bridge.spaces.updateLook(accountId, editorSpace.id, { color: "rose" })).rejects.toThrow(
        "permission",
      );
    } finally {
      await store.close();
    }
  });

  it("loads Note snapshots and hides missing or erased Notes", async () => {
    const { store, workspace } = await makeHarness();
    try {
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Research");
      const note = await workspace.bridge.notes.create(accountId, space.id, null, "Kickoff");

      const snapshot = await workspace.bridge.notes.load(space.id, note.id);
      expect(snapshot).toMatchObject({ spaceId: space.id, id: note.id, title: "Kickoff" });
      const doc = new NoteDoc(snapshot?.state ?? new Uint8Array());
      expect(doc.title).toBe("Kickoff");
      doc.destroy();

      expect(await workspace.bridge.notes.load(space.id, "missing")).toBeUndefined();
      await store.notes.markErased(space.id, note.id);
      expect(await workspace.bridge.notes.load(space.id, note.id)).toBeUndefined();
      await expect(workspace.bridge.notes.load("other-space", note.id)).rejects.toThrow("access");
    } finally {
      await store.close();
    }
  });

  it("saves Note updates, reloading the Space only for a new title or an edit that restores the Note", async () => {
    const { store, workspace, events, notified } = await makeHarness();
    try {
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Research");
      const note = await workspace.bridge.notes.create(accountId, space.id, null);
      const snapshot = await workspace.bridge.notes.load(space.id, note.id);
      const doc = new NoteDoc(snapshot?.state ?? new Uint8Array());
      const deltas: Uint8Array[] = [];
      doc.onEdit((delta) => deltas.push(delta));

      events.length = 0;
      notified.length = 0;
      doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Body only" }] }];
      await workspace.bridge.notes.saveUpdate(accountId, space.id, note.id, deltas.splice(0)[0] ?? new Uint8Array());
      expect(events).toEqual([]);
      expect(notified).toEqual([{ accountId, spaceId: space.id }]);

      doc.title = "Field log";
      await workspace.bridge.notes.saveUpdate(accountId, space.id, note.id, deltas.splice(0)[0] ?? new Uint8Array());
      expect(events).toEqual([{ kind: "space-changed", spaceId: space.id }]);

      await workspace.bridge.trash.add(accountId, space.id, { kind: "note", id: note.id });
      events.length = 0;
      doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Body only" }] }];
      await workspace.bridge.notes.saveUpdate(accountId, space.id, note.id, deltas.splice(0)[0] ?? new Uint8Array());
      expect(events).toEqual([{ kind: "space-changed", spaceId: space.id }, { kind: "catalog-changed" }]);
      expect((await workspace.bridge.spaces.load(space.id)).notes.map((item) => item.id)).toEqual([note.id]);

      const saved = new NoteDoc((await workspace.bridge.notes.load(space.id, note.id))?.state ?? new Uint8Array());
      expect(saved.title).toBe("Field log");
      expect(saved.blocks).toEqual([{ type: "paragraph", content: [{ type: "text", text: "Body only" }] }]);
      saved.destroy();
      doc.destroy();

      await expect(workspace.bridge.notes.saveUpdate(accountId, space.id, note.id, new Uint8Array())).rejects.toThrow(
        "empty",
      );
      await expect(
        workspace.bridge.notes.saveUpdate(accountId, space.id, "missing", new Uint8Array([0, 0])),
      ).rejects.toThrow("no longer exists");

      const readerSpace = await store.spaces.create({
        id: "reader-space",
        accountId,
        serverOrigin: "http://127.0.0.1:4100",
        role: "reader",
        name: "Read Only",
      });
      const readerNote = await store.notes.create(accountId, readerSpace.id, { title: "Shared" });
      await expect(
        workspace.bridge.notes.saveUpdate(accountId, readerSpace.id, readerNote.id, new Uint8Array([0, 0])),
      ).rejects.toThrow("permission");
    } finally {
      await store.close();
    }
  });

  it("reloads the Space when an edit changes a Note's links and lists the Notes linking back", async () => {
    const { store, workspace, events } = await makeHarness();
    try {
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Research");
      const target = await workspace.bridge.notes.create(accountId, space.id, null, "Target");
      const source = await workspace.bridge.notes.create(accountId, space.id, null, "Source");
      const doc = new NoteDoc((await workspace.bridge.notes.load(space.id, source.id))?.state ?? new Uint8Array());
      const deltas: Uint8Array[] = [];
      doc.onEdit((delta) => deltas.push(delta));
      const link = { type: noteLinkTypes.block, attrs: { note: target.id } };

      events.length = 0;
      doc.blocks = [link];
      await workspace.bridge.notes.saveUpdate(accountId, space.id, source.id, deltas.splice(0)[0] ?? new Uint8Array());
      expect(events).toEqual([{ kind: "space-changed", spaceId: space.id }]);
      expect((await workspace.bridge.index.linkedFrom(space.id, target.id)).map((note) => note.title)).toEqual([
        "Source",
      ]);

      events.length = 0;
      doc.blocks = [link, { type: "paragraph", content: [{ type: "text", text: "Same links" }] }];
      await workspace.bridge.notes.saveUpdate(accountId, space.id, source.id, deltas.splice(0)[0] ?? new Uint8Array());
      expect(events).toEqual([]);
      doc.destroy();

      await expect(workspace.bridge.index.linkedFrom("other-space", target.id)).rejects.toThrow("access");

      // Tasks list reflects saved to-do items and enforces Space access.
      const taskDoc = new NoteDoc((await workspace.bridge.notes.load(space.id, target.id))?.state ?? new Uint8Array());
      let taskDelta: Uint8Array | undefined;
      taskDoc.onEdit((delta) => {
        taskDelta = delta;
      });
      taskDoc.blocks = [
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Check gear" }] }],
            },
          ],
        },
      ];
      taskDoc.destroy();
      await workspace.bridge.notes.saveUpdate(accountId, space.id, target.id, taskDelta ?? new Uint8Array());
      expect(await workspace.bridge.index.tasks(space.id)).toEqual([
        { noteId: target.id, index: 0, text: "Check gear", checked: false },
      ]);
      await expect(workspace.bridge.index.tasks("other-space")).rejects.toThrow("access");

      // Folder-scoped search returns only Pages inside that folder subtree and enforces Space access.
      const folder = await workspace.bridge.tree.createFolder(accountId, space.id, null, "Fieldwork");
      const inFolder = await workspace.bridge.notes.create(accountId, space.id, folder.id, "Fieldwork target");
      const folderHits = await workspace.bridge.index.search(space.id, "target", undefined, folder.id);
      expect(folderHits.map((hit) => hit.noteId)).toEqual([inFolder.id]);
      await expect(workspace.bridge.index.search("other-space", "target", undefined, folder.id)).rejects.toThrow(
        "access",
      );
    } finally {
      await store.close();
    }
  });

  it("searches only Spaces a signed-in Account holds, with a bounded number of results", async () => {
    const { store, vault, workspace } = await makeHarness();
    try {
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Research");
      for (let index = 0; index < 60; index++) {
        await workspace.bridge.notes.create(accountId, space.id, null, `Survey ${index}`);
      }
      const plainTitle = (result: SearchResult | undefined) => result?.title.map((part) => part.text).join("");

      const [found] = await workspace.bridge.index.search(space.id, "survey 7");
      expect(plainTitle(found)).toBe("Survey 7");
      expect(found?.title).toEqual([
        { text: "Survey", match: true },
        { text: " ", match: false },
        { text: "7", match: true },
      ]);
      expect(await workspace.bridge.index.search(space.id, "survey")).toHaveLength(20);
      expect(await workspace.bridge.index.search(space.id, "survey", 500)).toHaveLength(50);
      expect(await workspace.bridge.index.search(space.id, "", 0)).toHaveLength(1);
      expect(await workspace.bridge.index.search(space.id, "survey", Number.NaN)).toHaveLength(20);
      expect(await workspace.bridge.index.search(space.id, "survey", Number.POSITIVE_INFINITY)).toHaveLength(20);

      await expect(workspace.bridge.index.search("other-space", "survey")).rejects.toThrow("access");
      expect((await workspace.bridge.index.recentPages(5)).length).toBe(5);
      expect((await workspace.bridge.index.recentPages(0)).length).toBe(1);
      expect((await workspace.bridge.index.recentPages(Number.NaN)).length).toBe(30);
      expect((await workspace.bridge.index.recentPages(500)).length).toBe(60);
      expect((await workspace.bridge.index.recentPages(5, "you")).length).toBe(5);
      expect(await workspace.bridge.index.recentPages(5, "other")).toEqual([]);
      await vault.take("http://127.0.0.1:4100", "ada");
      workspace.stopAccount("http://127.0.0.1:4100", "ada");
      await expect(workspace.bridge.index.search(space.id, "survey")).rejects.toThrow("access");
      expect(await workspace.bridge.index.recentPages(5)).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("reports an edit-beats-delete restore even when the delete lands just before the save", async () => {
    const { store, workspace, events } = await makeHarness();
    try {
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Research");
      const note = await workspace.bridge.notes.create(accountId, space.id, null, "Racing");
      const doc = new NoteDoc((await workspace.bridge.notes.load(space.id, note.id))?.state ?? new Uint8Array());
      const deltas: Uint8Array[] = [];
      doc.onEdit((delta) => deltas.push(delta));
      doc.blocks = [{ type: "paragraph", content: [{ type: "text", text: "Still here" }] }];
      doc.destroy();

      // Another window's delete commits after the save starts but before its transaction runs.
      const saveLocalUpdate = store.notes.saveLocalUpdate.bind(store.notes);
      vi.spyOn(store.notes, "saveLocalUpdate").mockImplementationOnce(async (...args) => {
        await store.notes.delete(accountId, space.id, note.id);
        return saveLocalUpdate(...args);
      });
      events.length = 0;
      await workspace.bridge.notes.saveUpdate(accountId, space.id, note.id, deltas[0] ?? new Uint8Array());

      expect(events).toEqual([{ kind: "space-changed", spaceId: space.id }, { kind: "catalog-changed" }]);
      expect((await workspace.bridge.spaces.load(space.id)).notes.map((item) => item.id)).toEqual([note.id]);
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
    const attachments = createMemoryAttachmentStore();
    const sync = createSyncEngine({ store, attachments, fetch });
    const workspace = createWorkspaceClient({ store, attachments, vault, sync, emitEvent: () => {} });
    try {
      const origin = "http://127.0.0.1:4100";
      const [entry] = await workspace.bridge.spaces.catalog();
      if (!entry) throw new Error("Expected the signed-in Account");
      const space = await workspace.bridge.spaces.create(entry.accountId, "Private");
      const queuedSync = sync.syncNow(entry.accountId);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${origin}/events`, `${origin}/spaces`]);

      await vault.take(origin, "ada");
      workspace.stopAccount(origin, "ada");
      snapshot.resolve(
        Response.json({ serverName: "Studio", history: crypto.randomUUID(), deletedUntil: null, spaces: [], lost: [] }),
      );
      await queuedSync;

      expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(updateSyncState).not.toHaveBeenCalled();
      expect(await workspace.bridge.spaces.catalog()).toEqual([]);
      await expect(workspace.bridge.spaces.load(space.id)).rejects.toThrow("access");
      await expect(workspace.bridge.notes.create(entry.accountId, space.id, null)).rejects.toThrow("not signed in");
    } finally {
      await workspace.close();
      snapshot.resolve(new Response(null, { status: 503 }));
      await store.close();
    }
  });

  it("blocks reads and writes to Spaces belonging to a logged-out Account", async () => {
    const { store, vault, workspace } = await makeHarness();
    try {
      const [entry] = await workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Private");

      await vault.take("http://127.0.0.1:4100", "ada");
      workspace.stopAccount("http://127.0.0.1:4100", "ada");

      expect(await workspace.bridge.spaces.catalog()).toEqual([]);
      await expect(workspace.bridge.spaces.load(space.id)).rejects.toThrow("access");
      await expect(workspace.bridge.spaces.create(accountId, "Nope")).rejects.toThrow("not signed in");
      await expect(workspace.bridge.notes.create(accountId, space.id, null, "Nope")).rejects.toThrow("not signed in");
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

      const firstCatalog = workspace.bridge.spaces.catalog();
      await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(1));

      workspace.stopAccount(origin, "ada");
      session.mockResolvedValueOnce(staleSession && { ...staleSession, token: "new-token" });
      const nextCatalog = await workspace.bridge.spaces.catalog();
      expect(nextCatalog).toHaveLength(1);
      lookup.resolve(staleSession);
      await firstCatalog;

      expect(followed.map((ctx) => ctx.token)).toEqual(["new-token"]);
      expect(stopped).toEqual([]);
      expect(await workspace.bridge.spaces.catalog()).toEqual(nextCatalog);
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

      const firstCatalog = workspace.bridge.spaces.catalog();
      await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(1));

      workspace.stopAccount(origin, "ada");
      const secondCatalog = workspace.bridge.spaces.catalog();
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

describe("local Attachment files", () => {
  const photo = { name: "a.png", mime: "image/png", data: Uint8Array.of(1, 2, 3) };

  it("deletes the files of Spaces and pending uploads that forgetting an Account's Spaces drops", async () => {
    const { store, workspace, files, removedSpaces, stopped } = await makeHarness();
    try {
      const accountId = (await workspace.bridge.spaces.catalog())[0]?.accountId ?? "";
      const solo = await workspace.bridge.spaces.create(accountId, "Solo");
      const team = await workspace.bridge.spaces.create(accountId, "Team");
      const other = await store.accounts.upsert({
        id: crypto.randomUUID(),
        serverOrigin: "http://127.0.0.1:4100",
        serverName: "Studio",
        userId: "user-2",
        username: "sam",
        displayName: "Sam",
        role: "user",
      });
      await store.spaces.attachAccount(other.id, team.id, "editor");
      const soloNote = await workspace.bridge.notes.create(accountId, solo.id, null, "Mine");
      const teamNote = await workspace.bridge.notes.create(accountId, team.id, null, "Ours");
      const soloFile = await workspace.attachments.add(accountId, solo.id, soloNote.id, photo);
      const pending = await workspace.attachments.add(accountId, team.id, teamNote.id, photo);
      const uploaded = await workspace.attachments.add(accountId, team.id, teamNote.id, photo);
      await store.attachments.markUploaded(team.id, uploaded.id, 1);

      await workspace.forgetSpace(accountId, team.id);
      expect(await files.has(team.id, pending.id)).toBe(false);
      expect(await files.has(team.id, uploaded.id)).toBe(true);
      expect(removedSpaces).toEqual([]);

      await workspace.forgetAccount(accountId);
      expect(stopped).toEqual([accountId]);
      expect(removedSpaces).toEqual([solo.id]);
      expect(await store.spaces.listIds()).toEqual([team.id]);
      expect(await files.has(solo.id, soloFile.id)).toBe(false);
      expect(await files.listSpaces()).toEqual([team.id]);
    } finally {
      await store.close();
    }
  });

  it("discards a staged Attachment whose Block never landed, and never one a Note shows or that uploaded", async () => {
    const { store, workspace, files } = await makeHarness();
    try {
      const accountId = (await workspace.bridge.spaces.catalog())[0]?.accountId ?? "";
      const space = await workspace.bridge.spaces.create(accountId, "Solo");
      const note = await workspace.bridge.notes.create(accountId, space.id, null, "Mine");
      const abandoned = await workspace.attachments.add(accountId, space.id, note.id, photo);
      const shown = await workspace.attachments.add(accountId, space.id, note.id, photo);
      const uploaded = await workspace.attachments.add(accountId, space.id, note.id, photo);
      await store.attachments.setNoteAttachments(space.id, note.id, [shown.id]);
      await store.attachments.markUploaded(space.id, uploaded.id, 1);

      for (const { id } of [abandoned, shown, uploaded]) await workspace.attachments.discard(space.id, id);

      expect(await store.attachments.get(space.id, abandoned.id)).toBeUndefined();
      expect(await files.has(space.id, abandoned.id)).toBe(false);
      expect(await store.attachments.get(space.id, shown.id)).toMatchObject({ state: "pending-upload" });
      expect(await files.has(space.id, shown.id)).toBe(true);
      expect(await store.attachments.get(space.id, uploaded.id)).toMatchObject({ state: "ready" });
      expect(await files.has(space.id, uploaded.id)).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("sweeps staged Attachments no saved Note shows at startup, keeping shown and uploaded ones", async () => {
    const sql = createDesktopSqlDriver(":memory:");
    const seeded = await openStore(sql);
    const account = await seeded.accounts.upsert({
      id: crypto.randomUUID(),
      serverOrigin: "http://127.0.0.1:4100",
      serverName: "Studio",
      userId: "user-1",
      username: "ada",
      displayName: "Ada",
      role: "user",
    });
    const spaceId = crypto.randomUUID();
    await seeded.spaces.create({
      id: spaceId,
      accountId: account.id,
      serverOrigin: account.serverOrigin,
      name: "Kept",
    });
    const files = createMemoryAttachmentStore();
    const [abandoned, shown, uploaded] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    for (const id of [abandoned, shown, uploaded]) {
      await files.write(spaceId, id, Uint8Array.of(1));
      await seeded.attachments.recordLocal({
        accountId: account.id,
        spaceId,
        id,
        name: "a.png",
        mime: "image/png",
        size: 1,
      });
    }
    const note = await seeded.notes.create(account.id, spaceId, { title: "Mine" });
    await seeded.attachments.setNoteAttachments(spaceId, note.id, [shown]);
    await seeded.attachments.markUploaded(spaceId, uploaded, 1);

    const client = await createAppClient({
      secrets: { read: async () => undefined, write: async () => {} },
      sql,
      attachments: files,
      fetch: async () => Response.json({}, { status: 500 }),
    });
    try {
      expect(await seeded.attachments.get(spaceId, abandoned)).toBeUndefined();
      expect(await files.has(spaceId, abandoned)).toBe(false);
      expect(await seeded.attachments.get(spaceId, shown)).toMatchObject({ state: "pending-upload" });
      expect(await files.has(spaceId, shown)).toBe(true);
      expect(await seeded.attachments.get(spaceId, uploaded)).toMatchObject({ state: "ready" });
      expect(await files.has(spaceId, uploaded)).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("sweeps Space folders SQLite no longer has at startup and keeps the others", async () => {
    const sql = createDesktopSqlDriver(":memory:");
    const seeded = await openStore(sql);
    const account = await seeded.accounts.upsert({
      id: crypto.randomUUID(),
      serverOrigin: "http://127.0.0.1:4100",
      serverName: "Studio",
      userId: "user-1",
      username: "ada",
      displayName: "Ada",
      role: "user",
    });
    const kept = crypto.randomUUID();
    const orphan = crypto.randomUUID();
    await seeded.spaces.create({ id: kept, accountId: account.id, serverOrigin: account.serverOrigin, name: "Kept" });
    const files = createMemoryAttachmentStore();
    await files.write(kept, crypto.randomUUID(), Uint8Array.of(1));
    await files.write(orphan, crypto.randomUUID(), Uint8Array.of(2));
    const removedSpaces: string[] = [];

    const client = await createAppClient({
      secrets: { read: async () => undefined, write: async () => {} },
      sql,
      attachments: files,
      fetch: async () => Response.json({}, { status: 500 }),
      onSpaceRemoved: (spaceId) => {
        removedSpaces.push(spaceId);
      },
    });
    try {
      expect(removedSpaces).toEqual([orphan]);
      expect(await files.listSpaces()).toEqual([kept]);
    } finally {
      await client.close();
    }
  });

  it("drops stale GET /people after renameServer and self-heals SQLite after a failed write", async () => {
    const origin = "https://notes.example.com";
    const userId = "11111111-1111-4111-8111-111111111111";
    const keyBytes = encodeBase64(new Uint8Array(32).fill(1));
    let secretPayload: string | undefined;
    const secrets: SecretStore = {
      read: async () => secretPayload,
      write: async (next) => {
        secretPayload = next;
      },
    };
    const vault = createSessionVault(secrets);
    await vault.keep({
      origin,
      serverName: "Workshop",
      username: "ada",
      displayName: "Ada",
      role: "admin",
      token: "tok-ada",
      userId,
      keys: "AAAA",
      salt: "BBBB",
      wrappedKeys: "CCCC",
    });

    const baseSql = createDesktopSqlDriver(":memory:");
    let failAccountUpdate = false;
    const sql: SqlDriver = {
      query: (statement, params) => baseSql.query(statement, params),
      execute: async (statement, params) => {
        if (failAccountUpdate && /update accounts set/i.test(statement)) throw new Error("sqlite busy");
        return baseSql.execute(statement, params);
      },
      transaction: (work) =>
        baseSql.transaction((tx) =>
          work({
            query: (statement, params) => tx.query(statement, params),
            execute: async (statement, params) => {
              if (failAccountUpdate && /update accounts set/i.test(statement)) throw new Error("sqlite busy");
              return tx.execute(statement, params);
            },
          }),
        ),
      close: () => baseSql.close(),
    };
    const seeded = await openStore(sql);
    const storedAccount = await seeded.accounts.upsert({
      id: crypto.randomUUID(),
      serverOrigin: origin,
      serverName: "Workshop",
      userId,
      username: "ada",
      displayName: "Ada",
      role: "admin",
    });

    const peopleJson = (serverName: string, displayName: string, role: "admin" | "user") =>
      new Response(
        JSON.stringify({
          state: "user",
          serverName,
          users: [
            {
              id: userId,
              username: "ada",
              displayName,
              role,
              disabled: false,
              signingKey: keyBytes,
              encryptionKey: keyBytes,
            },
          ],
          deleted: [],
          invites: [],
        }),
        { status: 200, headers: { "content-type": "application/json", [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) } },
      );

    let releaseSlowRead: (() => void) | undefined;
    let markSlowRead: (() => void) | undefined;
    const slowReadStarted = new Promise<void>((resolve) => {
      markSlowRead = resolve;
    });
    const slowReadGate = new Promise<void>((resolve) => {
      releaseSlowRead = resolve;
    });
    let peopleCall = 0;
    const events: WorkspaceEvent[] = [];
    const fetch: HttpClient = async (url) => {
      const { pathname } = new URL(url);
      if (pathname === "/people") {
        peopleCall++;
        if (peopleCall === 1) {
          markSlowRead?.();
          await slowReadGate;
          return peopleJson("Workshop", "Ada", "admin");
        }
        return peopleJson("Studio Two", "Ada L.", "user");
      }
      if (pathname === "/server/name") return peopleJson("Atelier", "Ada", "admin");
      return new Response(JSON.stringify({ error: "bad-request", message: "no" }), {
        status: 400,
        headers: { "content-type": "application/json", [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      });
    };

    const client = await createAppClient({
      secrets,
      sql,
      attachments: createMemoryAttachmentStore(),
      fetch,
      onWorkspaceEvent: (event) => events.push(event),
    });
    try {
      const stale = client.accounts.serverDirectory(origin, "ada");
      await slowReadStarted;
      await client.accounts.renameServer(origin, "ada", "Atelier");
      releaseSlowRead?.();
      await stale;
      expect((await client.accounts.list())[0]?.serverName).toBe("Atelier");
      expect((await seeded.accounts.get(storedAccount.id))?.serverName).toBe("Atelier");

      failAccountUpdate = true;
      await expect(client.accounts.serverDirectory(origin, "ada")).rejects.toThrow("sqlite busy");
      expect((await client.accounts.list())[0]).toMatchObject({
        serverName: "Studio Two",
        displayName: "Ada L.",
        role: "user",
      });
      expect(await seeded.accounts.get(storedAccount.id)).toMatchObject({
        serverName: "Atelier",
        displayName: "Ada",
        role: "admin",
      });

      failAccountUpdate = false;
      const beforeEvents = events.length;
      await client.accounts.serverDirectory(origin, "ada");
      expect(await seeded.accounts.get(storedAccount.id)).toMatchObject({
        serverName: "Studio Two",
        displayName: "Ada L.",
        role: "user",
      });
      expect(events.slice(beforeEvents)).toContainEqual({ kind: "catalog-changed" });
    } finally {
      await client.close();
    }
  });

  it("rejects comments calls and writes nothing when the Account signs out mid-call", async () => {
    const anchor: CommentAnchor = {
      fromRel: encodeBase64(Uint8Array.of(1)),
      toRel: encodeBase64(Uint8Array.of(2)),
      prefix: "",
      quote: "text",
      suffix: "",
    };
    const setup = async () => {
      const harness = await makeHarness();
      const [entry] = await harness.workspace.bridge.spaces.catalog();
      const accountId = entry?.accountId ?? "";
      const space = await harness.workspace.bridge.spaces.create(accountId, "Research");
      const note = await harness.workspace.bridge.notes.create(accountId, space.id, null, "Doc");
      const thread = await harness.workspace.bridge.comments.create(accountId, space.id, note.id, anchor, "Open");
      return { ...harness, accountId, spaceId: space.id, noteId: note.id, threadId: thread.id };
    };

    const listCase = await setup();
    try {
      const original = listCase.store.comments.listThreads.bind(listCase.store.comments);
      vi.spyOn(listCase.store.comments, "listThreads").mockImplementationOnce(async (spaceId, noteId) => {
        const result = await original(spaceId, noteId);
        listCase.workspace.stopAccount("http://127.0.0.1:4100", "ada");
        return result;
      });
      await expect(
        listCase.workspace.bridge.comments.list(listCase.accountId, listCase.spaceId, listCase.noteId),
      ).rejects.toThrow("not signed in");
    } finally {
      await listCase.store.close();
    }

    const createCase = await setup();
    try {
      const original = createCase.store.notes.get.bind(createCase.store.notes);
      vi.spyOn(createCase.store.notes, "get").mockImplementationOnce(async (spaceId, noteId) => {
        const result = await original(spaceId, noteId);
        createCase.workspace.stopAccount("http://127.0.0.1:4100", "ada");
        return result;
      });
      await expect(
        createCase.workspace.bridge.comments.create(
          createCase.accountId,
          createCase.spaceId,
          createCase.noteId,
          anchor,
          "After logout",
        ),
      ).rejects.toThrow("not signed in");
      expect(await createCase.store.comments.countPending(createCase.accountId, createCase.spaceId)).toBe(1);
    } finally {
      await createCase.store.close();
    }

    const replyCase = await setup();
    try {
      const original = replyCase.store.comments.listThreads.bind(replyCase.store.comments);
      vi.spyOn(replyCase.store.comments, "listThreads").mockImplementationOnce(async (spaceId, noteId) => {
        const result = await original(spaceId, noteId);
        replyCase.workspace.stopAccount("http://127.0.0.1:4100", "ada");
        return result;
      });
      await expect(
        replyCase.workspace.bridge.comments.reply(
          replyCase.accountId,
          replyCase.spaceId,
          replyCase.noteId,
          replyCase.threadId,
          "Reply after logout",
        ),
      ).rejects.toThrow("not signed in");
      expect(await replyCase.store.comments.countPending(replyCase.accountId, replyCase.spaceId)).toBe(1);
    } finally {
      await replyCase.store.close();
    }

    const statusCase = await setup();
    try {
      const original = statusCase.store.comments.listThreads.bind(statusCase.store.comments);
      vi.spyOn(statusCase.store.comments, "listThreads").mockImplementationOnce(async (spaceId, noteId) => {
        const result = await original(spaceId, noteId);
        statusCase.workspace.stopAccount("http://127.0.0.1:4100", "ada");
        return result;
      });
      await expect(
        statusCase.workspace.bridge.comments.setStatus(
          statusCase.accountId,
          statusCase.spaceId,
          statusCase.noteId,
          statusCase.threadId,
          "resolved",
        ),
      ).rejects.toThrow("not signed in");
      expect(await statusCase.store.comments.countPending(statusCase.accountId, statusCase.spaceId)).toBe(1);
    } finally {
      await statusCase.store.close();
    }
  });
});

describe("Page Versions", () => {
  const paragraph = (text: string): BlockJson => ({ type: "paragraph", content: [{ type: "text", text }] });

  /** A harness whose clock moves a second on every read, so each Version saves at its own time. */
  async function versionHarness() {
    let time = Date.now();
    const harness = await makeHarness(() => (time += 1000));
    const [entry] = await harness.workspace.bridge.spaces.catalog();
    const accountId = entry?.accountId ?? "";
    const space = await harness.workspace.bridge.spaces.create(accountId, "Notes");
    const note = await harness.workspace.bridge.notes.create(accountId, space.id, null, "Plan");
    const edit = async (change: (doc: NoteDoc) => void) => {
      const loaded = await harness.workspace.bridge.notes.load(space.id, note.id);
      if (loaded === undefined) throw new Error("Expected the Page");
      const doc = new NoteDoc(loaded.state);
      const updates: Uint8Array[] = [];
      doc.onEdit((update) => updates.push(update));
      change(doc);
      doc.destroy();
      await harness.workspace.bridge.notes.saveUpdate(accountId, space.id, note.id, mergeDocumentUpdates(updates));
    };
    const current = async () => {
      const loaded = await harness.workspace.bridge.notes.load(space.id, note.id);
      if (loaded === undefined) throw new Error("Expected the Page");
      const doc = new NoteDoc(loaded.state);
      const snapshot = doc.snapshot;
      doc.destroy();
      return snapshot;
    };
    return { ...harness, accountId, spaceId: space.id, noteId: note.id, edit, current };
  }

  it("saves, lists, and reads Versions with a diff, and restores one as a synced edit restoring undoes", async () => {
    const { store, workspace, events, notified, accountId, spaceId, noteId, edit, current } = await versionHarness();
    const versions = workspace.bridge.versions;
    try {
      await edit((doc) => {
        doc.blocks = [paragraph("First draft")];
      });
      const first = await versions.save(accountId, spaceId, noteId);
      expect(first).toMatchObject({ title: "Plan", pending: true, author: { username: "ada" } });
      expect(events).toContainEqual({ kind: "versions-changed", spaceId, noteId });
      expect(await versions.save(accountId, spaceId, noteId)).toBeNull();

      await edit((doc) => {
        doc.title = "Plan B";
        doc.blocks = [paragraph("Second draft")];
      });
      const detail = await versions.read(accountId, spaceId, noteId, first?.id ?? "");
      expect(detail?.snapshot.blocks).toEqual([paragraph("First draft")]);
      expect(detail?.diff.title.changed).toBe(true);
      expect(detail?.diff.blocks.map((change) => change.kind)).toEqual(["changed"]);
      expect(await versions.read(accountId, spaceId, noteId, crypto.randomUUID())).toBeNull();

      events.length = 0;
      notified.length = 0;
      const backupId = await versions.restore(accountId, spaceId, noteId, first?.id ?? "");
      expect(await current()).toMatchObject({ title: "Plan", blocks: [paragraph("First draft")] });
      expect(events).toContainEqual(expect.objectContaining({ kind: "note-updated", spaceId, noteId }));
      expect(notified).toContainEqual({ accountId, spaceId });
      const listed = await versions.list(accountId, spaceId, noteId);
      expect(listed.map((version) => version.title)).toEqual(["Plan B", "Plan"]);
      expect(backupId).toBe(listed[0]?.id);

      const undoId = await versions.restore(accountId, spaceId, noteId, backupId);
      expect(await current()).toMatchObject({ title: "Plan B", blocks: [paragraph("Second draft")] });
      expect((await versions.list(accountId, spaceId, noteId))[0]?.id).toBe(undoId);

      // When the newest Version already holds the Page, restore names it rather than saving a copy.
      const held = await versions.save(accountId, spaceId, noteId);
      expect(await versions.restore(accountId, spaceId, noteId, first?.id ?? "")).toBe(held?.id);
      const outbox = await store.outbox.listPending(accountId, spaceId);
      expect(outbox.filter((item) => item.document === noteId).length).toBeGreaterThan(0);
      await expect(versions.restore(accountId, spaceId, noteId, crypto.randomUUID())).rejects.toThrow(
        "no longer exists",
      );
    } finally {
      await workspace.close();
      await store.close();
    }
  });

  it("lets a Reader list Versions but never save one", async () => {
    const { store, workspace, accountId, spaceId, noteId } = await versionHarness();
    try {
      await workspace.bridge.versions.save(accountId, spaceId, noteId);
      await store.spaces.attachAccount(accountId, spaceId, "reader");
      expect(await workspace.bridge.versions.save(accountId, spaceId, noteId)).toBeNull();
      expect(await workspace.bridge.versions.list(accountId, spaceId, noteId)).toHaveLength(1);
      await expect(workspace.bridge.versions.restore(accountId, spaceId, noteId, crypto.randomUUID())).rejects.toThrow(
        "permission",
      );
    } finally {
      await workspace.close();
      await store.close();
    }
  });

  it("auto-saves a Version 2 minutes after an edit, as its Page closes, and as the App quits", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, workspace, accountId, spaceId, noteId, edit } = await versionHarness();
    const titles = async () => (await store.versions.list(spaceId, noteId)).map((version) => version.title);
    try {
      await edit((doc) => {
        doc.title = "Idle";
      });
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000 - 1);
      expect(await titles()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(async () => expect(await titles()).toEqual(["Idle"]));

      await edit((doc) => {
        doc.title = "Closed";
      });
      await workspace.bridge.versions.flush(accountId, spaceId, noteId);
      expect(await titles()).toEqual(["Closed", "Idle"]);

      await edit((doc) => {
        doc.title = "Quit";
      });
      await workspace.close();
      expect(await titles()).toEqual(["Quit", "Closed", "Idle"]);
    } finally {
      vi.useRealTimers();
      await workspace.close();
      await store.close();
    }
  });
});
