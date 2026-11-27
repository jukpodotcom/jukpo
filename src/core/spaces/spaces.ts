/**
 * The spaces/ folder owns the Spaces as the learner arranges them: making a
 * Space and drafting its areas and ideas (this module), splits and merges
 * (splits), finding a Space, area or idea (search) and how each Space's page
 * was left (space-view). How a Space looks is look/'s, which drafting shares.
 *
 * What the learner does inside Spaces that takes a model and a moment: making a
 * Space from a line (the New space page, which sketches the Space and saves it
 * itself), opening an area (its ideas are drafted), drafting the areas of a Space
 * that has none, adding an area of their own (written at once, then opened as any
 * area is) or an idea of their own (its key points drafted, then written whole),
 * and the bridges proposed once an area is open. One store of "work in progress"
 * that the workspace holds and the UI draws.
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
 * A name the learner types is tidied by the reply that drafts it (spelling, capitals and spacing only;
 * drafting/tidy.ts): an added idea is written under the tidied name, an added area takes it in the change that
 * writes its ideas. A tidied name the Space already has is a duplicate: an idea is refused, as for the learner's own
 * name, and an area (already written) keeps the learner's. When the name changed, `tidied` says so until the learner
 * keeps their own (`keepName`, a rename back) or puts it away; it is this window's, never written.
 */
