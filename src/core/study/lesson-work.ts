/**
 * When lesson work is asked for, outside an idea's session: the moments the window passes through
 * (a Space opened, the record changed, the app started, an area's ideas written, ideas a split or a
 * merge changed), each one verb, and the lesson cache's work each one starts (lessons.ts does it).
 * What an idea's session asks for itself (its lesson, its upkeep, the ideas after it) is study.ts's.
 *
 * Hides: which work each moment starts: a Space opened is shown first among background work, has
 * what it owes settled and its next New ideas prepared ahead (only when it is a Space newly opened,
 * not another page of the one on screen); a changed record or the app's start settle (a report from
 * another device, a rewrite lost to a restart); an area's ideas written prepare the lessons met
 * first; ideas a split or merge made or changed are each written afresh. And the coalescing of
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
  /** The app started with these Spaces live: lesson work an earlier run left owed, in every one, quietly. */
  started(spaces: readonly SpaceId[]): void;
  /** An area's ideas were written. */
  areaWritten(space: SpaceId, area: AreaId): void;
  /** A split made these ideas, or a merge changed them; the old text stays readable until the new arrives. */
  ideasChanged(space: SpaceId, ideas: readonly IdeaId[]): void;
  /** Resolves when no settling run is under way or due. */
  idle(): Promise<void>;
}

export function createLessonWork(lessons: Pick<Lessons, "settle" | "show" | "prepare" | "regenerate">): LessonWork {
  const running = new Map<SpaceId, Promise<void>>();
  const again = new Set<SpaceId>();

  const run = (space: SpaceId): void => {
    const work = (async () => {
      do {
        again.delete(space);
        await lessons.settle(space).catch(() => undefined);
      } while (again.has(space));
      // Same continuation as the check above: an ask can never fall between "no more asks" and "not running".
      running.delete(space);
    })();
    running.set(space, work);
  };
  /** Something may be owed in the Space: it is settled in the background, once more after a run under way at most. */
  const settle = (space: SpaceId): void => {
    if (running.has(space)) again.add(space);
    else run(space);
  };

  // The app opens on Home: no Space is on screen until the learner goes to one.
  lessons.show(null);
  return {
    opened(now, was) {
      lessons.show(now);
      // Its work before every other Space's, in the background.
      if (now && now !== was) {
        settle(now);
        void lessons.prepare(now).catch(() => undefined);
      }
    },
    recordChanged: settle,
    started(spaces) {
      for (const s of spaces) settle(s);
    },
    areaWritten(space, area) {
      void lessons.prepare(space, { area }).catch(() => undefined);
    },
    ideasChanged(space, ideas) {
      for (const idea of ideas) void lessons.regenerate(space, idea).catch(() => undefined);
    },
    async idle() {
      while (running.size > 0) await Promise.all([...running.values()]);
    },
  };
}
