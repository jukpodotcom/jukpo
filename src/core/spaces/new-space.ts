/**
 * A Space's areas, sketched by the model: the New space page (a line becomes a Space, or a question about which part of
 * a whole discipline to start with) and the areas of a Space that has none.
 *
 * Hides the page's generation (a late reply is ignored), that a line is asked about once, that Try again repeats the
 * failed request, and that a Space is written in one change only once the whole reply has passed. Either way, the
 * Space's big picture is started once it is written.
 */
import type { Drafting } from "../drafting";
import { sameKey } from "../record/names";
import type { SpaceId } from "../ids";
import { newSpaceColour } from "../look/style";
import { colourOfHue } from "../record/colour";
import type { ModelSettings } from "../models/model-settings";
import type { RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import { commit, refusal } from "./commit";
import type { DraftArea, NewSpaceFields, NewSpaceStage, NewSpaceState, WorkStore } from "./jobs";

const BLANK = { title: "", icon: null, areas: [], error: null } as const;
const WRITE = { stage: "write", question: null } as const;
const SKETCH = { stage: "sketch", question: null } as const;
const FAILED = { stage: "failed", question: null } as const;
const COMPOSER = { ...BLANK, phase: "idle" } as const;
export const NO_NEW_SPACE: NewSpaceState = { ...COMPOSER, ...WRITE, open: false, goal: "", hasModel: null };

const stageOf = (page: NewSpaceState): NewSpaceStage =>
  page.stage === "ask" ? { stage: "ask", question: page.question } : { stage: page.stage, question: null };

/** `draft` keeps the keys apart from another draft's, so a streamed list keeps its places on screen. */
const shownAreas = (draft: string, list: readonly { title: string; afterThis: string }[]): DraftArea[] =>
  list.map((a, i) => ({ key: `${draft}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" }));

export interface NewSpaceWork {
  /** Opens the page on an empty composer, or on the sketch of a Space being made. */
  openNewSpace(): void;
  /** Leaves the page. A Space being sketched goes on being made; a page not yet started is thrown away. */
  closeNewSpace(): void;
  setGoal(goal: string): void;
  /** Sketches a Space from the goal and saves it. Answers the new Space and whether the page was still shown. */
  startNewSpace(): Promise<{ id: SpaceId; here: boolean } | null>;
  /**
   * Answers the page's question with one new request that keeps the learner's line as context: a choice (by its place
   * in the list), "keep" (map the broad line as it is), or other words. Returns as `startNewSpace`; none asks again.
   */
  answerQuestion(
    answer: { choice: number } | { keep: true } | { words: string },
  ): Promise<{ id: SpaceId; here: boolean } | null>;
  /** Ends the model's work and goes back to the composer with the words as they were; nothing is written. */
  stopDrafting(): void;
  changeWords(): void;
  /** Drafts the areas of a Space that has none, from its title, and writes them. */
  draftAreas(space: SpaceId): Promise<void>;
  stopAreaDraft(space: SpaceId): void;
}

interface NewSpaceDeps {
  modelSettings: ModelSettings;
  drafting: Drafting;
  record(): LearningRecord | null;
  random: RandomPort;
  changed(): Promise<void>;
}

export function createNewSpace(
  store: WorkStore,
  deps: NewSpaceDeps,
  ensureOverview: (space: SpaceId) => Promise<void>,
): NewSpaceWork {
  const { set, show } = store;
  let drafting: { stop(): void } | null = null;
  const asked = new Set<string>();
  /** Lets Try again repeat the request rather than ask afresh. */
  let last: { goal: string; from: string | undefined; mayAsk: boolean } | null = null;
  /** A reply that comes after the page was closed or drafted again is ignored. */
  let epoch = 0;
  const form = (change: Partial<NewSpaceFields>, stage?: NewSpaceStage) => {
    const page = store.state().newSpace;
    set({ newSpace: { ...page, ...change, ...(stage ?? stageOf(page)) } });
  };

  async function checkModel(): Promise<void> {
    const mine = epoch;
    const has = await deps.modelSettings.tiers().then(
      (t) => t.standard !== null,
      () => false,
    );
    if (mine === epoch && store.state().newSpace.open) form({ hasModel: has });
  }

  async function make(req: {
    goal: string;
    from: string | undefined;
    mayAsk: boolean;
  }): Promise<{ id: SpaceId; here: boolean } | null> {
    const { goal } = req;
    const record = deps.record();
    if (goal === "" || store.state().newSpace.stage === "sketch" || !record) return null;
    last = req;
    const mine = ++epoch;
    form({ ...BLANK, phase: "drafting", thoughts: "" }, SKETCH);
    const draft = deps.drafting.spaceOrAsk(
      goal,
      { ...(req.from !== undefined ? { from: req.from } : {}), mayAsk: req.mayAsk },
      (partial) => {
        if (mine === epoch) form({ title: partial.title, areas: shownAreas(`d${mine}`, partial.areas) });
      },
      (thoughts) => {
        if (mine === epoch) form({ thoughts });
      },
    );
    drafting = draft;
    try {
      const reply = await draft.result;
      if (mine !== epoch) return null;
      drafting = null;
      if (reply.kind === "ask") {
        // A line is asked about once: the same line again is mapped.
        asked.add(sameKey(goal));
        form({ ...BLANK, phase: "idle", hasModel: true }, { stage: "ask", question: reply.ask });
        return null;
      }
      const done = reply.draft;
      form({
        phase: "saving",
        title: done.title,
        icon: done.icon,
        areas: shownAreas(`d${mine}`, done.areas),
        hasModel: true,
      });
      // The model's hue, or else one of the colours least used by the learner's live Spaces.
      const colour =
        done.hue !== null
          ? colourOfHue(done.hue)
          : newSpaceColour(
              (await record.spaces()).filter((e) => e.status === "live").map((e) => e.colour),
              deps.random,
            );
      // Once saved the Space is the learner's, even if the listing after fails; that is said, and the Space is still
      // landed on.
      const page = { ours: false, here: false };
      const saved = await commit(
        () =>
          record.createSpace({
            title: done.title,
            colour,
            ...(done.icon ? { icon: done.icon } : {}),
            contexts: done.contexts,
            areas: done.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })),
          }),
        deps.changed,
        {
          follow: () => {
            if (mine !== epoch) return null;
            page.ours = true;
            page.here = store.state().newSpace.open;
            epoch++;
            set({ newSpace: NO_NEW_SPACE });
            return null;
          },
        },
      );
      if ("refused" in saved) {
        if (mine === epoch) form({ phase: "idle", error: saved.refused }, FAILED);
        return null;
      }
      if (!page.ours) return { id: saved.written, here: false };
      if (saved.warning !== null) set({ notice: saved.warning });
      void ensureOverview(saved.written);
      return { id: saved.written, here: page.here };
    } catch (e) {
      if (mine !== epoch) return null;
      drafting = null;
      const error = refusal(e);
      // A stop is the learner's: back to the composer. Anything else is told.
      if (error.code === "STOPPED") form(COMPOSER, WRITE);
      else form({ phase: "idle", error, ...(error.code === "NO_MODEL" ? { hasModel: false } : {}) }, FAILED);
      return null;
    }
  }

  return {
    openNewSpace() {
      // A Space being sketched is never thrown away by asking for another.
      const stage = store.state().newSpace.stage;
      if (stage === "sketch" || stage === "ask") return form({ open: true });
      drafting?.stop();
      epoch++;
      set({ newSpace: { ...NO_NEW_SPACE, open: true } });
      void checkModel();
    },
    closeNewSpace() {
      const stage = store.state().newSpace.stage;
      if (stage === "sketch" || stage === "ask") return form({ open: false });
      drafting?.stop();
      drafting = null;
      epoch++;
      set({ newSpace: NO_NEW_SPACE });
    },
    setGoal(goal) {
      last = null;
      form({ goal });
    },
    startNewSpace: () => {
      const f = store.state().newSpace;
      const again = f.stage === "failed" ? last : null;
      const goal = f.goal.trim();
      return make(again ?? { goal, from: undefined, mayAsk: !asked.has(sameKey(goal)) });
    },
    answerQuestion(answer) {
      const f = store.state().newSpace;
      if (f.stage !== "ask") return Promise.resolve(null);
      if ("choice" in answer) {
        const picked = f.question.choices[answer.choice];
        return picked === undefined
          ? Promise.resolve(null)
          : make({ goal: picked, from: f.goal.trim(), mayAsk: false });
      }
      if ("keep" in answer) return make({ goal: f.goal.trim(), from: undefined, mayAsk: false });
      const words = answer.words.trim();
      return words === "" ? Promise.resolve(null) : make({ goal: words, from: f.goal.trim(), mayAsk: false });
    },
    stopDrafting() {
      drafting?.stop();
    },
    changeWords() {
      form(COMPOSER, WRITE);
    },

    async draftAreas(spaceId) {
      const record = deps.record();
      if (!record || store.state().areaDrafts[spaceId]) return;
      const job = store.begin("areaDrafts", spaceId, spaceId);
      const space = record.space(spaceId);
      let areas: readonly DraftArea[] = [];
      let thoughts = "";
      const drafted = () =>
        show(job, { phase: "drafting", areas, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
      drafted();
      try {
        const title = (await space.state()).title;
        const draft = store.ask(job, () =>
          deps.drafting.space(
            title,
            (partial) => {
              areas = shownAreas(`r${spaceId}`, partial.areas);
              drafted();
            },
            (said) => {
              thoughts = said;
              drafted();
            },
          ),
        );
        if (!draft) return;
        const done = await draft.result;
        if (!store.live(job)) return;
        show(job, { phase: "writing", areas: shownAreas(`r${spaceId}`, done.areas), error: null });
        // `ifEmpty`: another window may have given the Space areas while this drafted.
        const saved = await commit(
          () =>
            space.outline.addAreas(
              done.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })),
              { ifEmpty: true, contexts: done.contexts },
            ),
          deps.changed,
        );
        if ("refused" in saved) return show(job, { phase: "failed", areas: [], error: saved.refused });
        show(job, null);
        if (saved.warning !== null) set({ notice: saved.warning });
        if (saved.written) void ensureOverview(spaceId);
      } catch (e) {
        const error = refusal(e);
        show(job, error.code === "STOPPED" ? null : { phase: "failed", areas: [], error });
      }
    },
    stopAreaDraft(spaceId) {
      const job = store.job("areaDrafts", spaceId);
      if (job) store.end(job);
    },
  };
}
