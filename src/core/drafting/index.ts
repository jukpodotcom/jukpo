/**
 * Drafting: asking a model for the first shape of a Space, an area's ideas, an idea the learner names and
 * the bridges between ideas, and getting typed drafts back.
 *
 * This directory is the one place that knows what the model is asked and how
 * it must answer: every prompt, every reply's schema, the preview of a reply
 * still streaming, and the checks a finished reply passes. Drafting by
 * idea kind can replace it without touching the
 * UI or the workspace, which see only `Drafting`, the drafts, and `ModelError`.
 *
 * Hides: tiers (Standard drafts a Space, an area and an added idea; Fast judges bridges), the
 * json flag, streaming, and that a reply is never trusted: `result` resolves
 * with a validated draft or rejects with a `ModelError` (code `INVALID` and a
 * sentence for the learner when the reply was not what was asked for, the
 * provider's own code otherwise). Nothing here writes the record; that is
 * `../spaces/spaces.ts`, after `result` has resolved.
 *
 * What a caller may rely on: `stop()` is safe at any moment, and ends the
 * reply with `STOPPED`; `onPartial` is called with what the reply has said so
 * far, only when it grew, and never after `result` has settled.
 *
 * Design it twice
 * ---------------
 * Chosen: three functions, each returning `{ result, stop }` with a typed
 * preview callback, because the three drafts differ in input and output and
 * share only streaming and failure. Rejected: one generic `draft(kind, input)`
 * with a registry of kinds. It would be one entry point to learn, but its
 * types would be a union the caller must narrow, and drafting by idea kind (new
 * kinds of idea) would still edit every registered kind.
 */
import type { ChatMessage } from "../port";
import { ModelError, onThoughts, RANK, type Models } from "../models/models";
import type { ModelRef } from "../types";
import type { About, SystemPrompt, TaskId, TaskInfo } from "../models/tasks";
import { BRIDGES_ROWS, BRIDGES_TASK, bridgesRequest, readBridgeDrafts, type BridgeDraft } from "./bridges";
import { IDEAS_ROWS, IDEAS_TASK, REDRAFT_TASK, finishIdeas, ideasRequest, keptOf, tidiedArea, previewIdeas, redraftRequest, refusedOf, screenIdeas, screenReplacements, type IdeaDraft, type IdeasDraft, type IdeasInput, type Replacements } from "./ideas";
import { IDEA_ROWS, IDEA_TASK, ideaRequest, previewIdea, screenIdea, tooBig, type IdeaInput } from "./idea";
import { OVERVIEW_ROWS, OVERVIEW_TASK, overviewRequest, readOverview, type OverviewDraft, type OverviewInput } from "./overview";
import type { Candidate } from "./shortlist";
import { AREA_SPLIT_TASK, IDEA_SPLIT_TASK, SPACE_SPLIT_TASK, SPLIT_ROWS, areaSplitRequest, ideaSplitRequest, readAreaSplit, readIdeaSplit, readSpaceSplit, spaceSplitRequest, type AreaSplitInput, type AreaSplitPlan, type IdeaSplitInput, type IdeaSplitPlan, type SpaceSplitInput, type SpaceSplitPlan } from "./splits";
import { SPACE_ROWS, SPACE_TASK, previewSpace, readSpaceDraft, readSpaceReply, spaceRequest, type SpaceAsking, type SpaceDraft, type SpacePreview, type SpaceReply } from "./space";

export type { AreaDraft, SpaceAsking, SpaceDraft, SpacePreview, SpaceQuestion, SpaceReply } from "./space";
export type { Backlink, IdeaDraft, IdeasDraft, IdeasInput } from "./ideas";
export type { OverviewDraft, OverviewInput } from "./overview";
export type { IdeaInput } from "./idea";
export { IDEA_MARKER, MAX_IDEA_LINE, MAX_IDEA_NAME } from "./idea";
export type { BridgeDraft } from "./bridges";
export type { Candidate, IdeaRef } from "./shortlist";
export { shortlist, MAX_PAIRS } from "./shortlist";
export { MAX_AREA_LINE, MAX_TITLE, SPACE_MARKER } from "./space";
export { SANE_IDEAS } from "./ideas";
export type { AreaSplitInput, AreaSplitPlan, IdeaSplitInput, IdeaSplitPlan, SpaceSplitInput, SpaceSplitPlan } from "./splits";
export { AREA_SPLIT_MARKER, IDEA_SPLIT_MARKER, SPACE_SPLIT_MARKER } from "./splits";
export { OVERVIEW_MARKER } from "./overview";
export { AREA_NAMED, REDRAFT_MARKER } from "./ideas";

