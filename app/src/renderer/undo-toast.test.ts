import { afterEach, describe, expect, test, vi } from "vitest";
import { createUndoToast } from "./undo-toast.svelte";

afterEach(() => {
  vi.useRealTimers();
});

describe("createUndoToast", () => {
  test("shows, undoes once, auto-dismisses, and ignores stale epochs after clear", () => {
    vi.useFakeTimers();
    const toast = createUndoToast(1_000);
    const undone: string[] = [];
    expect(toast.current).toBeUndefined();

    const epoch = toast.capture();
    toast.show('Moved "Draft" to Trash', () => undone.push("draft"), epoch);
    expect(toast.current).toEqual({ message: 'Moved "Draft" to Trash' });

    // Stale async action whose epoch was captured before clear() is ignored.
    const staleEpoch = toast.capture();
    toast.clear();
    expect(toast.current).toBeUndefined();
    toast.show("Stale", () => undone.push("stale"), staleEpoch);
    expect(toast.current).toBeUndefined();

    // undo() runs the action once and clears immediately.
    toast.show("Version restored", () => undone.push("restore"), toast.capture());
    toast.undo();
    toast.undo();
    expect(undone).toEqual(["restore"]);
    expect(toast.current).toBeUndefined();

    // Auto-dismisses after durationMs without undoing.
    toast.show("Timed", () => undone.push("timed"), toast.capture());
    vi.advanceTimersByTime(1_000);
    expect(toast.current).toBeUndefined();
    toast.undo();
    expect(undone).toEqual(["restore"]);
  });
});
