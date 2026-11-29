/**
 * An async read as a component's state: the one place that drops an answer
 * nobody is waiting for. `read` runs when the component mounts and again
 * whenever `deps` change; an answer (or a failure) that comes after the
 * component has gone, or after a newer read was asked for, is dropped, so a
 * slow read never overwrites a newer one.
 *
 * A caller may rely on: the value is null until the first answer, and stays
 * shown while it is read again; a failed read leaves it as it was and is told
 * to `failed`, if given; `set` replaces it (a change the component made itself,
 * or one heard from a subscription) and is stable. To ask again on a timer or
 * an event, a caller moves something in `deps`.
 */
import { useEffect, useState, type DependencyList, type Dispatch, type SetStateAction } from "react";

export function useAsync<T>(read: () => Promise<T>, deps: DependencyList, failed?: (e: unknown) => void): [T | null, Dispatch<SetStateAction<T | null>>] {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let current = true;
    read().then(
      (v) => current && setValue(() => v),
      (e: unknown) => current && failed?.(e),
    );
    return () => {
      current = false;
    };
    // `read` and `failed` are rebuilt every render; `deps` say when the read would answer differently.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [value, setValue];
}