/** A draft under way. */
export interface Drafted<T> {
  readonly result: Promise<T>;
  stop(): void;
}

export interface Drafting {
  /** A title and areas for what the learner wants to learn (Standard tier). */
  space(goal: string, onPartial: (draft: SpacePreview) => void, onThinking?: (thoughts: string) => void): Drafted<SpaceDraft>;
  /**
   * The same request when the line may be too broad: the reply is a plan, or (only if `asking.mayAsk`) a question with 2 to 4 focused
   * Spaces to start with. `asking.from` is the line a picked part came from.
   */
  spaceOrAsk(goal: string, asking: SpaceAsking, onPartial: (draft: SpacePreview) => void, onThinking?: (thoughts: string) => void): Drafted<SpaceReply>;
  /**
   * The ideas of one area (Standard tier). `known` are the titles of ideas the Space already has. Ideas that fail the size test are
   * redrafted once, in a second call; what is still refused is dropped. For an area the learner named (`named`), the draft also
   * carries its name tidied, if the reply fixed it.
   */
  ideas(input: IdeasInput, onPartial: (ideas: readonly IdeaDraft[]) => void, onThinking?: (thoughts: string) => void): Drafted<IdeasDraft>;
  /**
   * One idea the learner named, in an area (Standard tier): its key points and the rest, drafted within the Space and the area.
   * The title is the learner's, or their name with its spelling, capitals and spacing fixed (`tidy.ts`). A draft the size test refuses is asked for once more with the reasons; refused again, it fails
   * with `INVALID` and a sentence for the learner.
   */
  idea(input: IdeaInput, onPartial: (idea: IdeaDraft) => void, onThinking?: (thoughts: string) => void): Drafted<IdeaDraft>;
  /** (`onThinking` hears what the model has thought so far, whenever it grows, if the learner allows it; see `onThoughts`.) */
  /** The Space's big picture, with the model that wrote it (as the call reports it), about two minutes of reading (Standard tier), asked for as the learner's own work (no rank: it is part of making the Space). */
  overview(input: OverviewInput): Drafted<OverviewDraft & { readonly by: ModelRef }>;
  /** How to divide an idea's key points, an area's ideas or a Space's areas (Standard tier): a plan that places each exactly once, shown before the learner says yes. */
  splitIdea(input: IdeaSplitInput): Drafted<IdeaSplitPlan>;
  splitArea(input: AreaSplitInput): Drafted<AreaSplitPlan>;
  splitSpace(input: SpaceSplitInput): Drafted<SpaceSplitPlan>;
  /** The bridges the model chooses among the shortlisted pairs (Fast tier), as automatic work of `work`'s live rank. Asks nothing, and costs nothing, for no pairs. */
  bridges(pairs: readonly Candidate[], work?: { readonly rank: () => number }): Drafted<BridgeDraft[]>;
}

