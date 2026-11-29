/**
 * The work done beside the learner's in Spaces, which no page waits for: a Space's big picture (its overview),
 * written once the Space has areas, and the bridges proposed between an area's ideas, once it is open, and other
 * Spaces' ideas.
 *
 * Hides: that a big picture is one job per Space (an ask while one prepared ahead waits or runs makes that one the
 * learner's), that it is written only if the Space still has none then, that bridges are proposed only with Prepare
 * ahead on and only from the pairs the core shortlisted, and how near each is to the learner (in the Space on screen,
 * or elsewhere), which orders it among the model's work.
 *
 * What a caller may rely on: neither throws or reports a failure (nobody waits for them); forgetting the Space ends
 * its big picture's job.
 */
import { shortlist } from "../drafting";
import type { AreaId, SpaceId } from "../ids";
import { NEAR } from "../models/models";
import type { LearningRecord } from "../record/record";
import { UNSORTED } from "../record/replay";
import type { WorkStore } from "./jobs";
import type { SpaceWorkApi, WorkDeps } from "./spaces";

export interface Overview extends Pick<SpaceWorkApi, "ensureOverview"> {
  /** The Fast tier chooses among the pairs the core shortlisted between this Space and the others; asks nothing for no pairs. */
  proposeBridges(record: LearningRecord, space: SpaceId, area: AreaId): Promise<void>;
}

export function createOverview(store: WorkStore, deps: WorkDeps): Overview {
  /** How near a Space's work is: in the Space on screen, or elsewhere. */
  const distance = (space: SpaceId) => () => (!deps.shown || deps.shown() === space ? NEAR.space : NEAR.elsewhere);

  return {
    /** The Space's big picture, drafted and written once: asked for (part of making the Space, a Start), or prepared ahead (`ahead`: its page opened). */
    async ensureOverview(spaceId, ahead = false) {
      const record = deps.record();
      const under = store.job("overview", spaceId);
      if (under) {
        // Asked for while it is prepared ahead: it is the learner's now, as it is.
        if (!ahead && !under.asked) {
          under.asked = true;
          deps.models.refreshWork();
        }
        return;
      }
      if (!record) return;
      const job = store.begin("overview", spaceId, spaceId, !ahead);
      try {
        if (ahead && !(await deps.models.workSettings()).prepareAhead) return;
        const space = record.space(spaceId);
        const state = await space.state();
        if (state.overview || state.areas.length === 0 || !store.live(job)) return;
        const drafting = deps.drafting.overview({ space: state.title, areas: state.areas.filter((a) => a.id !== UNSORTED).map((a) => ({ title: a.title, afterThis: a.afterThis, ideas: a.ideas.map((i) => i.title) })) }, { asked: () => job.asked, distance: distance(spaceId) });
        job.stop = drafting.stop;
        const draft = await drafting.result;
        if (!store.live(job)) return;
        // Model Markdown, stored as it came: whatever renders it later must not render raw HTML or load remote images.
        // Inside the record's queue: if another window wrote one meanwhile, nothing is written. (Two windows starting at the same moment both ask; one writes.)
        if (await space.setOverview(draft.markdown, draft.by, { ifMissing: true })) await deps.changed();
      } catch {
        // Not shown: nobody asked, and the next Start asks again.
      } finally {
        store.end(job);
      }
    },

    async proposeBridges(record, spaceId, areaId) {
      try {
        if (!(await deps.models.workSettings()).prepareAhead) return;
        // One reading: this Space, the others and the bridges between them.
        const reading = await record.read();
        const current = await reading.state(spaceId);
        const others = await Promise.all(reading.spaces.filter((e) => e.status === "live" && e.id !== spaceId).map((e) => reading.state(e.id)));
        if (!(await deps.models.workSettings()).prepareAhead) return;
        const pairs = shortlist(current, areaId, others, await reading.bridges());
        const drafts = await deps.drafting.bridges(pairs, { asked: () => false, distance: distance(spaceId) }).result;
        for (const d of drafts) await record.addBridge([d.ends[0].id, d.ends[1].id], d.sentence, "model");
        if (drafts.length > 0) await deps.changed();
      } catch {
        // Not shown, and not retried: the learner can still make a bridge by hand.
      }
    },
  };
}
