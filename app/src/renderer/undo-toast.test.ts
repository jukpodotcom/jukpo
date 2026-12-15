import { afterEach, describe, expect, test, vi } from "vitest";
import { createUndoToast } from "./undo-toast.svelte";

afterEach(() => {
  vi.useRealTimers();
});

describe("createUndoToast", () => {
  test("shows, takes, auto-dismisses, and ignores stale epochs after clear", () => {
    vi.useFakeTimers();
    const toast = createUndoToast(1_000);
    expect(toast.current).toBeUndefined();

    const epoch = toast.capture();
    toast.show({ kind: "note", id: "n1" }, "Draft", epoch);
    expect(toast.current).toEqual({ item: { kind: "note", id: "n1" }, label: "Draft" });

    // Stale async deletion whose epoch was captured before clear() is ignored.
    const staleEpoch = toast.capture();
    toast.clear();
    expect(toast.current).toBeUndefined();
    toast.show({ kind: "note", id: "n2" }, "Stale", staleEpoch);
    expect(toast.current).toBeUndefined();

    // take() returns the item and clears immediately.
    toast.show({ kind: "folder", id: "f1" }, "Archive", toast.capture());
    expect(toast.take()).toEqual({ kind: "folder", id: "f1" });
    expect(toast.current).toBeUndefined();

    // Auto-dismisses after durationMs.
    toast.show({ kind: "note", id: "n3" }, "Timed", toast.capture());
    vi.advanceTimersByTime(1_000);
    expect(toast.current).toBeUndefined();
  });
});
