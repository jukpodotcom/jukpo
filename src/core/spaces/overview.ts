/**
 * The work beside the learner's in Spaces, which no page waits for: a Space's big picture (its overview) and the
 * bridges proposed between an opened area's ideas and other Spaces' ideas.
 *
 * Hides that a big picture is one job per Space and written only if the Space still has none, and that bridges need
 * Prepare ahead and come only from the core's shortlist.
 *
 * Callers may rely on: neither throws or reports a failure; forgetting the Space ends its big picture's job.
 */
import { shortlist, type Drafting } from "../drafting";
import type { AreaId, SpaceId } from "../ids";
import { nearSpace, type Demand } from "../models/models";
import type { ModelWork } from "../models/model-work";
import type { LearningRecord } from "../record/record";
import { UNSORTED } from "../record/replay";
import type { WorkStore } from "./jobs";

export interface Overview {
  /**
   * Writes the Space's big picture if it has none, as the learner's own work: it runs with Prepare ahead off, and the
   * Space never waits for it. A failure is not reported; the Space's page or next Start asks again. Asked while one
   * prepared ahead runs, it makes that one the learner's.
   */
  ensureOverview(space: SpaceId): Promise<void>;
  /** The same, prepared ahead: not at all with Prepare ahead off, and never ahead of the learner's. */
  prepareOverview(space: SpaceId): Promise<void>;
  /** The Fast tier chooses among the shortlisted pairs between this Space and the others. */
  proposeBridges(record: LearningRecord, space: SpaceId, area: AreaId): Promise<void>;
}

interface OverviewDeps {
  modelWork: ModelWork;
  drafting: Drafting;
  record(): LearningRecord | null;
  changed(): Promise<void>;
  /** The Space on screen; without it, every Space counts as on screen. */
  shown?(): SpaceId | null;
}

export function createOverview(store: WorkStore, deps: OverviewDeps): Overview {
  const distance = (space: SpaceId) => nearSpace(space, deps);

  async function overview(spaceId: SpaceId, demand: Demand): Promise<void> {
    const record = deps.record();
    const under = store.job("overview", spaceId);
    if (under) {
      if (demand === "asked" && under.demand === "ahead") {
        under.demand = "asked";
        deps.modelWork.refresh();
      }
      return;
    }
    if (!record) return;
    const job = store.begin("overview", spaceId, spaceId, demand);
    try {
      // Read who it is for again after the settings: a Start meanwhile made it the learner's.
      const ahead = () => job.demand === "ahead";
      if (ahead() && !(await deps.modelWork.settings()).prepareAhead && ahead()) return;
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
          { demand: () => job.demand, distance: distance(spaceId) },
        ),
      );
      if (!drafting) return;
      const draft = await drafting.result;
      if (!store.live(job)) return;
      // Model Markdown, stored as it came: whatever renders it must not render raw HTML or load remote images.
      // `ifMissing` is checked inside the record's queue, so two windows asking write one.
      if (await space.teaching.setOverview(draft.markdown, draft.by, { ifMissing: true })) await deps.changed();
    } catch {
      // Not shown: nobody asked, and the next Start asks again.
    } finally {
      store.end(job);
    }
  }

  return {
    ensureOverview: (space) => overview(space, "asked"),
    prepareOverview: (space) => overview(space, "ahead"),

    async proposeBridges(record, spaceId, areaId) {
      try {
        if (!(await deps.modelWork.settings()).prepareAhead) return;
        const reading = await record.read();
        const current = await reading.state(spaceId);
        const others = await Promise.all(
          reading.spaces.filter((e) => e.status === "live" && e.id !== spaceId).map((e) => reading.state(e.id)),
        );
        if (!(await deps.modelWork.settings()).prepareAhead) return;
        const pairs = shortlist(current, areaId, others, await reading.bridges());
        const drafts = await deps.drafting.bridges(pairs, { demand: () => "ahead", distance: distance(spaceId) })
          .result;
        for (const d of drafts) await record.addBridge([d.ends[0].id, d.ends[1].id], d.sentence, "model");
        if (drafts.length > 0) await deps.changed();
      } catch {
        // Not shown, and not retried: the learner can still make a bridge by hand.
      }
    },
  };
}
