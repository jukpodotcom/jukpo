import { describe, expect, it, vi } from "vitest";
import type { AccountCatalog, Bridge } from "../bridge";
import { createCatalogStore } from "./catalog.svelte";

function entry(accountId: string, spaceNames: readonly string[]): AccountCatalog {
  return {
    accountId,
    account: {
      serverAddress: "https://notes.example",
      serverName: "Field Notes",
      username: "ada",
      displayName: "Ada Lovelace",
      role: "user",
    },
    connection: "connected",
    spaces: spaceNames.map((name, index) => ({
      id: `s-${index}`,
      accountId,
      serverAddress: "https://notes.example",
      name,
      color: null,
      icon: null,
      role: "owner",
      folderCount: 0,
      noteCount: 0,
      createdAt: 0,
      updatedAt: 0,
      shared: false,
      locked: false,
      held: false,
      refusal: null,
      hasRefusedEdits: false,
    })),
  };
}

describe("createCatalogStore", () => {
  it("keeps a superseded refresh waiting until the newest refresh writes entries", async () => {
    const first = Promise.withResolvers<AccountCatalog[]>();
    const second = Promise.withResolvers<AccountCatalog[]>();
    const catalog = vi.fn<Bridge["spaces"]["catalog"]>();
    catalog.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = createCatalogStore({ spaces: { catalog } });

    let firstSettled = false;
    const p1 = store.refresh().then(() => {
      firstSettled = true;
    });
    const p2 = store.refresh();

    // First IPC resolves with stale entries while second is still in flight; p1 must wait for p2.
    first.resolve([entry("a1", ["Personal", "Studio"])]);
    await Promise.resolve();
    await Promise.resolve();
    expect(firstSettled).toBe(false);
    expect(store.entries).toEqual([]);

    // Once the newer refresh resolves, both callers settle and observe the fresh entries.
    second.resolve([entry("a1", ["Personal"])]);
    await Promise.all([p1, p2]);
    expect(firstSettled).toBe(true);
    expect(store.entries[0]?.spaces.map((space) => space.name)).toEqual(["Personal"]);
  });

  it("ignores an older refresh that resolves after a newer one already wrote entries", async () => {
    const first = Promise.withResolvers<AccountCatalog[]>();
    const second = Promise.withResolvers<AccountCatalog[]>();
    const catalog = vi.fn<Bridge["spaces"]["catalog"]>();
    catalog.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = createCatalogStore({ spaces: { catalog } });

    const p1 = store.refresh();
    const p2 = store.refresh();

    second.resolve([entry("a1", ["Personal"])]);
    await p2;
    expect(store.entries[0]?.spaces.map((space) => space.name)).toEqual(["Personal"]);

    first.resolve([entry("a1", ["Personal", "Stale"])]);
    await p1;
    expect(store.entries[0]?.spaces.map((space) => space.name)).toEqual(["Personal"]);
  });
});
