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
 * Hides: that names are told apart ignoring case and spacing, as drafts are, and that an idea's name is unique in
 * its Space (what builds on what is said by name) while an area's is unique among its areas.
 */
import { MAX_AREA_LINE, MAX_IDEA_LINE, MAX_IDEA_NAME, MAX_TITLE } from "../drafting";
import { line, sameKey } from "../drafting/text";
import { isId, type AreaId, type IdeaId } from "../ids";
import { workError } from "../learner-message";
import { UNSORTED, type SpaceState } from "../record/replay";
import { REFUSED, type WorkStore } from "./jobs";
import type { SpaceWorkApi, WorkDeps } from "./spaces";

/** The most a learner's name and line for an added area or idea keep: the same as a drafted one's. */
export const ADD_LIMITS = { area: { name: MAX_TITLE, line: MAX_AREA_LINE }, idea: { name: MAX_IDEA_NAME, line: MAX_IDEA_LINE } } as const;

/** Why a name cannot be an added area's (none: it can), besides the area `self` itself. */
export function newAreaProblem(state: SpaceState, title: string, self?: AreaId): string | null {
  const name = line(title, ADD_LIMITS.area.name);
  if (name === "") return "Give the area a name.";
  const same = state.areas.find((a) => a.id !== UNSORTED && a.id !== self && sameKey(a.title) === sameKey(name));
  return same ? `This Space already has an area called “${same.title}”.` : null;
}

/** Why a name cannot be an added idea's, besides the idea `self` itself. */
export function newIdeaProblem(state: SpaceState, title: string, self?: IdeaId): string | null {
  const name = line(title, ADD_LIMITS.idea.name);
  if (name === "") return "Give the idea a name.";
  const same = state.areas.flatMap((a) => a.ideas).find((i) => i.id !== self && sameKey(i.title) === sameKey(name));
  return same ? `This Space already has an idea called “${same.title}”.` : null;
}

export function createNames(store: WorkStore, deps: WorkDeps): Pick<SpaceWorkApi, "keepName" | "dismissTidied"> {
  return {
    async keepName(id) {
      const had = store.state().tidied[id];
      const record = deps.record();
      if (!had || !record) return;
      try {
        const space = record.space(had.space);
        const now = await space.state();
        const problem = isId("a", id) ? newAreaProblem(now, had.learner, id) : newIdeaProblem(now, had.learner, id as IdeaId);
        if (problem) return store.put("tidied", id, { ...had, problem });
        if (isId("a", id)) await space.set(id, { title: had.learner });
        else await space.set(id as IdeaId, { title: had.learner });
        store.put("tidied", id, null);
        await deps.changed();
      } catch (e) {
        store.put("tidied", id, { ...had, problem: workError(e, REFUSED).message });
      }
    },
    dismissTidied: (id) => store.put("tidied", id, null),
  };
}