export function createDrafting(models: Models): Drafting {
  /** One streamed, validated reply: `read` turns the whole text into a draft or a reason. */
  function run<T, P>(task: TaskId, request: { system: SystemPrompt; messages: readonly ChatMessage[] }, about: About, preview: ((text: string) => P) | null, onPartial: (partial: P) => void, read: (text: string, by: ModelRef) => T | string, json = true, onThinking?: (thoughts: string) => void, work?: { readonly rank: () => number }): Drafted<T> {
    let text = "";
    let settled = false;
    let last = "";
    const reply = models.ask(task, request.system, request.messages, {
      json,
      about,
      ...(work ? { work, onRestart: () => { text = ""; last = ""; } } : {}),
      ...(onThinking ? { onStatus: onThoughts((t) => !settled && onThinking(t)) } : {}),
      onText: (piece) => {
        text += piece;
        if (!preview || settled) return;
        const partial = preview(text);
        const key = JSON.stringify(partial);
        if (key === last) return;
        last = key;
        onPartial(partial);
      },
    });
    const result = reply.result.then(({ text: whole, by }) => {
      return models.checked(task, read(whole, by));
    });
    void result.then(() => (settled = true), () => (settled = true));
    return { result, stop: () => reply.stop() };
  }

  return {
    space: (goal, onPartial, onThinking) => run(SPACE_TASK, spaceRequest(goal), {}, previewSpace, onPartial, (t) => readSpaceDraft(t, goal), true, onThinking),
    spaceOrAsk: (goal, asking, onPartial, onThinking) => run(SPACE_TASK, spaceRequest(goal, asking), {}, previewSpace, onPartial, (t) => readSpaceReply(t, goal, asking.mayAsk === true), true, onThinking),
    ideas(input, onPartial, onThinking) {
      let current: { stop(): void } | null = null;
      let stopped = false;
      const result = (async () => {
        const first = run(IDEAS_TASK, ideasRequest(input), { name: input.area.title }, previewIdeas, onPartial, screenIdeas, true, onThinking);
        current = first;
        const screened = await first.result;
        // One redraft for the ideas the size test refused. If it fails the refused ideas are simply dropped, but a stop is the learner's and ends it all.
        const refused = refusedOf(screened);
        let replacements: Replacements = [];
        if (refused.length > 0) {
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
          const second = run(REDRAFT_TASK, redraftRequest(input, keptOf(screened), refused), { name: input.area.title }, null, () => {}, screenReplacements, true, onThinking);
          current = second;
          replacements = await second.result.catch((e: unknown) => {
            if (e instanceof ModelError && e.code === "STOPPED") throw e;
            return [];
          });
        }
        const done = finishIdeas(screened, replacements, input.known, input.links);
        if (typeof done === "string") throw new ModelError("INVALID", done);
        return { ...done, tidied: tidiedArea(input, screened) };
      })();
      return { result, stop: () => ((stopped = true), current?.stop()) };
    },
    idea(input, onPartial, onThinking) {
      let current: { stop(): void } | null = null;
      let stopped = false;
      // The second ask is the last: a draft it brings that the size test refuses is a failed call (so the work feed says so), not a draft.
      const ask = (refused: readonly string[]) => {
        const read = (t: string) => {
          const got = screenIdea(t, input);
          return refused.length > 0 && typeof got !== "string" && "refused" in got ? tooBig(input.title) : got;
        };
        const one = run(IDEA_TASK, ideaRequest(input, refused), { name: input.title }, (t) => previewIdea(t, input.title), onPartial, read, true, onThinking);
        current = one;
        return one.result;
      };
      const result = (async () => {
        const first = await ask([]);
        if ("draft" in first) return first.draft;
        // The one second ask, as an area's redraft: the reasons go back as data.
        if (stopped) throw new ModelError("STOPPED", "Stopped.");
        const second = await ask(first.refused);
        if ("draft" in second) return second.draft;
        throw new ModelError("INVALID", tooBig(input.title));
      })();
      return { result, stop: () => ((stopped = true), current?.stop()) };
    },
    // The learner's work, not automatic: the big picture is part of making the Space (`spaces.ts`).
    overview: (input) => run(OVERVIEW_TASK, overviewRequest(input), { name: input.space }, null, () => {}, (t, by) => { const d = readOverview(t); return typeof d === "string" ? d : { ...d, by }; }, false),
    splitIdea: (input) => run(IDEA_SPLIT_TASK, ideaSplitRequest(input), { name: input.title }, null, () => {}, (t) => readIdeaSplit(t, input)),
    splitArea: (input) => run(AREA_SPLIT_TASK, areaSplitRequest(input), { name: input.title }, null, () => {}, (t) => readAreaSplit(t, input)),
    splitSpace: (input) => run(SPACE_SPLIT_TASK, spaceSplitRequest(input), { name: input.title }, null, () => {}, (t) => readSpaceSplit(t, input)),
    bridges(pairs, work = { rank: () => RANK.onScreen }) {
      if (pairs.length === 0) return { result: Promise.resolve([]), stop() {} };
      return run(BRIDGES_TASK, bridgesRequest(pairs), {}, null, () => {}, (t) => readBridgeDrafts(t, pairs), true, undefined, work);
    },
  };
}

/** Drafting's rows of the task table, in Settings' order (the core's entry assembles the table). */
export const DRAFTING_ROWS: readonly TaskInfo[] = [...SPACE_ROWS, ...IDEAS_ROWS, ...IDEA_ROWS, ...OVERVIEW_ROWS, ...BRIDGES_ROWS, ...SPLIT_ROWS];
