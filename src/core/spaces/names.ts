/**
 * The names the learner gives the areas and ideas they add: how long a name and its line may be, which names a
 * Space refuses, and putting their own name back after a reply tidied it.
 *
 * A name the learner types is tidied by the reply that drafts it (spelling, capitals and spacing only;
 * drafting/tidy.ts): an added idea is written under the tidied name, an added area takes it in the change that
 * writes its ideas. A tidied name the Space already has is a duplicate: an idea is refused, as for the learner's own
 * name, and an area (already written) keeps the learner's. When the name changed, `tidied` says so until the learner
 * keeps their own (`keepName`, a rename back) or puts it away; it is this window's, never written.
 *
 * Which names a Space has is the record's rule (record/names.ts), checked again where it writes: the checks here
 * only say so before the model is asked, and a name that came meanwhile is refused by the write.
 */
import { MAX_AREA_LINE, MAX_IDEA_LINE, MAX_IDEA_NAME, MAX_TITLE } from "../drafting";
import { line } from "../drafting/text";
import { isId, type AreaId, type IdeaId } from "../ids";
import { areaNameTaken, ideaNameTaken } from "../record/names";
import type { LearningRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import { commit } from "./commit";
import type { WorkStore } from "./jobs";

/** The most a learner's name and line for an added area or idea keep: the same as a drafted one's. */
export const ADD_LIMITS = {
  area: { name: MAX_TITLE, line: MAX_AREA_LINE },
  idea: { name: MAX_IDEA_NAME, line: MAX_IDEA_LINE },
} as const;

/** Why a name cannot be an added area's (none: it can), besides the area `self` itself. */
export function newAreaProblem(state: SpaceState, title: string, self?: AreaId): string | null {
  const name = line(title, ADD_LIMITS.area.name);
  return name === "" ? "Give the area a name." : areaNameTaken(state, name, self);
}

/** Why a name cannot be an added idea's, besides the idea `self` itself. */
export function newIdeaProblem(state: SpaceState, title: string, self?: IdeaId): string | null {
  const name = line(title, ADD_LIMITS.idea.name);
  return name === "" ? "Give the idea a name." : ideaNameTaken(state, name, self);
}

/** A tidied name: the learner's own put back, or its notice put away. */
export interface Names {
  /**
   * Puts the learner's own name back on an area or idea whose name was tidied (a rename, theirs), unless the Space has
   * another of that name now (`tidied` says so).
   */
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
      // The record checks, as it writes, that no other area or idea has the learner's name now: if one has, it says
      // which.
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
