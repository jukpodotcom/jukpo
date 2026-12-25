// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchResult } from "../../bridge";
import { queryPreview } from "./query-preview";

function result(noteId: string, title: string, snippet: string): SearchResult {
  return {
    noteId,
    title: [{ text: title, match: true }],
    icon: null,
    folderPath: ["Docs"],
    updatedAt: 1,
    snippet: [
      { text: "before ", match: false },
      { text: snippet, match: true },
    ],
  };
}

describe("queryPreview", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces search, renders highlighted results, opens clicked items, and refreshes on updates", async () => {
    vi.useFakeTimers();
    let onWorkspaceChange: (() => void) | undefined;
    const open = vi.fn();
    const search = vi
      .fn<(q: string) => Promise<readonly SearchResult[]>>()
      .mockResolvedValueOnce([result("n1", "SQLite Guide", "sqlite")])
      .mockResolvedValueOnce([result("n1", "SQLite Guide", "sqlite"), result("n2", "SQLite Sync", "sqlite")]);

    const preview = queryPreview({
      search,
      open,
      watchChanges: (refresh) => {
        onWorkspaceChange = refresh;
        return () => {
          onWorkspaceChange = undefined;
        };
      },
    });

    expect(preview.element.dataset.state).toBe("empty");
    preview.show("sql");
    preview.show("sqlite");
    await vi.advanceTimersByTimeAsync(250);

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("sqlite");
    expect(preview.element.dataset.state).toBe("drawn");
    expect(preview.element.querySelector(".query-count")?.textContent).toBe("1 result");
    expect(preview.element.querySelectorAll("mark")).toHaveLength(2);

    preview.element.querySelector<HTMLButtonElement>(".query-result")?.click();
    expect(open).toHaveBeenCalledWith("n1", "current");

    // Workspace change triggers a debounced live refresh.
    onWorkspaceChange?.();
    await vi.advanceTimersByTimeAsync(250);
    expect(search).toHaveBeenCalledTimes(2);
    expect(preview.element.querySelector(".query-count")?.textContent).toBe("2 results");

    preview.destroy();
    expect(onWorkspaceChange).toBeUndefined();
  });

  it("ignores stale out-of-order search responses and renders errors cleanly", async () => {
    vi.useFakeTimers();
    let resolveFirst!: (value: readonly SearchResult[]) => void;
    let resolveSecond!: (value: readonly SearchResult[]) => void;
    const search = vi
      .fn<(q: string) => Promise<readonly SearchResult[]>>()
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)))
      .mockRejectedValueOnce(new Error("FTS syntax error\ndetails"));

    const preview = queryPreview({
      search,
      open: vi.fn(),
      watchChanges: () => () => {},
    });

    preview.show("first");
    await vi.advanceTimersByTimeAsync(250);
    preview.show("second");
    await vi.advanceTimersByTimeAsync(250);

    resolveSecond([result("n2", "Second", "second")]);
    await Promise.resolve();
    await Promise.resolve();
    expect(preview.element.querySelector(".query-result-title")?.textContent).toBe("Second");

    // Stale first response arrives late and must not overwrite the newer result.
    resolveFirst([result("n1", "First", "first")]);
    await Promise.resolve();
    await Promise.resolve();
    expect(preview.element.querySelector(".query-result-title")?.textContent).toBe("Second");

    preview.show("broken");
    await vi.advanceTimersByTimeAsync(250);
    expect(preview.element.dataset.state).toBe("error");
    expect(preview.element.querySelector(".query-status")?.textContent).toBe("Query error: FTS syntax error");

    preview.destroy();
  });
});
