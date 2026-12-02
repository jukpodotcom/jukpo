/**
 * The names the learner gives the areas and ideas they add: their limits, which names a Space refuses, and putting
 * their own name back after a reply tidied it (drafting/tidy.ts).
 *
 * Which names a Space has is the record's rule (record/names.ts), checked again where it writes; the checks here only
 * say so before the model is asked. `tidied` is this window's, never written.
 */
import { MAX_AREA_LINE, MAX_IDEA_LINE, MAX_IDEA_NAME, MAX_TITLE } from "../drafting";
import { line } from "../drafting/text";
import { isId, type AreaId, type IdeaId } from "../ids";
import { areaNameTaken, ideaNameTaken } from "../record/names";
import type { LearningRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import { commit } from "./commit";
import type { WorkStore } from "./jobs";

/** The most a learner's name and line keep: the same as a drafted one's. */
export const ADD_LIMITS = {
  area: { name: MAX_TITLE, line: MAX_AREA_LINE },
  idea: { name: MAX_IDEA_NAME, line: MAX_IDEA_LINE },
} as const;

/** Why a name cannot be an added area's (null: it can), besides the area `self` itself. */
export function newAreaProblem(state: SpaceState, title: string, self?: AreaId): string | null {
  const name = line(title, ADD_LIMITS.area.name);
  return name === "" ? "Give the area a name." : areaNameTaken(state, name, self);
}

/** Why a name cannot be an added idea's, besides the idea `self` itself. */
export function newIdeaProblem(state: SpaceState, title: string, self?: IdeaId): string | null {
  const name = line(title, ADD_LIMITS.idea.name);
  return name === "" ? "Give the idea a name." : ideaNameTaken(state, name, self);
}

export interface Names {
  /** Puts the learner's own name back on a tidied area or idea, unless the Space has another of that name now. */
  keepName(id: AreaId | IdeaId): Promise<void>;
  /** Puts a tidied name's notice away; the tidied name stays. */
  dismissTidied(id: AreaId | IdeaId): void;
}

export function createNames(
  store: WorkStore,
  deps: { record(): LearningRecord | null; changed(): Promise<void> },
): Names {
  return {
    async keepName(id) {
      const had = store.state().tidied[id];
      const record = deps.record();
      if (!had || !record) return;
      const space = record.space(had.space);
      const saved = await commit(
        () =>
          isId("a", id)
            ? space.outline.set(id, { title: had.learner }, { unique: true })
            : space.outline.set(id, { title: had.learner }, { unique: true }),
        deps.changed,
        {
          follow: () => (store.put("tidied", id, null), null),
        },
      );
      if ("refused" in saved) store.put("tidied", id, { ...had, problem: saved.refused.message });
      else if (saved.warning !== null) store.set({ notice: saved.warning });
    },
    dismissTidied: (id) => store.put("tidied", id, null),
  };
}
