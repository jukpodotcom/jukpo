/**
 * What the learner does inside Spaces that takes a model and a moment: making a
 * Space from a line (the New space dialog), opening an area (its ideas are
 * drafted), and the bridges proposed once an area is open. One store of
 * "work in progress" that the workspace holds and the UI draws.
 *
 * Hides: that a draft is never the record (the dialog's title and areas are a
 * form until Create; an area's ideas are written only after the whole reply
 * has been validated, and only if the area is still empty), that the record
 * is written as a run of events in a fixed order (the Space, then its areas;
 * an idea, then its key points, then what it builds on), that a stopped or
 * failed draft writes nothing, and that bridges are proposed afterwards
 * without the learner waiting or being told if the model cannot (nobody asked
 * for them).
 *
 * What a caller may rely on: no method throws; a failure is in the state
 * (`error`, with the model's code so the UI can link to Settings › Model when
 * no model is chosen) and the record is as it was; `stop` is safe at any
 * moment; one area has at most one job at a time (opening it again while it
 * drafts does nothing; opening it after a failure is Retry).
 */
import type { Drafting, IdeaDraft } from "./drafting";
import { shortlist } from "./drafting";
import type { AreaId, SpaceId } from "./ids";
import type { ModelErrorCode } from "./port";
import type { LearningRecord } from "./record";
import { RecordError } from "./context";
import { ModelError, toModelError, type Models } from "./models";
import type { By } from "./types";

export interface WorkError {
  readonly code: ModelErrorCode | "RECORD";
  readonly message: string;
}

/** One area of a Space being made: the model's, or the learner's own. */
export interface DraftArea {
  /** Stable while the dialog is open, so an edit keeps its place on screen. */
  readonly key: string;
  readonly title: string;
  readonly afterThis: string;
  readonly by: By;
}

export interface NewSpaceState {
  readonly open: boolean;
  readonly goal: string;
  /** "drafting": a model is writing it; fields are read only until it ends. */
  readonly phase: "idle" | "drafting" | "ready";
  readonly title: string;
  readonly areas: readonly DraftArea[];
  readonly error: WorkError | null;
  /** Whether a Standard model is chosen: null until asked. */
  readonly hasModel: boolean | null;
  readonly creating: boolean;
}

/** An area being opened: what has been drafted so far, or why it stopped. */
export interface OpeningState {
  readonly phase: "queued" | "drafting" | "writing" | "failed";
  readonly ideas: readonly IdeaDraft[];
  readonly error: WorkError | null;
}

export interface SpaceWork {
  readonly newSpace: NewSpaceState;
  /** Something to tell once about work that finished without writing (an area opened somewhere else meanwhile); cleared by `dismissNotice`. */
  readonly notice: string | null;
  /** Areas being opened, by id. An area not here is not being opened. */
  readonly opening: Readonly<Record<string, OpeningState>>;
}

export interface SpaceWorkApi {
  state(): SpaceWork;
  /** The New space dialog. `open` starts from nothing and asks whether a model is chosen. */
  openNewSpace(): void;
  closeNewSpace(): void;
  setGoal(goal: string): void;
  /** Drafts a title and areas from the goal, replacing what is in the form. */
  draftNewSpace(): void;
  stopDrafting(): void;
  setTitle(title: string): void;
  setAreaTitle(key: string, title: string): void;
  removeArea(key: string): void;
  addArea(): void;
  /** Writes the Space and its areas, and leaves the dialog; resolves to the new Space, or null if it could not be made (the state says why). */
  createNewSpace(): Promise<SpaceId | null>;

  /** Drafts the ideas of an area and writes them. Does nothing if the area is being opened or already has ideas. */
  openArea(space: SpaceId, area: AreaId): Promise<void>;
  /** Ends an area's draft; nothing is written. */
  stopOpening(area: AreaId): void;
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
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
}

