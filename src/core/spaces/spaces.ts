/**
 * The spaces/ folder owns the Spaces as the learner arranges them: making a
 * Space and drafting its areas and ideas (this module, the face of new-space,
 * area-work, adding, names and overview, whose work in progress is kept in
 * jobs), splits and merges (splits), finding a Space, area or idea (search) and
 * how each Space's page was left (space-view). How a Space looks is look/'s,
 * which drafting shares.
 *
 * What the learner does inside Spaces that takes a model and a moment: making a
 * Space from a line (the New space page, which sketches the Space and saves it
 * itself), opening an area (its ideas are drafted), drafting the areas of a Space
 * that has none, adding an area of their own (written at once, then opened as any
 * area is) or an idea of their own (its key points drafted, then written whole),
 * and the bridges proposed once an area is open. One store of "work in progress"
 * that the workspace holds and the UI draws: this module is its face, composed of
 * the workflows' own (each a module that says its methods and takes only what it
 * needs of `WorkDeps`) over the state jobs keeps.
 *
 * Hides: that a draft is never the record (the title, icon, contexts and areas of a new
 * Space are written, in one change, only after the whole reply has been
 * validated; an area's ideas are written only after the whole reply has been
 * validated, and only if the area is still empty), that the record
 * is written as a run of events in a fixed order (the Space, then its areas;
 * an idea, then its key points, then what it builds on), that a stopped or
 * failed draft writes nothing, and that bridges are proposed afterwards
 * without the learner waiting or being told if the model cannot (nobody asked
 * for them), and that the moment an area's ideas are written is told
 * (`areaWritten`), so the lessons the learner meets first can be written ahead.
 *
 * What a caller may rely on: no method throws; a failure is in the state
 * (`error`, with the model's code so the UI can link to Settings › Model when
 * no model is chosen) and the record is as it was; `stop` is safe at any
 * moment; one area has at most one job at a time (opening it again while it
 * drafts does nothing; opening it after a failure is Retry), and at most one idea
 * being added (adding another while one drafts does nothing).
 *
 * How a name the learner types is tidied, and kept, is names'.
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
  /**
   * The Space is gone (deleted here or by sync): its areas' drafts are ended and their jobs dropped, and nothing they
   * were doing is written.
   */
  forgetSpace(space: SpaceId): void;
  /**
   * Called after any change to `state()`: the window's work has its own subscription, so a streamed chunk redraws only
   * what shows it.
   */
  subscribe(listener: () => void): () => void;
}

/** What the Spaces' work is given; each workflow takes only its part. */
export interface WorkDeps {
  modelSettings: ModelSettings;
  modelWork: ModelWork;
  drafting: Drafting;
  record(): LearningRecord | null;
  /** For the colour of a Space the model gave none. */
  random: RandomPort;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
  /**
   * An area's ideas were written: the learner will open one of them next (its lessons can be written ahead). Must not
   * throw.
   */
  areaWritten?(space: SpaceId, area: AreaId): void;
  /** The Space on screen (null: none). Without it, every Space's automatic work counts as on screen. */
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
