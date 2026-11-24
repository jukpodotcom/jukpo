/**
 * When forgetting what this device keeps for erased Spaces is done: the one rule
 * the owners of those files (the record's kept-aside lines, the notes' unsaved
 * text, the answers' drafts) share. Which Spaces they may forget is the
 * record's to say (`sweep()`, `eraseSpace()`); this says when it is over.
 *
 * Hides: which Spaces are done in this session, and the removal under way for
 * the others.
 *
 * What a caller may rely on: a Space is done only once a removal that included
 * it resolved, and a done Space is never removed again while this lives; a call
 * for a Space being removed waits for that removal (it neither starts a second
 * one nor returns before the files are gone); a removal that fails leaves its
 * Spaces not done, so the next call tries them again, and rejects every call
 * that waited on it. `remove` is called at once, in the caller's turn, so it
 * can order its work with the caller's.
 */
export function forgetOnce(remove: (spaces: ReadonlySet<string>) => Promise<void>): (spaces: ReadonlySet<string>) => Promise<void> {
  const done = new Set<string>();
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
          throw e;
        },
      );
      for (const s of fresh) running.set(s, run);
      waits.add(run);
    }
    return Promise.all(waits).then(() => undefined);
  };
}
