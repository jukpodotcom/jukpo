// Timed undo toast state for soft-deleted Pages and Folders, auto-clearing after a short window.
import type { TreeItem } from "../bridge";

export type UndoToastEntry = { item: TreeItem; label: string };

export const UNDO_TOAST_MS = 6_000;

export function createUndoToast(durationMs = UNDO_TOAST_MS): {
  readonly current: UndoToastEntry | undefined;
  show(item: TreeItem, label: string): void;
  take(): TreeItem | undefined;
  clear(): void;
} {
  let current = $state.raw<UndoToastEntry | undefined>(undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    current = undefined;
  }

  return {
    get current() {
      return current;
    },
    show(item, label) {
      clear();
      current = { item: { kind: item.kind, id: item.id }, label };
      timer = setTimeout(() => {
        current = undefined;
        timer = undefined;
      }, durationMs);
    },
    take() {
      const item = current?.item;
      clear();
      return item;
    },
    clear,
  };
}
