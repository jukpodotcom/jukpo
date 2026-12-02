/**
 * When forgetting what this device keeps for erased Spaces is done, and what is
 * said when it fails. The owners of those files (the record's kept-aside lines,
 * the notes' unsaved text, the answers' drafts) only remove what they are asked
 * to; the workspace holds one of these over all three. Which Spaces may be
 * forgotten at all is the record's to say (`sweep()`, `eraseSpace()`).
 *
 * Hides: which Spaces are done in this session, the removal under way for the
 * others, and which failures were already said.
 *
 * What a caller may rely on: the returned function never rejects, so a caller
 * may let it run without waiting on it. A Space is done only once a removal that
 * included it resolved, and a done Space is never removed again while this
 * lives; a call for a Space being removed waits for that removal (it neither
 * starts a second one nor resolves before the files are gone, or failed to go);
 * a removal that fails leaves its Spaces not done, so the next call tries them
 * again. A failure is said (`say`) once per Space per session: a removal that
 * keeps failing is retried silently after the first time. `remove` is called at
 * once, in the caller's turn, so it can order its work with the caller's.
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
