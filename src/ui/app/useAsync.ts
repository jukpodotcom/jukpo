/**
 * An async read as a component's state: the one place that drops an answer
 * nobody is waiting for, and that never shows one thing's value as another's.
 *
 * `key` names what is read (a Space, a language, a diagram's source): a value
 * belongs to the key it was read for, so a new key shows null until its own
 * answer arrives, never the last key's. `refresh` says when the same thing
 * would answer differently (the record read again, the theme changed): the
 * value stays shown while it is read again. A change to either reads again; an
 * answer (or a failure) that comes after the component has gone, or after a
 * newer read was asked for, is dropped, so a slow read never overwrites a newer
 * one. Without a key, everything read is the same thing.
 *
 * A caller may rely on: the value is null until the first answer for its key;
 * a failed read leaves it as it was and is told to `failed`, if given; `set`
 * replaces the value for the key shown (a change the component made itself, or
 * one heard from a subscription) and is stable while the key is. To ask again
 * on a timer or an event, a caller moves something in `refresh`.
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
