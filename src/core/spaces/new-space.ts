/**
 * A Space's areas, sketched by the model: the New space page (a line becomes a Space, which the page saves itself,
 * or a question about which part of a whole discipline to start with) and the areas of a Space that has none.
 *
 * Hides: the page's generation (a reply that comes after the page was closed or drafted again is ignored, and
 * leaving the page while a Space is being made does not stop it), that a line is asked about once (a second go at it
 * is mapped), that Try again repeats the request that failed, that a new Space's title, icon, colour, contexts and
 * areas are written in one change only once the whole reply has passed (the colour is the model's hue, or else one of
 * the least used by the learner's live Spaces), and that a Space's first areas are written only if it still has none
 * then (another window may have given it some). Either starts the Space's big picture once it is written.
 */
import { sameKey } from "../record/names";
import type { SpaceId } from "../ids";
import { workError } from "../learner-message";
import { newSpaceColour } from "../look/style";
import { colourOfHue } from "../record/colour";
import { REFUSED, type WorkStore } from "./jobs";
import type { DraftArea, NewSpaceState, SpaceWorkApi, WorkDeps } from "./spaces";

/** The page with nothing drafted on it. */
const BLANK = { question: null, title: "", icon: null, areas: [], error: null } as const;
/** Back on the composer, the learner's words as they were. */
const COMPOSER = { ...BLANK, stage: "write", phase: "idle" } as const;
/** The page as it is before it is first opened, and after a Space is made or the page put away. */
export const NO_NEW_SPACE: NewSpaceState = { ...COMPOSER, open: false, goal: "", hasModel: null };

/** Areas as a draft shows them: `draft` keeps their keys apart from another draft's, so a streamed list keeps its places on screen. */
const shownAreas = (draft: string, list: readonly { title: string; afterThis: string }[]): DraftArea[] =>
  list.map((a, i) => ({ key: `${draft}-${i}`, title: a.title, afterThis: a.afterThis, by: "model" }));

type NewSpaceApi = Pick<SpaceWorkApi, "openNewSpace" | "closeNewSpace" | "setGoal" | "startNewSpace" | "answerQuestion" | "stopDrafting" | "changeWords" | "draftAreas" | "stopAreaDraft">;

export function createNewSpace(store: WorkStore, deps: WorkDeps, ensureOverview: SpaceWorkApi["ensureOverview"]): NewSpaceApi {
  const { set, show } = store;
  let drafting: { stop(): void } | null = null;
  /** The lines that have been asked about: a line is asked about once, so a second go at it is mapped. */
  const asked = new Set<string>();
  /** What the sketch in hand was asked with, so Try again repeats it and does not ask afresh. */
  let last: { goal: string; from: string | undefined; mayAsk: boolean } | null = null;
  /** The generation of the page: a reply that comes after it was closed or drafted again is ignored. */
  let epoch = 0;
  const form = (change: Partial<NewSpaceState>) => set({ newSpace: { ...store.state().newSpace, ...change } });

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
      set({ newSpace: NO_NEW_SPACE });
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

  return {
    openNewSpace() {
      // A Space being sketched is never thrown away by asking for another: the page comes back to it (one at a time).
      const stage = store.state().newSpace.stage;
      if (stage === "sketch" || stage === "ask") return form({ open: true });
      drafting?.stop();
      epoch++;
      set({ newSpace: { ...NO_NEW_SPACE, open: true } });
      void checkModel();
    },
    closeNewSpace() {
      const stage = store.state().newSpace.stage;
      if (stage === "sketch" || stage === "ask") return form({ open: false }); // the Space goes on being made, and a question waits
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
        // Asked only if not stopped while the Space was read.
        const draft = store.ask(job, () =>
          deps.drafting.space(title, (partial) => {
            areas = shownAreas(`r${spaceId}`, partial.areas);
            drafted();
          }, (said) => {
            thoughts = said;
            drafted();
          }),
        );
        if (!draft) return;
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
    stopAreaDraft(spaceId) {
      const job = store.job("areaDrafts", spaceId);
      if (job) store.end(job);
    },
  };
}
