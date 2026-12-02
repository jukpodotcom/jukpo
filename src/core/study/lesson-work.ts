/**
 * When lesson work is asked for outside an idea's session: the moments the window passes through, each one verb, and
 * the lesson work each starts. What an idea's session asks for itself is study.ts's.
 *
 * Settling is coalesced in place of a debounce (the core has no timer): one run per Space at a time, and asks made
 * while it runs become one more run. Every verb returns at once and never throws; `idle` resolves when no settling run
 * is left (for tests).
 */
import type { AreaId, IdeaId, SpaceId } from "../ids";
import type { Lessons } from "./lessons";

interface LessonWork {
  /** The window went from Space `was` to Space `now` (null: a page in no Space). */
  opened(now: SpaceId | null, was: SpaceId | null): void;
  /** The record changed (by sync, or here) while `space` is on screen: it may owe lesson work. */
  recordChanged(space: SpaceId): void;
  /** An area's ideas were written. */
  areaWritten(space: SpaceId, area: AreaId): void;
  /** A split made these ideas, or a merge changed them; the old text stays readable until the new arrives. */
  ideasChanged(space: SpaceId, ideas: readonly IdeaId[]): void;
  /** Resolves when no settling run is under way or due. */
  idle(): Promise<void>;
}

export function createLessonWork(
  lessons: Pick<Lessons, "settle" | "show" | "focus" | "prepare" | "regenerate">,
): LessonWork {
  const running = new Map<SpaceId, Promise<void>>();
  const again = new Set<SpaceId>();

  const run = (space: SpaceId): void => {
    const work = (async () => {
      do {
        again.delete(space);
        // Settling is the lesson cache's own work and reports its failures there; this loop only goes on.
        await lessons.settle(space).catch(() => undefined);
      } while (again.has(space));
      // Same continuation as the check above: an ask can never fall between "no more asks" and "not running".
      running.delete(space);
    })();
    running.set(space, work);
  };
  /** Something may be owed in the Space: it is settled, once more after a run under way at most. */
  const settle = (space: SpaceId): void => {
    if (running.has(space)) again.add(space);
    else run(space);
  };

  // The app opens on Home: no Space or idea is on screen until the learner goes to one.
  lessons.show(null);
  lessons.focus(null);
  return {
    opened(now, was) {
      lessons.show(now);
      if (now && now !== was) {
        settle(now);
        // Preparing ahead is a guess: the lesson is asked for when it is opened if this did not.
        void lessons.prepare(now).catch(() => undefined);
      }
    },
    recordChanged: settle,
    areaWritten(space) {
      void lessons.prepare(space).catch(() => undefined);
    },
    ideasChanged(space, ideas) {
      // A lesson that cannot be written again stays as it is, stale and readable.
      for (const idea of ideas) void lessons.regenerate(space, idea).catch(() => undefined);
    },
    async idle() {
      while (running.size > 0) await Promise.all([...running.values()]);
    },
  };
}
