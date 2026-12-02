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
import { shortlist, type Drafting } from "../drafting";
import type { AreaId, SpaceId } from "../ids";
import { nearSpace } from "../models/models";
import type { ModelWork } from "../models/model-work";
import type { LearningRecord } from "../record/record";
import { UNSORTED } from "../record/replay";
import type { WorkStore } from "./jobs";

export interface Overview {
  /**
   * Writes the Space's big picture if it has none: drafts it, and saves it only if the Space still has none then (two
   * windows asking write one). It is part of making the Space, so it is started the moment a Space (or a Space's first
   * areas) is written, as the learner's own work (asked for): it runs with Prepare ahead off and finishes wherever
   * they go, but the Space never waits for it. Nothing is shown on the page and a failure is not reported: opening the
   * Space's page or its next Start asks again. Asked while one prepared ahead waits or runs, it makes that one the
   * learner's.
   */
  ensureOverview(space: SpaceId): Promise<void>;
  /**
   * The same, prepared ahead (opening the Space's page is the app's guess): not at all with Prepare ahead off, and
   * never ahead of the learner's.
   */
  prepareOverview(space: SpaceId): Promise<void>;
  /**
   * The Fast tier chooses among the pairs the core shortlisted between this Space and the others; asks nothing for no
   * pairs.
   */
  proposeBridges(record: LearningRecord, space: SpaceId, area: AreaId): Promise<void>;
}

/**
 * What the work beside the learner's is given: the model's settings, the drafts, the record, who hears it change, and
 * the Space on screen (null: none; without it, every Space counts as on screen).
 */
interface OverviewDeps {
  modelWork: ModelWork;
  drafting: Drafting;
  record(): LearningRecord | null;
  changed(): Promise<void>;
  shown?(): SpaceId | null;
}

export function createOverview(store: WorkStore, deps: OverviewDeps): Overview {
  const distance = (space: SpaceId) => nearSpace(space, deps);

  /**
   * The Space's big picture, drafted and written once: asked for (part of making the Space, a Start), or prepared ahead
   * (its page opened).
   */
  async function overview(spaceId: SpaceId, asked: boolean): Promise<void> {
    const record = deps.record();
    const under = store.job("overview", spaceId);
    if (under) {
      // Asked for while it is prepared ahead: it is the learner's now, as it is.
      if (asked && !under.asked) {
        under.asked = true;
        deps.modelWork.refresh();
      }
      return;
    }
    if (!record) return;
    const job = store.begin("overview", spaceId, spaceId, asked);
    try {
      // The job's own flag, asked again after the settings are read: a Start meanwhile made it the learner's, which
      // runs with Prepare ahead off.
      if (!job.asked && !(await deps.modelWork.settings()).prepareAhead && !job.asked) return;
      const space = record.space(spaceId);
      const state = await space.state();
      if (state.overview || state.areas.length === 0) return;
      const drafting = store.ask(job, () =>
        deps.drafting.overview(
          {
            space: state.title,
            areas: state.areas
              .filter((a) => a.id !== UNSORTED)
              .map((a) => ({ title: a.title, afterThis: a.afterThis, ideas: a.ideas.map((i) => i.title) })),
          },
          { asked: () => job.asked, distance: distance(spaceId) },
        ),
      );
      if (!drafting) return;
      const draft = await drafting.result;
      if (!store.live(job)) return;
      // Model Markdown, stored as it came: whatever renders it later must not render raw HTML or load remote images.
      // Inside the record's queue: if another window wrote one meanwhile, nothing is written. (Two windows starting at
      // the same moment both ask; one writes.)
      if (await space.teaching.setOverview(draft.markdown, draft.by, { ifMissing: true })) await deps.changed();
    } catch {
      // Not shown: nobody asked, and the next Start asks again.
    } finally {
      store.end(job);
    }
  }

  return {
    ensureOverview: (space) => overview(space, true),
    prepareOverview: (space) => overview(space, false),

    async proposeBridges(record, spaceId, areaId) {
      try {
        if (!(await deps.modelWork.settings()).prepareAhead) return;
        // One reading: this Space, the others and the bridges between them.
        const reading = await record.read();
        const current = await reading.state(spaceId);
        const others = await Promise.all(
          reading.spaces.filter((e) => e.status === "live" && e.id !== spaceId).map((e) => reading.state(e.id)),
        );
        if (!(await deps.modelWork.settings()).prepareAhead) return;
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
