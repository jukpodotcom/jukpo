/**
 * The Spaces' model work the learner waits on (making a Space, opening an area, adding an area or idea), as one store
 * of work in progress that the workspace holds and the UI draws. This module is its face; each workflow has its own
 * module and takes only what it needs of `WorkDeps`.
 *
 * Hides that a draft is never the record: a Space, an area's ideas or an added idea is written only after the whole
 * reply has been validated, so a stopped or failed draft writes nothing.
 *
 * Callers may rely on: no method throws; a failure is in the state (`error`, with the model's code so the UI can link
 * to Settings when no model is chosen) and the record is as it was; `stop` is safe at any moment; an area has at most
 * one job at a time, and at most one idea is added at a time.
 */
import type { Drafting } from "../drafting";
import type { AreaId, SpaceId } from "../ids";
import type { RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { ModelSettings } from "../models/model-settings";
import type { ModelWork } from "../models/model-work";
import { createAdding, type Adding } from "./adding";
import { createAreaWork, type AreaWork } from "./area-work";
import { createWorkStore, type SpaceWork } from "./jobs";
import { createNames, type Names } from "./names";
import { createNewSpace, NO_NEW_SPACE, type NewSpaceWork } from "./new-space";
import { createOverview, type Overview } from "./overview";

export interface SpaceWorkApi
  extends NewSpaceWork, AreaWork, Adding, Names, Pick<Overview, "ensureOverview" | "prepareOverview"> {
  state(): SpaceWork;
  dismissNotice(): void;
  /** The Space is gone (deleted here or by sync): its jobs end and nothing they were doing is written. */
  forgetSpace(space: SpaceId): void;
  /** Called after any change to `state()`, so a streamed chunk redraws only what shows it. */
  subscribe(listener: () => void): () => void;
}

export interface WorkDeps {
  modelSettings: ModelSettings;
  modelWork: ModelWork;
  drafting: Drafting;
  record(): LearningRecord | null;
  random: RandomPort;
  changed(): Promise<void>;
  /** An area's ideas were written, so its lessons can be written ahead. Must not throw. */
  areaWritten?(space: SpaceId, area: AreaId): void;
  /** The Space on screen. Without it, every Space's automatic work counts as on screen. */
  shown?(): SpaceId | null;
}

export function createSpaceWork(deps: WorkDeps): SpaceWorkApi {
  const store = createWorkStore({
    newSpace: NO_NEW_SPACE,
    notice: null,
    opening: {},
    areaDrafts: {},
    adding: {},
    tidied: {},
  });
  const overview = createOverview(store, deps);
  return {
    state: store.state,
    subscribe: store.subscribe,
    forgetSpace: store.forget,
    dismissNotice: () => store.set({ notice: null }),
    ensureOverview: overview.ensureOverview,
    prepareOverview: overview.prepareOverview,
    ...createNewSpace(store, deps, overview.ensureOverview),
    ...createAreaWork(store, deps, overview),
    ...createAdding(store, deps),
    ...createNames(store, deps),
  };
}
