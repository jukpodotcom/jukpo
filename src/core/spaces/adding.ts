/**
 * Adding the learner's own idea to an opened area: its key points drafted by the model within the Space and the
 * area, then the idea written whole, last in the area (a New idea, named by the learner, its key points by the
 * model), or nothing.
 *
 * Hides: that a name the Space already has is refused before the model is asked, and so is a name the reply tidied
 * the learner's to; that the write checks, inside the record's queue, that the area is still there and that no idea
 * of the name came meanwhile; and that Try again sends the learner's words as they were.
 */
import { line, sentence } from "../drafting/text";
import type { AreaId, IdeaId, SpaceId } from "../ids";
import { workError, type WorkError } from "../learner-message";
import { GONE, REFUSED, type WorkStore } from "./jobs";
import { ADD_LIMITS, newIdeaProblem } from "./names";
import type { SpaceWorkApi, WorkDeps } from "./spaces";

export function createAdding(store: WorkStore, deps: WorkDeps): Pick<SpaceWorkApi, "addIdea" | "retryIdea" | "stopIdea"> {
  const { put, show } = store;

  /** One idea the learner adds. Its words are already cleaned. */
  async function addNow(spaceId: SpaceId, areaId: AreaId, title: string, about: string): Promise<IdeaId | null> {
    const record = deps.record();
    if (!record || title === "") return null;
    // Only the live job may change the state or write: one ended (Stop, Cancel, its Space going) that settles later, even after a new Add, does nothing.
    const job = store.begin("adding", areaId, spaceId);
    let keyPoints: readonly string[] = [];
    let thoughts = "";
    const drafted = () => show(job, { phase: "drafting", title, about, keyPoints, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
    const failed = (error: WorkError) => show(job, { phase: "failed", title, about, keyPoints: [], error });
    drafted();
    try {
      const space = record.space(spaceId);
      const before = await space.state();
      if (!store.live(job)) return null;
      const area = before.areas.find((a) => a.id === areaId);
      if (!area) return (failed({ code: "RECORD", message: GONE }), null);
      const problem = newIdeaProblem(before, title);
      if (problem) return (failed({ code: "RECORD", message: problem }), null);
      const everyIdea = before.areas.flatMap((a) => a.ideas.map((i) => i.title));
      const draft = deps.drafting.idea(
        { space: before.title, area: { title: area.title, afterThis: area.afterThis }, siblings: area.ideas.map((i) => i.title), known: everyIdea, title, about },
        (idea) => {
          keyPoints = idea.keyPoints;
          drafted();
        },
        (said) => {
          thoughts = said;
          drafted();
        },
      );
      job.stop = draft.stop;
      const done = await draft.result;
      if (!store.live(job)) return null;
      // The duplicate check holds for the tidied name too: an idea the Space has is refused, as the learner's own name would be.
      const tidiedProblem = done.title !== title ? newIdeaProblem(before, done.title) : null;
      if (tidiedProblem) return (failed({ code: "RECORD", message: tidiedProblem }), null);
      show(job, { phase: "writing", title: done.title, about, keyPoints: done.keyPoints, error: null });
      // Only now does anything reach the record: the idea, its key points and what it builds on, in one change, after the area's
      // last idea, and only if the area is still live and no idea of this name came meanwhile (both checked inside the record's queue).
      const ids = await space.addIdeas(areaId, [{ ...done, by: "learner", keyPointsBy: "model" }], { unique: true });
      if (!store.live(job)) return null;
      if (!ids) {
        failed({ code: "RECORD", message: newIdeaProblem(await space.state(), done.title) ?? `This Space already has an idea called “${done.title}”.` });
        return null;
      }
      show(job, null);
      if (done.title !== title && ids[0]) put("tidied", ids[0], { space: spaceId, saved: done.title, learner: title });
      await deps.changed();
      return ids[0] ?? null;
    } catch (e) {
      // A stop is the learner's, and an ended draft (its Space gone, or a new one begun) has nothing left to say.
      const error = workError(e, REFUSED);
      if (error.code === "STOPPED") show(job, null);
      else failed(error);
      return null;
    }
  }

  return {
    addIdea(spaceId, areaId, words) {
      const had = store.state().adding[areaId];
      if (had && had.phase !== "failed") return Promise.resolve(null);
      return addNow(spaceId, areaId, line(words.title, ADD_LIMITS.idea.name), sentence(words.about, ADD_LIMITS.idea.line));
    },
    retryIdea(area) {
      const had = store.state().adding[area];
      const job = store.job("adding", area);
      if (had?.phase !== "failed" || !job) return Promise.resolve(null);
      return addNow(job.space, area, had.title, had.about);
    },
    stopIdea(area) {
      const job = store.job("adding", area);
      if (job) store.end(job);
    },
  };
}
