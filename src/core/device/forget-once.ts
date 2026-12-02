/**
 * When forgetting what this device keeps for erased Spaces is done, and what is said when it fails. Which Spaces may
 * be forgotten at all is the record's to say. Callers may rely on:
 * - the returned function never rejects, so it may run unawaited;
 * - a Space is removed once per session; a call for one being removed waits for that removal instead of starting a
 *   second, and a failed removal leaves its Spaces to be tried again;
 * - a failure is said (`say`) once per Space, then retried silently;
 * - `remove` is called at once, in the caller's turn, so it can order its work with the caller's.
 */
export function forgetOnce(
  remove: (spaces: ReadonlySet<string>) => Promise<void>,
  say: (error: unknown) => void,
): (spaces: ReadonlySet<string>) => Promise<void> {
  const done = new Set<string>();
  const told = new Set<string>();
  const running = new Map<string, Promise<void>>();
  return (spaces) => {
    const waits = new Set<Promise<void>>();
    const fresh = new Set<string>();
    for (const s of spaces) {
      const run = running.get(s);
      if (run) waits.add(run);
      else if (!done.has(s)) fresh.add(s);
    }
    if (fresh.size > 0) {
      let started: Promise<void>;
      try {
        started = remove(fresh);
      } catch (e) {
        started = Promise.reject(e);
      }
      const run = started.then(
        () => {
          for (const s of fresh) {
            done.add(s);
            running.delete(s);
          }
        },
        (e: unknown) => {
          for (const s of fresh) running.delete(s);
          const untold = [...fresh].filter((s) => !told.has(s));
          for (const s of untold) told.add(s);
          if (untold.length > 0) say(e);
        },
      );
      for (const s of fresh) running.set(s, run);
      waits.add(run);
    }
    return Promise.all(waits).then(() => undefined);
  };
}

/** Runs every removal, whichever fails, and rejects with the first failure if any failed. */
export async function removeAll(removals: readonly Promise<void>[]): Promise<void> {
  const failed = (await Promise.allSettled(removals)).find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
