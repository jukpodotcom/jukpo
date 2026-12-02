/**
 * An async read as a component's state: the one place that drops an answer nobody is waiting for, and never shows one
 * key's value as another's. A new `key` shows null until its own answer arrives; `refresh` re-reads while the value
 * stays. Callers may rely on: a failed read leaves the value as it was and is told to `failed`; `set` is stable while
 * the key is.
 */
import { useCallback, useEffect, useState, type DependencyList, type Dispatch, type SetStateAction } from "react";

export interface AsyncOptions {
  /** What is read; a value is shown only for the key it was read for. */
  readonly key?: string;
  readonly failed?: (e: unknown) => void;
}

export function useAsync<T>(
  read: () => Promise<T>,
  refresh: DependencyList,
  { key = "", failed }: AsyncOptions = {},
): [T | null, Dispatch<SetStateAction<T | null>>] {
  const [held, setHeld] = useState<{ readonly key: string; readonly value: T | null }>({ key, value: null });
  useEffect(() => {
    let current = true;
    read().then(
      (v) => current && setHeld({ key, value: v }),
      (e: unknown) => current && failed?.(e),
    );
    return () => {
      current = false;
    };
    // `read` and `failed` are rebuilt every render; `key` and `refresh` say when the read would answer differently.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...refresh]);
  const set = useCallback<Dispatch<SetStateAction<T | null>>>(
    (next) =>
      setHeld((h) => ({
        key,
        value: isUpdater(next) ? next(h.key === key ? h.value : null) : next,
      })),
    [key],
  );
  return [held.key === key ? held.value : null, set];
}

/** Tells `setState(value)` from `setState(prev => next)`; a function is always an updater, as React treats it. */
function isUpdater<T>(next: SetStateAction<T>): next is (prev: T) => T {
  return typeof next === "function";
}
