/**
 * What a sitting can be started on: every live Space with how its ideas stand, and what Start offers in one of them.
 * Worked out from a reading of the record, nothing else; which Space and item come first is the planner's
 * (learning/sitting.ts).
 */
import type { IdeaId, SpaceId } from "../ids";
import { learningOf, type SpaceLearning } from "../learning";
import { canSit, lessonNext } from "../learning/sitting";
import type { Rules } from "../learning/rules";
import type { Reading } from "../record/record";
import { ideaIn, type SpaceState } from "../record/replay";

/** What Start offers in a Space. */
export interface Chosen {
  readonly space: SpaceId;
  readonly title: string;
  /** What Learn would give: the half-finished idea's lesson (`continued`), else the next new idea's. */
  readonly learn: { readonly idea: IdeaId; readonly title: string; readonly continued: boolean } | null;
  /** Something is ready to review. */
  readonly review: boolean;
  /** Nothing is ready, and a begun idea has questions to practise: Start offers Practise in Review's place. */
  readonly practice: boolean;
  /** Both has something to do (a lesson or something ready); when not, Practise is the way in. */
  readonly both: boolean;
}

export interface Candidate {
  readonly id: SpaceId;
  readonly title: string;
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

/** Every live Space, the most recently worked in first, with how its ideas stand at `now` by the rules then. */
export async function candidatesIn(reading: Reading | null, rules: () => Rules, now: number): Promise<Candidate[]> {
  if (!reading) return [];
  const entries = reading.spaces
    .filter((s) => s.status === "live")
    .sort((a, b) => (b.lastActivity ?? b.created ?? 0) - (a.lastActivity ?? a.created ?? 0) || (a.id < b.id ? -1 : 1));
  return Promise.all(
    entries.map(async (e) => {
      const state = await reading.state(e.id);
      return { id: e.id, title: e.title, state, learning: learningOf(state, rules(), now) };
    }),
  );
}

/** What Start offers in `space` among `all`; null if there is nothing to do there. */
export function offerIn(all: readonly Candidate[], space: SpaceId): Chosen | null {
  const found = all.find((c) => c.id === space);
  const both = !!found && canSit(found.learning, "both", found.state);
  if (!found || !(both || canSit(found.learning, "practice", found.state))) return null;
  const lesson = lessonNext(found.state, found.learning);
  const learn = lesson
    ? {
        idea: lesson.idea,
        title: ideaIn(found.state, lesson.idea)?.title ?? "",
        continued: lesson.kind === "continue",
      }
    : null;
  const review = canSit(found.learning, "review", found.state);
  return {
    space: found.id,
    title: found.title,
    learn,
    review,
    practice: !review && canSit(found.learning, "practice", found.state),
    both,
  };
}
