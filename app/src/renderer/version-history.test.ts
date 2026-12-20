import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bridge, VersionDetail, VersionDiff, VersionsBridge, VersionSummary, WorkspaceEvent } from "../bridge";
import { createVersionHistory } from "./version-history.svelte";

const page = { accountId: "a1", spaceId: "s1", noteId: "n1" };
const author = { userId: "u1", username: "ada", displayName: "Ada" };

function summary(id: string, savedAt: number): VersionSummary {
  return { id, savedAt, author, pending: false, title: "Plan" };
}

const unchanged: VersionDiff = { title: { changed: false, text: [] }, properties: [], blocks: [] };
const retitled: VersionDiff = {
  title: { changed: true, text: [{ kind: "removed", text: "Plan" }] },
  properties: [],
  blocks: [],
};

function detail(version: VersionSummary, diff: VersionDiff = retitled): VersionDetail {
  return { ...version, snapshot: { title: version.title, blocks: [], properties: [] }, diff };
}

function harness(listed: VersionSummary[]) {
  const listeners: ((event: WorkspaceEvent) => void)[] = [];
  const versions = {
    list: vi.fn<VersionsBridge["list"]>().mockResolvedValue(listed),
    read: vi.fn<VersionsBridge["read"]>(async (_a, _s, _n, id) => {
      const found = listed.find((version) => version.id === id);
      return found === undefined ? null : detail(found);
    }),
    save: vi.fn<VersionsBridge["save"]>().mockResolvedValue(null),
    flush: vi.fn<VersionsBridge["flush"]>().mockResolvedValue(undefined),
    restore: vi.fn<VersionsBridge["restore"]>().mockResolvedValue("backup"),
  };
  const bridge: Pick<Bridge, "versions" | "onWorkspaceEvent"> = {
    versions,
    onWorkspaceEvent: (listener) => {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    },
  };
  const flush = vi.fn(async () => undefined);
  const history = createVersionHistory(bridge, page, flush);
  const emit = (event: WorkspaceEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  return { history, versions, flush, emit, listeners };
}

const settled = () => vi.waitFor(() => undefined);

afterEach(() => {
  vi.useRealTimers();
});

describe("createVersionHistory", () => {
  it("flushes, lists, and selects the newest Version with its diff", async () => {
    const { history, flush } = harness([summary("v2", 2), summary("v1", 1)]);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v2"));
    expect(flush).toHaveBeenCalled();
    expect(history.versions?.map((version) => version.id)).toEqual(["v2", "v1"]);
    expect(history.matchesPage).toBe(false);
    history.close();
  });

  it("steps between Versions and keeps the newest read when an older one ends after it", async () => {
    const { history, versions } = harness([summary("v3", 3), summary("v2", 2), summary("v1", 1)]);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v3"));

    const slow = Promise.withResolvers<VersionDetail | null>();
    versions.read.mockReturnValueOnce(slow.promise);
    history.step(1);
    expect(history.selectedId).toBe("v2");
    history.step(1);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v1"));
    slow.resolve(detail(summary("v2", 2)));
    await settled();
    expect(history.selected?.id).toBe("v1");

    history.step(1);
    expect(history.selectedId).toBe("v1");
    history.close();
  });

  it("reloads once a burst of this Page's events settles, and ignores other Pages", async () => {
    const { history, versions, emit } = harness([summary("v1", 1)]);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v1"));
    vi.useFakeTimers();
    versions.list.mockClear();
    emit({ kind: "versions-changed", spaceId: "s1", noteId: "other" });
    emit({ kind: "note-updated", spaceId: "s1", noteId: "n1", update: new Uint8Array([1]) });
    emit({ kind: "versions-changed", spaceId: "s1", noteId: "n1" });
    await vi.advanceTimersByTimeAsync(200);
    expect(versions.list).toHaveBeenCalledTimes(1);
    history.close();
  });

  it("saves after flushing and selects the Version holding the Page", async () => {
    const listed = [summary("v1", 1)];
    const { history, versions, flush } = harness(listed);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v1"));
    versions.save.mockImplementation(async () => {
      const saved = summary("v2", 2);
      listed.unshift(saved);
      return saved;
    });
    versions.read.mockImplementation(async (_a, _s, _n, id) =>
      id === "v2" ? detail(summary("v2", 2), unchanged) : detail(summary("v1", 1)),
    );
    flush.mockClear();
    await history.save();
    expect(flush).toHaveBeenCalled();
    expect(history.selected?.id).toBe("v2");
    expect(history.matchesPage).toBe(true);
    expect(history.busy).toBeUndefined();
    history.close();
  });

  it("restores the selected Version after flushing, and undoes it from its backup even once closed", async () => {
    const { history, versions, flush } = harness([summary("v2", 2), summary("v1", 1)]);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v2"));
    history.select("v1");
    flush.mockClear();
    const undo = await history.restore();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(versions.restore).toHaveBeenCalledWith("a1", "s1", "n1", "v1");

    versions.restore.mockRejectedValueOnce(new Error("You don't have permission."));
    expect(await history.restore()).toBeUndefined();
    expect(history.error).toBe("You don't have permission.");

    history.close();
    await undo?.();
    expect(versions.restore).toHaveBeenLastCalledWith("a1", "s1", "n1", "backup");
    expect(flush).toHaveBeenCalledTimes(3);
  });

  it("stops following the Page once closed", async () => {
    const { history, listeners } = harness([summary("v1", 1)]);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v1"));
    history.close();
    expect(listeners).toHaveLength(0);
  });

  it("still browses Versions when flush fails, while Save surfaces the flush failure", async () => {
    const { history, flush } = harness([summary("v1", 1)]);
    flush.mockRejectedValue(new Error("This space is locked."));
    await vi.waitFor(() => expect(history.selected?.id).toBe("v1"));
    expect(history.error).toBeUndefined();

    await history.save();
    expect(history.error).toBe("This space is locked.");
    history.close();
  });

  it("marks the selected Version missing instead of silently swapping when it thins out", async () => {
    const listed = [summary("v2", 2), summary("v1", 1)];
    const { history, emit } = harness(listed);
    await vi.waitFor(() => expect(history.selected?.id).toBe("v2"));
    history.select("v1");
    await vi.waitFor(() => expect(history.selected?.id).toBe("v1"));

    vi.useFakeTimers();
    listed.splice(1, 1);
    emit({ kind: "versions-changed", spaceId: "s1", noteId: "n1" });
    await vi.advanceTimersByTimeAsync(200);
    expect(history.selectedId).toBe("v1");
    expect(history.selected).toBeUndefined();
    expect(history.missingSelected).toBe(true);
    history.close();
  });
});
