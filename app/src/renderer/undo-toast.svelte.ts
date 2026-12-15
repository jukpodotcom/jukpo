// Timed undo toast state for soft-deleted Pages and Folders, auto-clearing after a short window.
import { createSubscriber } from "svelte/reactivity";
import type { TreeItem } from "../bridge";

export type UndoToastEntry = { item: TreeItem; label: string };

export const UNDO_TOAST_MS = 6_000;

export function createUndoToast(durationMs = UNDO_TOAST_MS): {
  readonly current: UndoToastEntry | undefined;
  /** Snapshots the current epoch so an async delete can skip showing if `clear()` ran while it was in flight. */
  capture(): number;
  show(item: TreeItem, label: string, epoch?: number): void;
  take(): TreeItem | undefined;
  clear(): void;
} {
  let current: UndoToastEntry | undefined = undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let notify: (() => void) | undefined;
  const subscribe = createSubscriber((update) => {
    notify = update;
    return () => {
      notify = undefined;
    };
  });

  function clearTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function setCurrent(next: UndoToastEntry | undefined): void {
    current = next;
    notify?.();
  }

  function clear(): void {
    generation++;
    clearTimer();
    if (current !== undefined) setCurrent(undefined);
  }

  return {
    get current() {
      subscribe();
      return current;
    },
    capture() {
      return generation;
    },
    show(item, label, epoch) {
      if (epoch !== undefined && epoch !== generation) return;
      clearTimer();
      setCurrent({ item: { kind: item.kind, id: item.id }, label });
      timer = setTimeout(() => {
        timer = undefined;
        setCurrent(undefined);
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
