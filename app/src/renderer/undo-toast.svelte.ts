// Timed undo toast state: says what just happened and offers to undo it, auto-clearing after a short window.
import { createSubscriber } from "svelte/reactivity";

export type UndoToastPage = { readonly accountId: string; readonly spaceId: string; readonly noteId: string };

export type UndoToastEntry = { readonly message: string; readonly page?: UndoToastPage };

export const UNDO_TOAST_MS = 6_000;

export function createUndoToast(durationMs = UNDO_TOAST_MS): {
  readonly current: UndoToastEntry | undefined;
  /** Snapshots the current epoch so an async action can skip showing if `clear()` ran while it was in flight. */
  capture(): number;
  /** Shows `message` until it times out, is cleared, or `undo` runs `onundo`. */
  show(message: string, onundo: () => void, epoch?: number, page?: UndoToastPage): void;
  /** Runs the shown toast's undo once and clears it; does nothing when none is shown. */
  undo(): void;
  clear(): void;
} {
  let current: { message: string; onundo: () => void; page?: UndoToastPage } | undefined = undefined;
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

  function setCurrent(next: typeof current): void {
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
      return current === undefined
        ? undefined
        : { message: current.message, ...(current.page === undefined ? {} : { page: current.page }) };
    },
    capture() {
      return generation;
    },
    show(message, onundo, epoch, page) {
      if (epoch !== undefined && epoch !== generation) return;
      clearTimer();
      setCurrent({ message, onundo, ...(page === undefined ? {} : { page }) });
      timer = setTimeout(() => {
        timer = undefined;
        setCurrent(undefined);
      }, durationMs);
    },
    undo() {
      const onundo = current?.onundo;
      clear();
      onundo?.();
    },
    clear,
  };
}
