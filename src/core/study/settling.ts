/**
 * When a Space's owed lesson work is looked at (`Lessons.settle`): a report no
 * lesson has answered, a frozen idea, a bank that needs upkeep. The workspace
 * asks at the moments something may be owed (the app starting, a Space opened,
 * the record changed, by sync or by this window) and this decides how often it
 * actually runs.
 *
 * Hides: the coalescing that stands in for a debounce (the core has no timer):
 * one run per Space at a time; asks made while it runs become one more run
 * after it, never a queue of them; and that a failed run is forgotten (it is
 * asked again at the next moment).
 *
 * What a caller may rely on: `ask` returns at once and never throws; nothing
 * waits for a run; `idle` resolves when no run is left (for tests).
 */
import type { SpaceId } from "../ids";

export interface Settling {
  /** Something may be owed in the Space: it is settled in the background, once more after a run under way at most. */
  ask(space: SpaceId): void;
  /** Resolves when no run is under way or due. */
  idle(): Promise<void>;
}

export function createSettling(settle: (space: SpaceId) => Promise<void>): Settling {
  const running = new Map<SpaceId, Promise<void>>();
  const again = new Set<SpaceId>();

  const run = (space: SpaceId): void => {
    const work = (async () => {
      do {
        again.delete(space);
        await settle(space).catch(() => undefined);
      } while (again.has(space));
    })().finally(() => running.delete(space));
    running.set(space, work);
  };

  return {
    ask(space) {
      if (running.has(space)) again.add(space);
      else run(space);
    },
    async idle() {
      while (running.size > 0) await Promise.all([...running.values()]);
    },
  };
}
