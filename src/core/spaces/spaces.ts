/**
 * The spaces/ folder owns the Spaces as the learner arranges them: making a
 * Space and drafting its areas and ideas (this module, its work in progress
 * kept in jobs), splits and merges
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
import type { RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import { UNSORTED, type SpaceState } from "../record/replay";
import { newSpaceColour } from "../look/style";
import { colourOfHue } from "../record/colour";
import { NEAR, type Models } from "../models/models";
import { workError, type Refusals, type WorkError } from "../learner-message";
import { createWorkStore, type Job } from "./jobs";
import type { By } from "../types";

/** One area of a Space being made: what the model has drafted. */
interface DraftArea {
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
interface NewSpaceState {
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

/** The most a learner's name and line for an added area or idea keep: the same as a drafted one's. */
export const ADD_LIMITS = { area: { name: MAX_TITLE, line: MAX_AREA_LINE }, idea: { name: MAX_IDEA_NAME, line: MAX_IDEA_LINE } } as const;

/** Why a name cannot be an added area's (none: it can), besides the area `self` itself. Names are told apart ignoring case and spacing, as drafts are. */
export function newAreaProblem(state: SpaceState, title: string, self?: AreaId): string | null {
  const name = line(title, ADD_LIMITS.area.name);
  if (name === "") return "Give the area a name.";
  const same = state.areas.find((a) => a.id !== UNSORTED && a.id !== self && sameKey(a.title) === sameKey(name));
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

interface WorkDeps {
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

/** The page with nothing drafted on it. */
const BLANK = { question: null, title: "", icon: null, areas: [], error: null } as const;
/** Back on the composer, the learner's words as they were. */
const COMPOSER = { ...BLANK, stage: "write", phase: "idle" } as const;
const NONE: NewSpaceState = { ...COMPOSER, open: false, goal: "", hasModel: null };

/** Areas as a draft shows them: `draft` keeps their keys apart from another draft's, so a streamed list keeps its places on screen. */
const shownAreas = (draft: string, list: readonly { title: string; afterThis: string }[]): DraftArea[] =>
  list.map((a, i) => ({ key: `${draft}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" }));

const GONE = "That Space or area is no longer there, so nothing was saved.";
/** The record's refusals, in the learner's words. */
const REFUSED: Refusals = {
  "not-found": GONE,
  "read-only": "This Space cannot be changed now (it may have been deleted, split or merged away, or made by a newer Jukpo), so nothing was saved.",
};

export function createSpaceWork(deps: WorkDeps): SpaceWorkApi {
  const store = createWorkStore({ newSpace: NONE, notice: null, opening: {}, areaDrafts: {}, adding: {}, tidied: {} });
  const { set, put, show } = store;
  /** How near a Space's automatic work is: in the Space on screen, or elsewhere. */
  const distance = (space: SpaceId) => () => (!deps.shown || deps.shown() === space ? NEAR.space : NEAR.elsewhere);

  let drafting: { stop(): void } | null = null;
  /** The lines that have been asked about: a line is asked about once, so a second go at it is mapped. */
  const asked = new Set<string>();
  /** What the sketch in hand was asked with, so Try again repeats it and does not ask afresh. */
  let last: { goal: string; from: string | undefined; mayAsk: boolean } | null = null;
  /** The generation of the dialog: a reply that comes after it was closed or drafted again is ignored. */
  let epoch = 0;
  const form = (change: Partial<NewSpaceState>) => set({ newSpace: { ...store.state().newSpace, ...change } });

  /** The line each Space's areas are opened in, and how many of its areas are running or waiting in it. */
  const lines = new Map<SpaceId, { tail: Promise<void>; waiting: number }>();
  /** Areas the learner has just added, not yet opened: their draft asks for the name tidied. Kept past a stopped or failed draft, until one is written. */
  const named = new Set<string>();

  async function checkModel(): Promise<void> {
    const mine = epoch;
    const has = await deps.models.tiers().then((t) => t.standard !== null, () => false);
    if (mine === epoch && store.state().newSpace.open) form({ hasModel: has });
  }

  /** One request for a Space, and what the page shows meanwhile; the page asks a question, or the Space is saved. */
  async function make(req: { goal: string; from: string | undefined; mayAsk: boolean }): Promise<{ id: SpaceId; here: boolean } | null> {
    const { goal } = req;
    const record = deps.record();
    if (goal === "" || store.state().newSpace.stage === "sketch" || !record) return null;
    last = req;
    const mine = ++epoch;
    form({ ...BLANK, stage: "sketch", phase: "drafting", thoughts: "" });
    const draft = deps.drafting.spaceOrAsk(goal, { ...(req.from !== undefined ? { from: req.from } : {}), mayAsk: req.mayAsk }, (partial) => {
      if (mine === epoch) form({ title: partial.title, areas: shownAreas(`d${mine}`, partial.areas) });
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
        form({ ...BLANK, stage: "ask", phase: "idle", question: reply.ask, hasModel: true });
        return null;
      }
      const done = reply.draft;
      form({ phase: "saving", title: done.title, icon: done.icon, areas: shownAreas(`d${mine}`, done.areas), hasModel: true });
      // One change writes the Space, its icon and its areas.
      // The model's hue, or else one of the least used by the learner's live Spaces: the colour is written with the Space.
      const colour = done.hue !== null ? colourOfHue(done.hue) : newSpaceColour((await record.spaces()).filter((e) => e.status === "live").map((e) => e.colour), deps.random);
      const id = await record.createSpace({ title: done.title, colour, ...(done.icon ? { icon: done.icon } : {}), contexts: done.contexts, areas: done.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })) });
      if (mine !== epoch) return { id, here: false };
      const here = store.state().newSpace.open;
      epoch++;
      set({ newSpace: NONE });
      await deps.changed();
      void ensureOverview(id);
      return { id, here };
    } catch (e) {
      if (mine !== epoch) return null;
      drafting = null;
      const error = workError(e, REFUSED);
      // A stop is the learner's: back to the composer, the words as they were. Anything else is told.
      if (error.code === "STOPPED") form(COMPOSER);
      else form({ stage: "failed", phase: "idle", error, ...(error.code === "NO_MODEL" ? { hasModel: false } : {}) });
      return null;
    }
  }

  /** Areas of one Space are opened one at a time (see `openNow`); an area being opened, or opened, is left alone. */
  function openArea(spaceId: SpaceId, areaId: AreaId): Promise<void> {
    const record = deps.record();
    const had = store.state().opening[areaId];
    if (!record || (had && had.phase !== "failed")) return Promise.resolve();
    const job = store.begin("opening", areaId, spaceId);
    // Areas of one Space are opened one at a time, so each sees the ideas the one before wrote (they are the `known` it may build on).
    const line = lines.get(spaceId) ?? { tail: Promise.resolve(), waiting: 0 };
    lines.set(spaceId, line);
    show(job, { phase: line.waiting > 0 ? "queued" : "drafting", ideas: [], error: null });
    line.waiting++;
    // One taken out of the line before its turn asks nothing.
    const turn = line.tail.then(() => (store.live(job) ? openNow(record, job, areaId) : undefined));
    line.tail = turn.catch(() => undefined).finally(() => {
      if (--line.waiting === 0) lines.delete(spaceId);
    });
    return line.tail;
  }

  return {
    state: store.state,

    openNewSpace() {
      // A Space being sketched is never thrown away by asking for another: the page comes back to it (one at a time).
      const stage = store.state().newSpace.stage;
      if (stage === "sketch" || stage === "ask") return form({ open: true });
      drafting?.stop();
      epoch++;
      set({ newSpace: { ...NONE, open: true } });
      void checkModel();
    },
    closeNewSpace() {
      const stage = store.state().newSpace.stage;
      if (stage === "sketch" || stage === "ask") return form({ open: false }); // the Space goes on being made, and a question waits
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
      const f = store.state().newSpace;
      // Try again repeats the request that failed; a line is asked about once.
      const again = f.stage === "failed" ? last : null;
      const goal = f.goal.trim();
      return make(again ?? { goal, from: undefined, mayAsk: !asked.has(sameKey(goal)) });
    },
    answerQuestion(answer) {
      const f = store.state().newSpace;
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
      drafting?.stop();
    },
    changeWords() {
      form(COMPOSER);
    },

    async draftAreas(spaceId) {
      const record = deps.record();
      if (!record || store.state().areaDrafts[spaceId]) return;
      const job = store.begin("areaDrafts", spaceId, spaceId);
      const space = record.space(spaceId);
      let areas: readonly DraftArea[] = [];
      let thoughts = "";
      const drafted = () => show(job, { phase: "drafting", areas, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
      drafted();
      try {
        const title = (await space.state()).title;
        const draft = deps.drafting.space(title, (partial) => {
          areas = shownAreas(`r${spaceId}`, partial.areas);
          drafted();
        }, (said) => {
          thoughts = said;
          drafted();
        });
        job.stop = draft.stop;
        const done = await draft.result;
        if (!store.live(job)) return; // ended by the learner or by the Space going
        show(job, { phase: "writing", areas: shownAreas(`r${spaceId}`, done.areas), error: null });
        // One change, written only if the Space still has no areas (another window may have given it some while this drafted).
        const written = await space.addAreas(done.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })), { ifEmpty: true, contexts: done.contexts });
        show(job, null);
        await deps.changed();
        if (written) void ensureOverview(spaceId); // else the page already shows what is true
      } catch (e) {
        const error = workError(e, REFUSED);
        show(job, error.code === "STOPPED" ? null : { phase: "failed", areas: [], error });
      }
    },
    ensureOverview,
    stopAreaDraft(spaceId) {
      const job = store.job("areaDrafts", spaceId);
      if (job) store.end(job);
    },

    openArea,
    stopOpening(area) {
      // Ended, unless it is being written: one waiting in line is taken out of it, one drafting is stopped (or, if the model
      // has not been asked yet, asks nothing), and a failure is put away. Nothing it was doing is written.
      const job = store.job("opening", area);
      if (job && store.state().opening[area]?.phase !== "writing") store.end(job);
    },
    async addArea(spaceId, words) {
      const record = deps.record();
      if (!record) return { problem: workError(null).message };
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
        return { problem: workError(e, REFUSED).message };
      }
    },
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
    async keepName(id) {
      const had = store.state().tidied[id];
      const record = deps.record();
      if (!had || !record) return;
      try {
        const space = record.space(had.space);
        const now = await space.state();
        const problem = isId("a", id) ? newAreaProblem(now, had.learner, id) : newIdeaProblem(now, had.learner, id as IdeaId);
        if (problem) return put("tidied", id, { ...had, problem });
        if (isId("a", id)) await space.set(id, { title: had.learner });
        else await space.set(id as IdeaId, { title: had.learner });
        put("tidied", id, null);
        await deps.changed();
      } catch (e) {
        put("tidied", id, { ...had, problem: workError(e, REFUSED).message });
      }
    },
    dismissTidied: (id) => put("tidied", id, null),
    forgetSpace: store.forget,
    subscribe: store.subscribe,
    dismissNotice() {
      set({ notice: null });
    },
  };

  /** One area's turn: draft its ideas, then write them in one change. Its job already shows "queued" or "drafting". */
  async function openNow(record: LearningRecord, job: Job<"opening">, areaId: AreaId): Promise<void> {
    const spaceId = job.space;
    const space = record.space(spaceId);
    let ideas: readonly IdeaDraft[] = [];
    let thoughts = "";
    const drafted = () => show(job, { phase: "drafting", ideas, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
    drafted();
    try {
      const before = await space.state();
      const area = before.areas.find((a) => a.id === areaId);
      if (!area || area.ideas.length > 0) return show(job, null); // gone, or opened meanwhile: the page already shows what is true
      if (!store.live(job)) return; // stopped while the Space was being read: it asks nothing
      const everyIdea = before.areas.flatMap((a) => a.ideas);
      const known = everyIdea.map((i) => i.title);
      const titleOf = new Map(everyIdea.map((i) => [i.id as string, i.title]));
      const links = everyIdea.flatMap((i) => i.buildsOn.flatMap((on) => (titleOf.has(on) ? [[i.title, titleOf.get(on)!] as const] : [])));
      const draft = deps.drafting.ideas(
        { space: before.title, area: { title: area.title, afterThis: area.afterThis }, otherAreas: before.areas.filter((a) => a.id !== areaId).map((a) => a.title), known, links, named: named.has(areaId) },
        (next) => {
          ideas = next;
          drafted();
        },
        (said) => {
          thoughts = said;
          drafted();
        },
      );
      job.stop = draft.stop;
      const done = await draft.result;
      if (!store.live(job)) return;
      show(job, { phase: "writing", ideas: done.ideas, error: null });

      // Only now does anything reach the record: one change that checks, inside the record's queue, that the area is still there and empty.
      // A tidied name another area has is a duplicate: the area keeps the learner's.
      const renamed = done.tidied !== null && newAreaProblem(before, done.tidied, areaId) === null ? done.tidied : null;
      let written: unknown[] | null;
      try {
        const model = (list: readonly IdeaDraft[]) => list.map((i) => ({ ...i, by: "model" as const }));
        written = await space.addIdeas(areaId, model(done.ideas), { ifEmpty: true, backlinks: done.backlinks, ...(renamed !== null ? { areaTitle: renamed } : {}) });
      } catch (e) {
        // A Space that went meanwhile has nothing to report.
        return show(job, { phase: "failed", ideas: [], error: workError(e, REFUSED) });
      }
      if (!store.live(job)) return;
      show(job, null);
      if (!written) {
        set({ notice: `“${area.title}” was opened or removed somewhere else while it was being drafted, so nothing was written.` });
        return void (await deps.changed());
      }
      named.delete(areaId);
      if (renamed !== null) put("tidied", areaId, { space: spaceId, saved: renamed, learner: area.title });
      if (done.cut) set({ notice: `“${area.title}” had more ideas than Jukpo keeps in one area; the first ${SANE_IDEAS} are saved. You can split the area from its menu.` });
      await deps.changed();
      deps.areaWritten?.(spaceId, areaId);
      void proposeBridges(record, spaceId, areaId);
    } catch (e) {
      // A stop is the learner's, and a Space that went away has nothing left to say: the area is as it was, not "failed".
      const error = workError(e, REFUSED);
      show(job, error.code === "STOPPED" ? null : { phase: "failed", ideas: [], error });
    }
  }

  /** One idea the learner adds: its key points drafted, then the idea written whole, or nothing. Its words are already cleaned. */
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

  /** The Space's big picture, drafted and written once: asked for (part of making the Space, a Start), or prepared ahead (`ahead`: its page opened). */
  async function ensureOverview(spaceId: SpaceId, ahead = false): Promise<void> {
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
      const drafts = await deps.drafting.bridges(pairs, { asked: () => false, distance: distance(spaceId) }).result;
      for (const d of drafts) await record.addBridge([d.ends[0].id, d.ends[1].id], d.sentence, "model");
      if (drafts.length > 0) await deps.changed();
    } catch {
      // Not shown, and not retried: the learner can still make a bridge by hand.
    }
  }
}