import type { Drafting, IdeaDraft, SpaceQuestion } from "../drafting";
import { MAX_AREA_LINE, MAX_IDEA_LINE, MAX_IDEA_NAME, MAX_TITLE, SANE_IDEAS, shortlist } from "../drafting";
import { line, sameKey, sentence } from "../drafting/text";
import { isId, type AreaId, type IdeaId, type SpaceId } from "../ids";
import type { ModelErrorCode, RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import { RecordError } from "../record/context";
import { newSpaceColour, whenIconsLoaded } from "../look/style";
import { colourOfHue } from "../record/colour";
import { ModelError, NEAR, toModelError, type Models } from "../models/models";
import type { By } from "../types";

export interface WorkError {
  readonly code: ModelErrorCode | "RECORD";
  readonly message: string;
}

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
export interface AreaDraftState {
  readonly phase: "drafting" | "writing" | "failed";
  readonly areas: readonly DraftArea[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

/** An area being opened: what has been drafted so far, or why it stopped. */
export interface OpeningState {
  readonly phase: "queued" | "drafting" | "writing" | "failed";
  readonly ideas: readonly IdeaDraft[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

/** An idea the learner is adding to an area: their words, the key points drafted so far, or why it stopped. */
export interface AddingState {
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
export interface Tidied {
  readonly space: SpaceId;
  readonly saved: string;
  readonly learner: string;
  /** Why the learner's own could not be put back (the Space has another of that name now). */
  readonly problem?: string;
}

/** The most a learner's name and line for an added area or idea keep: the same as a drafted one's. */
export const ADD_LIMITS = { area: { name: MAX_TITLE, line: MAX_AREA_LINE }, idea: { name: MAX_IDEA_NAME, line: MAX_IDEA_LINE } } as const;

/** Why a name cannot be an added area's (none: it can), besides the area `self` itself. Names are told apart ignoring case and spacing, as drafts are. */
export function newAreaProblem(state: SpaceState, title: string, self?: AreaId): string | null {
  const name = line(title, ADD_LIMITS.area.name);
  if (name === "") return "Give the area a name.";
  const same = state.areas.find((a) => a.id !== "unsorted" && a.id !== self && sameKey(a.title) === sameKey(name));
  return same ? `This Space already has an area called “${same.title}”.` : null;
}

/** Why a name cannot be an added idea's, besides the idea `self` itself: an idea's name is unique in its Space (what builds on what is said by name). */
export function newIdeaProblem(state: SpaceState, title: string, self?: IdeaId): string | null {
  const name = line(title, ADD_LIMITS.idea.name);
  if (name === "") return "Give the idea a name.";
  const same = state.areas.flatMap((a) => a.ideas).find((i) => i.id !== self && sameKey(i.title) === sameKey(name));
  return same ? `This Space already has an idea called “${same.title}”.` : null;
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

const NONE: NewSpaceState = { open: false, goal: "", stage: "write", phase: "idle", title: "", icon: null, areas: [], error: null, hasModel: null, question: null };

const errorOf = (e: unknown): WorkError => {
  const m = toModelError(e);
  return { code: m.code, message: m.message };
};

/** A failure to write, in words for the learner: never a record message (it names ids) or a system one (it names paths). */
const saveError = (e: unknown): WorkError => ({
  code: "RECORD",
  message:
    e instanceof RecordError && e.code === "not-found"
      ? "That Space or area is no longer there, so nothing was saved."
      : e instanceof RecordError && e.code === "read-only"
        ? "This Space cannot be changed now (it may have been deleted, split or merged away, or made by a newer Jukpo), so nothing was saved."
        : "Something went wrong while saving, so nothing was changed. Try again.",
});

export function createSpaceWork(deps: WorkDeps): SpaceWorkApi {
  let state: SpaceWork = { newSpace: NONE, notice: null, opening: {}, areaDrafts: {}, adding: {}, tidied: {} };
  let drafting: { stop(): void } | null = null;
  /** The lines that have been asked about: a line is asked about once, so a second go at it is mapped. */
  const asked = new Set<string>();
  /** What the sketch in hand was asked with, so Try again repeats it and does not ask afresh. */
  let last: { goal: string; from: string | undefined; mayAsk: boolean } | null = null;
  /** The generation of the dialog: a reply that comes after it was closed or drafted again is ignored. */
  let epoch = 0;
  const stops = new Map<string, () => void>();
  const listeners = new Set<() => void>();
  /** Which Space each area being opened is in, the line each Space's areas wait in, and how many of its areas are running or waiting. */
  const owners = new Map<string, SpaceId>();
  const queue = new Map<SpaceId, Promise<void>>();
  const running = new Map<SpaceId, number>();
  /** Areas whose job was ended by the learner or by their Space going: nothing they were doing may write or report. */
  const dropped = new Set<string>();
  const areaStops = new Map<string, () => void>();
  /** The Spaces whose big picture this window is drafting. */
  /** A big picture being written, by Space: what ends it if the Space goes. */
  const writingOverview = new Map<SpaceId, { stopped: boolean; stop: () => void; asked: boolean }>();
  /**
   * Ideas being added: which Space each area is in, what ends each draft, and each area's generation. Only the draft of the
   * area's current generation may change its state or write; ending one (Stop, Cancel, its Space going) moves the generation
   * on, so an ended draft that settles later, even after a new Add, does nothing.
   */
  const addOwners = new Map<string, SpaceId>();
  /** Areas the learner has just added, not yet opened: their draft asks for the name tidied. */
  const named = new Set<string>();
  const tidy = (id: string, next: Tidied | null) => {
    const { [id]: _gone, ...rest } = state.tidied;
    void _gone;
    set({ tidied: next ? { ...rest, [id]: next } : rest });
  };
  const addStops = new Map<string, () => void>();
  const addGen = new Map<string, number>();
  const endAdding = (area: string) => {
    addGen.set(area, (addGen.get(area) ?? 0) + 1);
    addStops.get(area)?.();
    addStops.delete(area);
    if (state.adding[area]) addJob(area, null);
  };
  const addJob = (area: string, next: AddingState | null) => {
    const { [area]: _gone, ...rest } = state.adding;
    void _gone;
    set({ adding: next ? { ...rest, [area]: next } : rest });
  };
  const draftJob = (space: string, next: AreaDraftState | null) => {
    const { [space]: _gone, ...rest } = state.areaDrafts;
    void _gone;
    set({ areaDrafts: next ? { ...rest, [space]: next } : rest });
  };

  const set = (change: Partial<SpaceWork>) => {
    state = { ...state, ...change };
    for (const l of listeners) l();
  };
  const form = (change: Partial<NewSpaceState>) => set({ newSpace: { ...state.newSpace, ...change } });
  const job = (area: string, next: OpeningState | null) => {
    const { [area]: _gone, ...rest } = state.opening;
    void _gone;
    set({ opening: next ? { ...rest, [area]: next } : rest });
  };

  async function checkModel(): Promise<void> {
    const mine = epoch;
    const has = await deps.models.tiers().then((t) => t.standard !== null, () => false);
    if (mine === epoch && state.newSpace.open) form({ hasModel: has });
  }

  /** One request for a Space, and what the page shows meanwhile; the page asks a question, or the Space is saved. */
  async function make(req: { goal: string; from: string | undefined; mayAsk: boolean }): Promise<{ id: SpaceId; here: boolean } | null> {
    const { goal } = req;
    const record = deps.record();
    if (goal === "" || state.newSpace.stage === "sketch" || !record) return null;
    last = req;
    const mine = ++epoch;
    const areasOf = (list: readonly { title: string; afterThis: string }[]) => list.map((a, i) => ({ key: `d${mine}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" as const }));
    form({ stage: "sketch", phase: "drafting", question: null, title: "", icon: null, areas: [], error: null, thoughts: "" });
    // The icon shortlist is made from the catalogue: have it before the request is made.
    // Without the catalogue the shortlist is empty and the model chooses an icon unaided.
    await whenIconsLoaded().catch(() => undefined);
    if (mine !== epoch) return null;
    const draft = deps.drafting.spaceOrAsk(goal, { ...(req.from !== undefined ? { from: req.from } : {}), mayAsk: req.mayAsk }, (partial) => {
      if (mine === epoch) form({ title: partial.title, areas: areasOf(partial.areas) });
    }, (thoughts) => {
      if (mine === epoch) form({ thoughts });
    });
    drafting = draft;
    try {
      const reply = await draft.result;
      if (mine !== epoch) return null;
      drafting = null;
      if (reply.kind === "ask") {
        // A line is asked about once: the same line again is mapped.
        asked.add(sameKey(goal));
        form({ stage: "ask", phase: "idle", question: reply.ask, title: "", icon: null, areas: [], error: null, hasModel: true });
        return null;
      }
      const done = reply.draft;
      form({ phase: "saving", title: done.title, icon: done.icon, areas: areasOf(done.areas), hasModel: true });
      // One change writes the Space, its icon and its areas.
      // The model's hue, or else one of the least used by the learner's live Spaces: the colour is written with the Space.
      const colour = done.hue !== null ? colourOfHue(done.hue) : newSpaceColour((await record.spaces()).filter((e) => e.status === "live").map((e) => e.colour), deps.random);
      const id = await record.createSpace({ title: done.title, colour, ...(done.icon ? { icon: done.icon } : {}), contexts: done.contexts, areas: done.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })) });
      if (mine !== epoch) return { id, here: false };
      const here = state.newSpace.open;
      epoch++;
      set({ newSpace: NONE });
      await deps.changed();
      void ensureOverview(id);
      return { id, here };
    } catch (e) {
      if (mine !== epoch) return null;
      drafting = null;
      const error = e instanceof ModelError ? errorOf(e) : saveError(e);
      // A stop is the learner's: back to the composer, the words as they were. Anything else is told.
      if (error.code === "STOPPED") form({ stage: "write", phase: "idle", question: null, title: "", icon: null, areas: [], error: null });
      else form({ stage: "failed", phase: "idle", error, ...(error.code === "NO_MODEL" ? { hasModel: false } : {}) });
      return null;
    }
  }

  /** Areas of one Space are opened one at a time (see `openNow`); an area being opened, or opened, is left alone. */
  function openArea(spaceId: SpaceId, areaId: AreaId): Promise<void> {
    const record = deps.record();
    const had = state.opening[areaId];
    if (!record || (had && had.phase !== "failed")) return Promise.resolve();
    owners.set(areaId, spaceId);
    dropped.delete(areaId);
    // Areas of one Space are opened one at a time, so each sees the ideas the one before wrote (they are the `known` it may build on).
    const busy = (running.get(spaceId) ?? 0) > 0;
    running.set(spaceId, (running.get(spaceId) ?? 0) + 1);
    job(areaId, { phase: busy ? "queued" : "drafting", ideas: [], error: null });
    const turn = (queue.get(spaceId) ?? Promise.resolve()).then(() => (dropped.has(areaId) ? undefined : openNow(record, spaceId, areaId)));
    const settled = turn.catch(() => undefined).finally(() => running.set(spaceId, (running.get(spaceId) ?? 1) - 1));
    queue.set(spaceId, settled);
    return settled;
  }

  return {
    state: () => state,

    openNewSpace() {
      // A Space being sketched is never thrown away by asking for another: the page comes back to it (one at a time).
      if (state.newSpace.stage === "sketch" || state.newSpace.stage === "ask") return form({ open: true });
      drafting?.stop();
      epoch++;
      set({ newSpace: { ...NONE, open: true } });
      void checkModel();
    },
    closeNewSpace() {
      const f = state.newSpace;
      if (f.stage === "sketch" || f.stage === "ask") return form({ open: false }); // the Space goes on being made, and a question waits
      drafting?.stop();
      drafting = null;
      epoch++;
      set({ newSpace: NONE });
    },
    setGoal(goal) {
      last = null;
      form({ goal });
    },

    startNewSpace: () => {
      const f = state.newSpace;
      // Try again repeats the request that failed; a line is asked about once.
      const again = f.stage === "failed" ? last : null;
      const goal = f.goal.trim();
      return make(again ?? { goal, from: undefined, mayAsk: !asked.has(sameKey(goal)) });
    },
    answerQuestion(answer) {
      const f = state.newSpace;
      if (f.stage !== "ask" || !f.question) return Promise.resolve(null);
      if ("choice" in answer) {
        const picked = f.question.choices[answer.choice];
        return picked === undefined ? Promise.resolve(null) : make({ goal: picked, from: f.goal.trim(), mayAsk: false });
      }
      if ("keep" in answer) return make({ goal: f.goal.trim(), from: undefined, mayAsk: false });
      const words = answer.words.trim();
      return words === "" ? Promise.resolve(null) : make({ goal: words, from: f.goal.trim(), mayAsk: false });
    },
    stopDrafting() {
      if (drafting) return drafting.stop();
      // Still waiting for the icon names, before the draft was asked for: back to the composer, and the draft never starts.
      if (state.newSpace.stage === "sketch" && state.newSpace.phase === "drafting") {
        epoch++;
        form({ stage: "write", phase: "idle", question: null, title: "", icon: null, areas: [], error: null });
      }
    },
    changeWords() {
      form({ stage: "write", phase: "idle", question: null, title: "", icon: null, areas: [], error: null });
    },

    async draftAreas(spaceId) {
      const record = deps.record();
      if (!record || state.areaDrafts[spaceId]) return;
      const space = record.space(spaceId);
      let thoughts = "";
      const drafted = (areas: readonly DraftArea[]): AreaDraftState => ({ phase: "drafting", areas, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
      draftJob(spaceId, drafted([]));
      const areasOf = (list: readonly { title: string; afterThis: string }[]) => list.map((a, i) => ({ key: `r${spaceId}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" as const }));
      try {
        const title = (await space.state()).title;
        const draft = deps.drafting.space(title, (partial) => {
          if (state.areaDrafts[spaceId]?.phase === "drafting") draftJob(spaceId, drafted(areasOf(partial.areas)));
        }, (said) => {
          thoughts = said;
          const now = state.areaDrafts[spaceId];
          if (now?.phase === "drafting") draftJob(spaceId, drafted(now.areas));
        });
        areaStops.set(spaceId, draft.stop);
        const done = await draft.result.finally(() => areaStops.delete(spaceId));
        if (!state.areaDrafts[spaceId]) return; // ended by the learner or by the Space going
        draftJob(spaceId, { phase: "writing", areas: areasOf(done.areas), error: null });
        // One change, written only if the Space still has no areas (another window may have given it some while this drafted).
        const written = await space.addAreas(done.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })), { ifEmpty: true, contexts: done.contexts });
        if (!written) {
          draftJob(spaceId, null);
          return void (await deps.changed()); // the page already shows what is true
        }
        draftJob(spaceId, null);
        await deps.changed();
        void ensureOverview(spaceId);
      } catch (e) {
        const error = e instanceof ModelError ? errorOf(e) : saveError(e);
        if (error.code === "STOPPED" || !state.areaDrafts[spaceId]) draftJob(spaceId, null);
        else draftJob(spaceId, { phase: "failed", areas: [], error });
      }
    },
    ensureOverview,
    stopAreaDraft(spaceId) {
      const stop = areaStops.get(spaceId);
      if (stop) stop();
      else draftJob(spaceId, null);
    },

    openArea,
    stopOpening(area) {
      // One that has not started is taken out of the line; one that is drafting is ended.
      if (state.opening[area]?.phase === "queued") {
        dropped.add(area);
        job(area, null);
      } else if (state.opening[area]?.phase === "failed") job(area, null); // a failure is put away
      else if (stops.has(area)) stops.get(area)!();
      else if (state.opening[area]?.phase === "drafting") {
        // Shown as drafting (so Stop is on screen) but the model has not been asked yet: the turn is still reading the Space. It is dropped, and `openNow` asks nothing and writes nothing.
        dropped.add(area);
        job(area, null);
      }
    },
    async addArea(spaceId, words) {
      const record = deps.record();
      if (!record) return { problem: saveError(null).message };
      const title = line(words.title, ADD_LIMITS.area.name);
      try {
        const space = record.space(spaceId);
        const problem = newAreaProblem(await space.state(), title);
        if (problem) return { problem };
        const area = await space.addArea({ title, afterThis: sentence(words.covers, ADD_LIMITS.area.line), by: "learner" });
        named.add(area);
        // Opened at once, as the learner's "Open" would: the row shows its draft the moment it appears.
        void openArea(spaceId, area);
        await deps.changed();
        return { area };
      } catch (e) {
        return { problem: saveError(e).message };
      }
    },
    addIdea(spaceId, areaId, words) {
      const had = state.adding[areaId];
      if (had && had.phase !== "failed") return Promise.resolve(null);
      return addNow(spaceId, areaId, line(words.title, ADD_LIMITS.idea.name), sentence(words.about, ADD_LIMITS.idea.line));
    },
    retryIdea(area) {
      const had = state.adding[area];
      const space = addOwners.get(area);
      if (had?.phase !== "failed" || !space) return Promise.resolve(null);
      return addNow(space, area, had.title, had.about);
    },
    stopIdea: endAdding,
    async keepName(id) {
      const had = state.tidied[id];
      const record = deps.record();
      if (!had || !record) return;
      try {
        const space = record.space(had.space);
        const now = await space.state();
        const problem = isId("a", id) ? newAreaProblem(now, had.learner, id) : newIdeaProblem(now, had.learner, id as IdeaId);
        if (problem) return tidy(id, { ...had, problem });
        if (isId("a", id)) await space.set(id, { title: had.learner });
        else await space.set(id as IdeaId, { title: had.learner });
        tidy(id, null);
        await deps.changed();
      } catch (e) {
        tidy(id, { ...had, problem: saveError(e).message });
      }
    },
    dismissTidied: (id) => tidy(id, null),
    forgetSpace(space) {
      for (const [id, t] of Object.entries(state.tidied)) if (t.space === space) tidy(id, null);
      for (const [area, owner] of addOwners) {
        if (owner !== space) continue;
        endAdding(area);
        addOwners.delete(area);
      }
      const writing = writingOverview.get(space);
      if (writing) {
        writing.stopped = true;
        writing.stop();
      }
      areaStops.get(space)?.();
      if (state.areaDrafts[space]) draftJob(space, null);
      for (const [area, owner] of owners) {
        if (owner !== space) continue;
        dropped.add(area);
        stops.get(area)?.();
        if (state.opening[area]) job(area, null);
        owners.delete(area);
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dismissNotice() {
      set({ notice: null });
    },
  };

  /** One area's turn: draft its ideas, then write them in one change. Its `job` is already "queued" or "drafting". */
  async function openNow(record: LearningRecord, spaceId: SpaceId, areaId: AreaId): Promise<void> {
    const space = record.space(spaceId);
    let thoughts = "";
    const drafted = (ideas: readonly IdeaDraft[]): OpeningState => ({ phase: "drafting", ideas, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
    job(areaId, drafted([]));
    try {
      const before = await space.state();
      const area = before.areas.find((a) => a.id === areaId);
      if (!area || area.ideas.length > 0) return job(areaId, null); // gone, or opened meanwhile: the page already shows what is true
      if (dropped.has(areaId)) return; // stopped while the Space was being read: the job is already gone
      const everyIdea = before.areas.flatMap((a) => a.ideas);
      const known = everyIdea.map((i) => i.title);
      const titleOf = new Map(everyIdea.map((i) => [i.id as string, i.title]));
      const links = everyIdea.flatMap((i) => i.buildsOn.flatMap((on) => (titleOf.has(on) ? [[i.title, titleOf.get(on)!] as const] : [])));
      const draft = deps.drafting.ideas(
        { space: before.title, area: { title: area.title, afterThis: area.afterThis }, otherAreas: before.areas.filter((a) => a.id !== areaId).map((a) => a.title), known, links, named: named.has(areaId) },
        (ideas) => !dropped.has(areaId) && set({ opening: { ...state.opening, [areaId]: drafted(ideas) } }),
        (said) => {
          thoughts = said;
          const now = state.opening[areaId];
          if (!dropped.has(areaId) && now?.phase === "drafting") set({ opening: { ...state.opening, [areaId]: drafted(now.ideas) } });
        },
      );
      stops.set(areaId, draft.stop);
      const done = await draft.result.finally(() => stops.delete(areaId));
      if (dropped.has(areaId)) return job(areaId, null);
      job(areaId, { phase: "writing", ideas: done.ideas, error: null });

      // Only now does anything reach the record: one change that checks, inside the record's queue, that the area is still there and empty.
      // A tidied name another area has is a duplicate: the area keeps the learner's.
      const renamed = done.tidied !== null && newAreaProblem(before, done.tidied, areaId) === null ? done.tidied : null;
      let written: unknown[] | null;
      try {
        const model = (list: readonly IdeaDraft[]) => list.map((i) => ({ ...i, by: "model" as const }));
        written = await space.addIdeas(areaId, model(done.ideas), { ifEmpty: true, backlinks: done.backlinks, ...(renamed !== null ? { areaTitle: renamed } : {}) });
      } catch (e) {
        // A Space that went meanwhile has nothing to report.
        return job(areaId, dropped.has(areaId) ? null : { phase: "failed", ideas: [], error: saveError(e) });
      }
      if (dropped.has(areaId)) return job(areaId, null);
      if (!written) {
        job(areaId, null);
        set({ notice: `“${area.title}” was opened or removed somewhere else while it was being drafted, so nothing was written.` });
        return void (await deps.changed());
      }
      job(areaId, null);
      named.delete(areaId);
      if (renamed !== null) tidy(areaId, { space: spaceId, saved: renamed, learner: area.title });
      if (done.cut) set({ notice: `“${area.title}” had more ideas than Jukpo keeps in one area; the first ${SANE_IDEAS} are saved. You can split the area from its menu.` });
      await deps.changed();
      deps.areaWritten?.(spaceId, areaId);
      void proposeBridges(record, spaceId, areaId);
    } catch (e) {
      // A stop is the learner's, and a Space that went away has nothing left to say: the area is as it was, not "failed".
      const error = e instanceof ModelError ? errorOf(e) : saveError(e);
      if (error.code === "STOPPED" || dropped.has(areaId)) job(areaId, null);
      else job(areaId, { phase: "failed", ideas: [], error });
    }
  }

  /** One idea the learner adds: its key points drafted, then the idea written whole, or nothing. Its words are already cleaned. */
  async function addNow(spaceId: SpaceId, areaId: AreaId, title: string, about: string): Promise<IdeaId | null> {
    const record = deps.record();
    if (!record || title === "") return null;
    addOwners.set(areaId, spaceId);
    const mine = (addGen.get(areaId) ?? 0) + 1;
    addGen.set(areaId, mine);
    const live = () => addGen.get(areaId) === mine;
    let thoughts = "";
    const drafting = (keyPoints: readonly string[]): AddingState => ({ phase: "drafting", title, about, keyPoints, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
    const failed = (error: WorkError): AddingState => ({ phase: "failed", title, about, keyPoints: [], error });
    addJob(areaId, drafting([]));
    try {
      const space = record.space(spaceId);
      const before = await space.state();
      if (!live()) return null;
      const area = before.areas.find((a) => a.id === areaId);
      if (!area) return (addJob(areaId, failed(saveError(new RecordError("not-found", "")))), null);
      const problem = newIdeaProblem(before, title);
      if (problem) return (addJob(areaId, failed({ code: "RECORD", message: problem })), null);
      const everyIdea = before.areas.flatMap((a) => a.ideas.map((i) => i.title));
      const draft = deps.drafting.idea(
        { space: before.title, area: { title: area.title, afterThis: area.afterThis }, siblings: area.ideas.map((i) => i.title), known: everyIdea, title, about },
        (idea) => {
          if (live() && state.adding[areaId]?.phase === "drafting") addJob(areaId, drafting(idea.keyPoints));
        },
        (said) => {
          thoughts = said;
          const now = state.adding[areaId];
          if (live() && now?.phase === "drafting") addJob(areaId, drafting(now.keyPoints));
        },
      );
      addStops.set(areaId, draft.stop);
      const done = await draft.result.finally(() => addStops.get(areaId) === draft.stop && addStops.delete(areaId));
      if (!live()) return null;
      // The duplicate check holds for the tidied name too: an idea the Space has is refused, as the learner's own name would be.
      const tidiedProblem = done.title !== title ? newIdeaProblem(before, done.title) : null;
      if (tidiedProblem) return (addJob(areaId, failed({ code: "RECORD", message: tidiedProblem })), null);
      addJob(areaId, { phase: "writing", title: done.title, about, keyPoints: done.keyPoints, error: null });
      // Only now does anything reach the record: the idea, its key points and what it builds on, in one change, after the area's
      // last idea, and only if the area is still live and no idea of this name came meanwhile (both checked inside the record's queue).
      const ids = await space.addIdeas(areaId, [{ ...done, by: "learner", keyPointsBy: "model" }], { unique: true });
      if (!live()) return null;
      if (!ids) {
        addJob(areaId, failed({ code: "RECORD", message: newIdeaProblem(await space.state(), done.title) ?? `This Space already has an idea called “${done.title}”.` }));
        return null;
      }
      addJob(areaId, null);
      if (done.title !== title && ids[0]) tidy(ids[0], { space: spaceId, saved: done.title, learner: title });
      await deps.changed();
      return ids[0] ?? null;
    } catch (e) {
      // A stop is the learner's, and an ended draft (its Space gone, or a new one begun) has nothing left to say.
      const error = e instanceof ModelError ? errorOf(e) : saveError(e);
      if (live()) addJob(areaId, error.code === "STOPPED" ? null : failed(error));
      return null;
    }
  }

  /** The Space's big picture, drafted and written once: asked for (part of making the Space, a Start), or prepared ahead (`ahead`: its page opened). */
  async function ensureOverview(spaceId: SpaceId, ahead = false): Promise<void> {
    const record = deps.record();
    const under = writingOverview.get(spaceId);
    if (under) {
      // Asked for while it is prepared ahead: it is the learner's now, as it is.
      if (!ahead && !under.asked) {
        under.asked = true;
        deps.models.refreshWork();
      }
      return;
    }
    if (!record) return;
    const writing = { stopped: false, stop: () => {}, asked: !ahead };
    writingOverview.set(spaceId, writing);
    try {
      if (ahead && !(await deps.models.workSettings()).prepareAhead) return;
      const space = record.space(spaceId);
      const state = await space.state();
      if (state.overview || state.areas.length === 0 || writing.stopped) return;
      const work = { asked: () => writing.asked, distance: () => (!deps.shown || deps.shown() === spaceId ? NEAR.space : NEAR.elsewhere) };
      const drafting = deps.drafting.overview({ space: state.title, areas: state.areas.filter((a) => a.id !== "unsorted").map((a) => ({ title: a.title, afterThis: a.afterThis, ideas: a.ideas.map((i) => i.title) })) }, work);
      writing.stop = drafting.stop;
      const draft = await drafting.result;
      if (writing.stopped) return;
      // Model Markdown, stored as it came: whatever renders it later must not render raw HTML or load remote images.
      // Inside the record's queue: if another window wrote one meanwhile, nothing is written. (Two windows starting at the same moment both ask; one writes.)
      if (await space.setOverview(draft.markdown, draft.by, { ifMissing: true })) await deps.changed();
    } catch {
      // Not shown: nobody asked, and the next Start asks again.
    } finally {
      writingOverview.delete(spaceId);
    }
  }

  /** The Fast tier chooses among the pairs the core shortlisted between this Space and the others. A failure is not shown: nobody asked. */
  async function proposeBridges(record: LearningRecord, spaceId: SpaceId, areaId: AreaId): Promise<void> {
    try {
      if (!(await deps.models.workSettings()).prepareAhead) return;
      // One reading: this Space, the others and the bridges between them.
      const reading = await record.read();
      const current = await reading.state(spaceId);
      const others = await Promise.all(reading.spaces.filter((e) => e.status === "live" && e.id !== spaceId).map((e) => reading.state(e.id)));
      if (!(await deps.models.workSettings()).prepareAhead) return;
      const pairs = shortlist(current, areaId, others, await reading.bridges());
      const drafts = await deps.drafting.bridges(pairs, { asked: () => false, distance: () => (!deps.shown || deps.shown() === spaceId ? NEAR.space : NEAR.elsewhere) }).result;
      for (const d of drafts) await record.addBridge([d.ends[0].id, d.ends[1].id], d.sentence, "model");
      if (drafts.length > 0) await deps.changed();
    } catch {
      // Not shown, and not retried: the learner can still make a bridge by hand.
    }
  }
}