const NONE: NewSpaceState = { open: false, goal: "", phase: "idle", title: "", areas: [], error: null, hasModel: null, creating: false };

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
  let state: SpaceWork = { newSpace: NONE, notice: null, opening: {} };
  let keys = 0;
  let drafting: { stop(): void } | null = null;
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
  const blank = (): DraftArea => ({ key: `a${++keys}`, title: "", afterThis: "", by: "learner" });

  async function checkModel(): Promise<void> {
    const mine = epoch;
    const has = await deps.models.tiers().then((t) => t.standard !== null, () => false);
    if (mine === epoch && state.newSpace.open) form({ hasModel: has });
  }

  return {
    state: () => state,

    openNewSpace() {
      drafting?.stop();
      epoch++;
      set({ newSpace: { ...NONE, open: true, phase: "ready", areas: [blank()] } });
      void checkModel();
    },
    closeNewSpace() {
      drafting?.stop();
      drafting = null;
      epoch++;
      set({ newSpace: NONE });
    },
    setGoal: (goal) => form({ goal }),

    draftNewSpace() {
      const goal = state.newSpace.goal.trim();
      if (goal === "" || state.newSpace.phase === "drafting") return;
      const mine = ++epoch;
      form({ phase: "drafting", title: "", areas: [], error: null });
      const draft = deps.drafting.space(goal, (partial) => {
        if (mine !== epoch) return;
        form({ title: partial.title, areas: partial.areas.map((a, i) => ({ key: `d${mine}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" })) });
      });
      drafting = draft;
      draft.result.then(
        (done) => {
          if (mine !== epoch) return;
          drafting = null;
          form({ phase: "ready", title: done.title, areas: done.areas.map((a, i) => ({ key: `d${mine}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" })), hasModel: true });
        },
        (e: unknown) => {
          if (mine !== epoch) return;
          drafting = null;
          const error = errorOf(e);
          // What had arrived stays to be kept or changed, unless it was stopped on purpose, when it also stays: the learner chose to end it there.
          form({ phase: "ready", error: error.code === "STOPPED" ? null : error, ...(error.code === "NO_MODEL" ? { hasModel: false } : {}), areas: state.newSpace.areas.length > 0 ? state.newSpace.areas : [blank()] });
        },
      );
    },
    stopDrafting() {
      drafting?.stop();
    },

    setTitle: (title) => form({ title }),
    setAreaTitle: (key, title) => form({ areas: state.newSpace.areas.map((a) => (a.key === key ? { ...a, title, by: "learner" } : a)) }),
    removeArea: (key) => form({ areas: state.newSpace.areas.filter((a) => a.key !== key) }),
    addArea: () => form({ areas: [...state.newSpace.areas, blank()] }),

    async createNewSpace() {
      const form0 = state.newSpace;
      const record = deps.record();
      const title = form0.title.trim();
      if (!record || title === "" || form0.phase === "drafting" || form0.creating) return null;
      form({ creating: true, error: null });
      try {
        const id = await record.createSpace({ title, areas: form0.areas.filter((a) => a.title.trim() !== "").map((a) => ({ title: a.title.trim(), afterThis: a.afterThis, by: a.by })) });
        epoch++;
        set({ newSpace: NONE });
        await deps.changed();
        return id;
      } catch (e) {
        form({ creating: false, error: saveError(e) });
        return null;
      }
    },

    openArea(spaceId, areaId) {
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
    },
    stopOpening(area) {
      // One that has not started is taken out of the line; one that is drafting is ended.
      if (state.opening[area]?.phase === "queued") {
        dropped.add(area);
        job(area, null);
      } else stops.get(area)?.();
    },
    forgetSpace(space) {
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
    job(areaId, { phase: "drafting", ideas: [], error: null });
    try {
      const before = await space.state();
      const area = before.areas.find((a) => a.id === areaId);
      if (!area || area.ideas.length > 0) return job(areaId, null); // gone, or opened meanwhile: the page already shows what is true
      const known = before.areas.flatMap((a) => a.ideas.map((i) => i.title));
      const draft = deps.drafting.ideas(
        { space: before.title, area: { title: area.title, afterThis: area.afterThis }, otherAreas: before.areas.filter((a) => a.id !== areaId).map((a) => a.title), known },
        (ideas) => !dropped.has(areaId) && set({ opening: { ...state.opening, [areaId]: { phase: "drafting", ideas, error: null } } }),
      );
      stops.set(areaId, draft.stop);
      const done = await draft.result.finally(() => stops.delete(areaId));
      if (dropped.has(areaId)) return job(areaId, null);
      job(areaId, { phase: "writing", ideas: done.ideas, error: null });

      // Only now does anything reach the record: one change that checks, inside the record's queue, that the area is still there and empty.
      let written: unknown[] | null;
      try {
        written = await space.addIdeas(areaId, done.ideas.map((i) => ({ ...i, by: "model" as const })), { ifEmpty: true });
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
      await deps.changed();
      void proposeBridges(record, spaceId, areaId);
    } catch (e) {
      // A stop is the learner's, and a Space that went away has nothing left to say: the area is as it was, not "failed".
      const error = e instanceof ModelError ? errorOf(e) : saveError(e);
      if (error.code === "STOPPED" || dropped.has(areaId)) job(areaId, null);
      else job(areaId, { phase: "failed", ideas: [], error });
    }
  }

  /** The Fast tier chooses among the pairs the core shortlisted between this Space and the others. A failure is not shown: nobody asked. */
  async function proposeBridges(record: LearningRecord, spaceId: SpaceId, areaId: AreaId): Promise<void> {
    try {
      const current = await record.space(spaceId).state();
      const others = await Promise.all((await record.spaces()).filter((e) => e.status === "live" && e.id !== spaceId).map((e) => record.space(e.id).state()));
      const pairs = shortlist(current, areaId, others, await record.bridges());
      const drafts = await deps.drafting.bridges(pairs).result;
      for (const d of drafts) await record.addBridge([d.ends[0].id, d.ends[1].id], d.sentence, "model");
      if (drafts.length > 0) await deps.changed();
    } catch {
      // Not shown, and not retried: the learner can still make a bridge by hand.
    }
  }
}
