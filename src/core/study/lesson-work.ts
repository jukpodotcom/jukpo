/**
 * When lesson work is asked for, outside an idea's session: the moments the window passes through
 * (a Space opened, the record changed, an area's ideas written, ideas a split or a merge changed),
 * each one verb, and the lesson cache's work each one starts (lessons.ts does it).
 * What an idea's session asks for itself (its lesson, its upkeep, the ideas after it) is study.ts's.
 *
 * Hides: which work each moment starts (all of it prepared ahead): a Space opened goes first in the waiting line, has
 * what it owes settled and its next New idea prepared ahead (only when it is a Space newly opened,
 * not another page of the one on screen), which is also when lesson work an earlier run left owed
 * there (a rewrite lost to a restart) is done: the app's start does nothing for a Space until the
 * learner opens it; a changed record settles the Space on screen (a report from another device); an
 * area's ideas written prepare the Space's next New idea (not the area's: that may not be next); ideas
 * a split or merge made or changed are each written afresh. And the coalescing of
 * settling, which stands in for a debounce (the core has no timer): one run per Space at a time;
 * asks made while it runs become one more run after it, never a queue of them; and a failed run is
 * forgotten (it is asked again at the next moment).
 *
 * What a caller may rely on: every verb returns at once and never throws; nothing waits for the work;
 * `idle` resolves when no settling run is left (for tests). Until a Space is opened, none is on screen.
 */
import type { AreaId, IdeaId, SpaceId } from "../ids";
import type { Lessons } from "./lessons";

export interface LessonWork {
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

export function createLessonWork(lessons: Pick<Lessons, "settle" | "show" | "focus" | "prepare" | "regenerate">): LessonWork {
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

  // The app opens on Home: no Space is on screen until the learner goes to one, and no idea until they open one (an idea's
  // session says which), so opening a Space tops up no idea's bank.
  lessons.show(null);
  lessons.focus(null);
  return {
    opened(now, was) {
      lessons.show(now);
      // Its work before every other Space's in the waiting line.
      if (now && now !== was) {
        settle(now);
        // Preparing ahead is a guess at what is wanted next: the lesson is asked for when it is opened if this did not.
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
