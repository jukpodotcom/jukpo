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
 * that the workspace holds and the UI draws: this module is its face (the state,
 * the methods and what they are given), each workflow a module of its own.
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
import type { Drafting, IdeaDraft, SpaceQuestion } from "../drafting";
import type { AreaId, IdeaId, SpaceId } from "../ids";
import type { RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { Models } from "../models/models";
import type { WorkError } from "../learner-message";
import type { By } from "../types";
import { createAdding } from "./adding";
import { createAreaWork } from "./area-work";
import { createWorkStore } from "./jobs";
import { createNames } from "./names";
import { createNewSpace, NO_NEW_SPACE } from "./new-space";
import { createOverview } from "./overview";

/** One area of a Space being made: what the model has drafted. */
export interface DraftArea {
  /** Stable while it is shown, so a streamed list keeps its places on screen. */
  readonly key: string;
  readonly title: string;
  readonly afterThis: string;
  readonly by: By;
}

/**
 * The New space page. `stage`: "write" (the composer), "ask" (the line named a whole discipline: `question`
 * offers focused Spaces to start with), "sketch" (the model is working, then the Space
 * is saved: `phase` says which), or "failed" (why, and Try again or change the words). `open` is
 * whether the page is shown: leaving it while the Space is being made does not stop the work.
 */
export interface NewSpaceState {
  readonly open: boolean;
  readonly goal: string;
  readonly stage: "write" | "ask" | "sketch" | "failed";
  /** At stage "ask": what to ask and the choices; `goal` is the learner's line it is about. */
  readonly question: SpaceQuestion | null;
  /** While sketching: "drafting" (the model is writing) or "saving" (it is being written to the record). */
  readonly phase: "idle" | "drafting" | "saving";
  /** What has arrived so far (the title once it has begun, the areas that have begun, the icon at the end). */
  readonly title: string;
  readonly icon: string | null;
  readonly areas: readonly DraftArea[];
  readonly error: WorkError | null;
  /** Whether a Standard model is chosen: null until asked. */
  readonly hasModel: boolean | null;
  /** What the model has thought so far while it drafts, if the learner allows it (never kept; gone with the draft). */
  readonly thoughts?: string;
}

/** The areas of a Space that has none being drafted: what has arrived, or why it stopped. */
interface AreaDraftState {
  readonly phase: "drafting" | "writing" | "failed";
  readonly areas: readonly DraftArea[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

/** An area being opened: what has been drafted so far, or why it stopped. */
interface OpeningState {
  readonly phase: "queued" | "drafting" | "writing" | "failed";
  readonly ideas: readonly IdeaDraft[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

/** An idea the learner is adding to an area: their words, the key points drafted so far, or why it stopped. */
interface AddingState {
  readonly phase: "drafting" | "writing" | "failed";
  /** The learner's name for the idea and their line on it, as they will be kept and as Try again sends them. */
  readonly title: string;
  readonly about: string;
  readonly keyPoints: readonly string[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

/** An added area's or idea's name the reply tidied: what was saved, and the learner's own, which `keepName` puts back. */
interface Tidied {
  readonly space: SpaceId;
  readonly saved: string;
  readonly learner: string;
  /** Why the learner's own could not be put back (the Space has another of that name now). */
  readonly problem?: string;
}

export interface SpaceWork {
  readonly newSpace: NewSpaceState;
  /** Something to tell once about work that finished without writing (an area opened somewhere else meanwhile); cleared by `dismissNotice`. */
  readonly notice: string | null;
  /** Areas being opened, by id. An area not here is not being opened. */
  readonly opening: Readonly<Record<string, OpeningState>>;
  /** Spaces whose areas are being drafted, by id. */
  readonly areaDrafts: Readonly<Record<string, AreaDraftState>>;
  /** Ideas being added, by the id of their area. */
  readonly adding: Readonly<Record<string, AddingState>>;
  /** Added areas and ideas whose name the reply tidied, by their id, until kept or put away. */
  readonly tidied: Readonly<Record<string, Tidied>>;
}

export interface SpaceWorkApi {
  state(): SpaceWork;
  /** The New space page: opens on the composer, empty, and asks whether a model is chosen; while a Space is being sketched it shows that sketch again instead. */
  openNewSpace(): void;
  /** Leaves the page. A Space being sketched goes on being made (it appears in the sidebar when it is ready); a page not yet started is thrown away. */
  closeNewSpace(): void;
  setGoal(goal: string): void;
  /** Sketches a Space from the goal (title, icon, areas) and saves it: resolves to the new Space and whether the page was still shown, or null if it could not be made (the state says why). */
  startNewSpace(): Promise<{ id: SpaceId; here: boolean } | null>;
  /**
   * Answers the question the page is asking, with one new request that keeps the learner's line as context: a choice (by its place in
   * the list), "keep" (the broad line mapped as it is), or other words. Like `startNewSpace` in what it returns; none of the three asks again.
   */
  answerQuestion(answer: { choice: number } | { keep: true } | { words: string }): Promise<{ id: SpaceId; here: boolean } | null>;
  /** Ends the model's work and goes back to the composer with the words as they were; nothing is written. */
  stopDrafting(): void;
  /** From the failure page, back to the composer. */
  changeWords(): void;

  /**
   * Writes the Space's big picture if it has none: drafts it, and saves it only if the Space still has none then (two windows asking
   * write one). It is part of making the Space, so it is started the moment a Space (or a Space's first areas) is written, as the
   * learner's own work (asked for): it runs with Prepare ahead off and finishes wherever they go, but the Space never waits for it.
   * Nothing is shown on the page and a failure is not reported: opening the Space's page or its next Start asks again. Opening the
   * page is the app's guess, so it asks `ahead` (prepared ahead: not at all with Prepare ahead off); an ask that comes while one
   * prepared ahead waits or runs makes it the learner's.
   */
  ensureOverview(space: SpaceId, ahead?: boolean): Promise<void>;
  /** Drafts the areas of a Space that has none, from its title, and writes them. */
  draftAreas(space: SpaceId): Promise<void>;
  stopAreaDraft(space: SpaceId): void;
  /** Drafts the ideas of an area and writes them. Does nothing if the area is being opened or already has ideas. */
  openArea(space: SpaceId, area: AreaId): Promise<void>;
  /** Ends an area's draft; nothing is written. */
  stopOpening(area: AreaId): void;
  /**
   * Adds the learner's own area, after the last, with what it should cover, and opens it (its ideas are drafted as for any
   * area, with the same Stop, failure and Try again). Answers the new area, or why nothing was written (the name, or the save).
   */
  addArea(space: SpaceId, words: { title: string; covers: string }): Promise<{ area: AreaId } | { problem: string }>;
  /**
   * Adds the learner's own idea to an opened area: the model drafts its key points within the Space and the area, and the
   * idea is written, last in the area, only once the whole draft has passed (a New idea, named by the learner, its key points
   * by the model). Answers the new idea, or null if nothing was written (the state says why). Does nothing while the area
   * has an idea being added, or for a name `newIdeaProblem` refuses.
   */
  addIdea(space: SpaceId, area: AreaId, words: { title: string; about: string }): Promise<IdeaId | null>;
  /** Try again, after an added idea failed, with the learner's words as they were. */
  retryIdea(area: AreaId): Promise<IdeaId | null>;
  /** Ends an added idea's draft (nothing is written), or puts a failure away. */
  stopIdea(area: AreaId): void;
  /** Puts the learner's own name back on an area or idea whose name was tidied (a rename, theirs), unless the Space has another of that name now (`tidied` says so). */
  keepName(id: AreaId | IdeaId): Promise<void>;
  /** Puts a tidied name's notice away; the tidied name stays. */
  dismissTidied(id: AreaId | IdeaId): void;
  dismissNotice(): void;
  /** The Space is gone (deleted here or by sync): its areas' drafts are ended and their jobs dropped, and nothing they were doing is written. */
  forgetSpace(space: SpaceId): void;
  /** Called after any change to `state()`: the window's work has its own subscription, so a streamed chunk redraws only what shows it. */
  subscribe(listener: () => void): () => void;
}

/** What the Spaces' work is given. */
export interface WorkDeps {
  models: Models;
  drafting: Drafting;
  record(): LearningRecord | null;
  /** For the colour of a Space the model gave none. */
  random: RandomPort;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
  /** An area's ideas were written: the learner will open one of them next (its lessons can be written ahead). Must not throw. */
  areaWritten?(space: SpaceId, area: AreaId): void;
  /** The Space on screen (null: none). Without it, every Space's automatic work counts as on screen. */
  shown?(): SpaceId | null;
}

export function createSpaceWork(deps: WorkDeps): SpaceWorkApi {
  const store = createWorkStore({ newSpace: NO_NEW_SPACE, notice: null, opening: {}, areaDrafts: {}, adding: {}, tidied: {} });
  const overview = createOverview(store, deps);
  return {
    state: store.state,
    subscribe: store.subscribe,
    forgetSpace: store.forget,
    dismissNotice: () => store.set({ notice: null }),
    ensureOverview: overview.ensureOverview,
    ...createNewSpace(store, deps, overview.ensureOverview),
    ...createAreaWork(store, deps, overview),
    ...createAdding(store, deps),
    ...createNames(store, deps),
  };
}
