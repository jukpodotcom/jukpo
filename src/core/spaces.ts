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
import { toModelError, type Models } from "./models";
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
  readonly phase: "drafting" | "writing" | "failed";
  readonly ideas: readonly IdeaDraft[];
  readonly error: WorkError | null;
}

export interface SpaceWork {
  readonly newSpace: NewSpaceState;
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
}

export interface WorkDeps {
  models: Models;
  drafting: Drafting;
  record(): LearningRecord | null;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
  /** The state changed. */
  notify(): void;
}

const NONE: NewSpaceState = { open: false, goal: "", phase: "idle", title: "", areas: [], error: null, hasModel: null, creating: false };

const errorOf = (e: unknown): WorkError => {
  const m = toModelError(e);
  return { code: m.code, message: m.message };
};

export function createSpaceWork(deps: WorkDeps): SpaceWorkApi {
  let state: SpaceWork = { newSpace: NONE, opening: {} };
  let keys = 0;
  let drafting: { stop(): void } | null = null;
  /** The generation of the dialog: a reply that comes after it was closed or drafted again is ignored. */
  let epoch = 0;
  const stops = new Map<string, () => void>();

  const set = (change: Partial<SpaceWork>) => {
    state = { ...state, ...change };
    deps.notify();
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
        const id = await record.createSpace({ title });
        const space = record.space(id);
        for (const a of form0.areas) {
          const name = a.title.trim();
          if (name !== "") await space.addArea({ title: name, afterThis: a.afterThis, by: a.by });
        }
        epoch++;
        set({ newSpace: NONE });
        await deps.changed();
        return id;
      } catch (e) {
        form({ creating: false, error: { code: "RECORD", message: e instanceof Error ? e.message : String(e) } });
        return null;
      }
    },

    async openArea(spaceId, areaId) {
      const record = deps.record();
      if (!record || (state.opening[areaId] && state.opening[areaId]!.phase !== "failed")) return;
      const space = record.space(spaceId);
      job(areaId, { phase: "drafting", ideas: [], error: null });
      try {
        const before = await space.state();
        const area = before.areas.find((a) => a.id === areaId);
        if (!area || area.ideas.length > 0) return job(areaId, null); // gone, or opened meanwhile: the page already shows what is true
        const known = before.areas.flatMap((a) => a.ideas.map((i) => i.title));
        const draft = deps.drafting.ideas(
          { space: before.title, area: { title: area.title, afterThis: area.afterThis }, otherAreas: before.areas.filter((a) => a.id !== areaId).map((a) => a.title), known },
          (ideas) => set({ opening: { ...state.opening, [areaId]: { phase: "drafting", ideas, error: null } } }),
        );
        stops.set(areaId, draft.stop);
        const done = await draft.result.finally(() => stops.delete(areaId));
        job(areaId, { phase: "writing", ideas: done.ideas, error: null });

        // Only now does anything reach the record, and only if the area is still empty.
        const now = (await space.state()).areas.find((a) => a.id === areaId);
        if (!now || now.ideas.length > 0) return job(areaId, null);
        const ids = new Map<string, Awaited<ReturnType<typeof space.addIdea>>>();
        for (const idea of done.ideas) {
          const id = await space.addIdea(areaId, { title: idea.title, kind: idea.kind, afterThis: idea.afterThis, by: "model" });
          ids.set(idea.title, id);
          for (const point of idea.keyPoints) await space.addKeyPoint(id, point, { by: "model" });
        }
        const existing = new Map(before.areas.flatMap((a) => a.ideas.map((i) => [i.title, i.id] as const)));
        for (const idea of done.ideas)
          for (const on of idea.buildsOn) {
            const target = ids.get(on) ?? existing.get(on);
            if (target && target !== ids.get(idea.title)) await space.setBuildsOn(ids.get(idea.title)!, target);
          }
        job(areaId, null);
        await deps.changed();
        void proposeBridges(record, spaceId, areaId);
      } catch (e) {
        const error = errorOf(e);
        // A stop is the learner's: the area is as it was, not "failed".
        if (error.code === "STOPPED") job(areaId, null);
        else job(areaId, { phase: "failed", ideas: [], error });
      }
    },
    stopOpening(area) {
      stops.get(area)?.();
    },
  };

  /** The Fast tier chooses among the pairs the core shortlisted. A failure is not shown: nobody asked. */
  async function proposeBridges(record: LearningRecord, spaceId: SpaceId, areaId: AreaId): Promise<void> {
    try {
      const space = record.space(spaceId);
      const current = await space.state();
      const pairs = shortlist(current, areaId, await record.bridges());
      const drafts = await deps.drafting.bridges(current.title, pairs).result;
      for (const d of drafts) await record.addBridge([d.ends[0].id, d.ends[1].id], d.sentence, "model");
      if (drafts.length > 0) await deps.changed();
    } catch {
      // Not shown, and not retried: the learner can still make a bridge by hand.
    }
  }
}
