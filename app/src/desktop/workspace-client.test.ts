import { newUserKeys } from "@jukpo/core";
import { describe, expect, it, vi } from "vitest";
import type { Account, WorkspaceEvent } from "../bridge";
import type { Session, SessionVault } from "../client/sessions";
import { openStore } from "../client/store";
import type { SyncAccountContext, SyncEngine } from "../client/sync";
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
  let onFollow: ((ctx: SyncAccountContext) => Promise<void>) | undefined;

  const sync: SyncEngine = {
    follow: vi.fn(async (ctx: SyncAccountContext) => {
      followed.push(ctx);
      if (onFollow !== undefined) await onFollow(ctx);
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
    setOnFollow(fn: (ctx: SyncAccountContext) => Promise<void>) {
      onFollow = fn;
    },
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

  it("stops sync cleanly when stopAccount races with an in-flight follow", async () => {
    const { store, workspace, stopped, setOnFollow } = await makeHarness();
    try {
      let releaseFollow: (() => void) | undefined;
      setOnFollow(
        () =>
          new Promise<void>((resolve) => {
            releaseFollow = resolve;
          }),
      );

      const catalogPromise = workspace.catalog();
      // Wait a tick for ensureAccountFollowed to reach sync.follow.
      await new Promise((resolve) => setTimeout(resolve, 10));
      workspace.stopAccount("http://127.0.0.1:4100", "ada");
      releaseFollow?.();

      const result = await catalogPromise;
      expect(result).toEqual([]);
      expect(stopped.length).toBe(1);
    } finally {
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

  it("handles logout and immediate re-login while an earlier follow is still in flight", async () => {
    const { store, workspace, stopped, setOnFollow } = await makeHarness();
    try {
      const releases: (() => void)[] = [];
      setOnFollow(
        () =>
          new Promise<void>((resolve) => {
            releases.push(resolve);
          }),
      );

      const firstCatalog = workspace.catalog();
      await vi.waitFor(() => expect(releases).toHaveLength(1));

      // Log out and immediately re-log in while the first follow is still blocked.
      workspace.stopAccount("http://127.0.0.1:4100", "ada");
      const secondCatalog = workspace.catalog();
      await vi.waitFor(() => expect(releases).toHaveLength(2));

      // Second follow completes first, establishing the active session.
      releases[1]?.();
      const secondResult = await secondCatalog;
      expect(secondResult).toHaveLength(1);

      // Stale first follow settles afterwards and must NOT stop the active session.
      releases[0]?.();
      await firstCatalog;
      expect(stopped).toEqual([]);
      expect(await workspace.catalog()).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  it("does not stop a newer in-flight follow when an earlier stale follow settles first", async () => {
    const { store, workspace, stopped, setOnFollow } = await makeHarness();
    try {
      const releases: (() => void)[] = [];
      setOnFollow(
        () =>
          new Promise<void>((resolve) => {
            releases.push(resolve);
          }),
      );

      const firstCatalog = workspace.catalog();
      await vi.waitFor(() => expect(releases).toHaveLength(1));

      workspace.stopAccount("http://127.0.0.1:4100", "ada");
      const secondCatalog = workspace.catalog();
      await vi.waitFor(() => expect(releases).toHaveLength(2));

      // Stale first follow settles BEFORE the second follow completes.
      releases[0]?.();
      await firstCatalog;
      expect(stopped).toEqual([]);

      releases[1]?.();
      expect(await secondCatalog).toHaveLength(1);
      expect(stopped).toEqual([]);
    } finally {
      await store.close();
    }
  });
});
