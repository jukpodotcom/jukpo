/**
 * Drafting: asking a model for the first shape of a Space, an area's ideas, an idea the learner names, splits and the
 * bridges between ideas, and getting typed drafts back. The one place that knows what the model is asked and how it
 * must answer; the UI and the workspace see only `Drafting`, the drafts and `ModelError`.
 *
 * Hides tiers and that a reply is never trusted: `result` resolves with a validated draft or rejects with a
 * `ModelError` (`INVALID` with a sentence for the learner, or the provider's own code). Nothing here writes the record.
 *
 * Callers may rely on: `stop()` is safe at any moment and ends the reply with `STOPPED`; `onPartial` is called only
 * when the reply grew, and never after `result` has settled.
 *
 * Design it twice: one function per draft, each returning `{ result, stop }`, because the drafts differ in input and
 * output and share only streaming and failure (`models/streamed.ts`). Rejected: one generic `draft(kind, input)` over a
 * registry of kinds, whose types would be a union every caller must narrow.
 */
import { ModelError, NEAR, Refusal, onThoughts, type Asking, type Work } from "../models/models";
import { streamed, type StreamedOptions } from "../models/streamed";
import type { ModelRef } from "../types";
import { iconShortlist, type IconShortlist } from "../look/style";
import type { SystemPrompt, TaskId, TaskInfo } from "../models/tasks";
import type { ChatMessage } from "../port";
import { BRIDGES_ROWS, BRIDGES_TASK, bridgesRequest, readBridgeDrafts, type BridgeDraft } from "./bridges";
import {
  IDEAS_ROWS,
  IDEAS_TASK,
  REDRAFT_TASK,
  finishIdeas,
  ideasRequest,
  keptOf,
  tidiedArea,
  previewIdeas,
  redraftRequest,
  refusedOf,
  screenIdeas,
  screenReplacements,
  type IdeaDraft,
  type IdeasDraft,
  type IdeasInput,
  type Replacements,
} from "./ideas";
import { IDEA_ROWS, IDEA_TASK, ideaRequest, previewIdea, screenIdea, tooBig, type IdeaInput } from "./idea";
import {
  OVERVIEW_ROWS,
  OVERVIEW_TASK,
  overviewRequest,
  readOverview,
  type OverviewDraft,
  type OverviewInput,
} from "./overview";
import type { Candidate } from "./shortlist";
import {
  AREA_SPLIT_TASK,
  IDEA_SPLIT_TASK,
  SPACE_SPLIT_TASK,
  SPLIT_ROWS,
  areaSplitRequest,
  ideaSplitRequest,
  readAreaSplit,
  readIdeaSplit,
  readSpaceSplit,
  spaceSplitRequest,
  type AreaSplitInput,
  type AreaSplitPlan,
  type IdeaSplitInput,
  type IdeaSplitPlan,
  type SpaceSplitInput,
  type SpaceSplitPlan,
} from "./splits";
import {
  SPACE_ROWS,
  SPACE_TASK,
  previewSpace,
  readSpaceDraft,
  readSpaceReply,
  spaceRequest,
  type SpaceAsking,
  type SpaceDraft,
  type SpacePreview,
  type SpaceReply,
} from "./space";

export type { SpaceQuestion } from "./space";
export type { IdeaDraft } from "./ideas";
export { IDEA_MARKER, MAX_IDEA_LINE, MAX_IDEA_NAME } from "./idea";
export { shortlist } from "./shortlist";
export { MAX_AREA_LINE, MAX_TITLE, SPACE_MARKER } from "./space";
export { SANE_IDEAS } from "./ideas";
export { AREA_SPLIT_MARKER, IDEA_SPLIT_MARKER, SPACE_SPLIT_MARKER } from "./splits";
export { OVERVIEW_MARKER } from "./overview";
export { AREA_NAMED, REDRAFT_MARKER } from "./ideas";

interface Drafted<T> {
  readonly result: Promise<T>;
  stop(): void;
}

/** `onThinking` hears what the model has thought so far, if the learner allows it (see `onThoughts`). */
export interface Drafting {
  /** A title and areas for what the learner wants to learn (Standard tier). */
  space(
    goal: string,
    onPartial: (draft: SpacePreview) => void,
    onThinking?: (thoughts: string) => void,
  ): Drafted<SpaceDraft>;
  /** As `space`, but a line that may be too broad can get a question of 2 to 4 focused Spaces (if `asking.mayAsk`). */
  spaceOrAsk(
    goal: string,
    asking: SpaceAsking,
    onPartial: (draft: SpacePreview) => void,
    onThinking?: (thoughts: string) => void,
  ): Drafted<SpaceReply>;
  /** The ideas of one area (Standard tier). Ideas refused by the size test are redrafted once, then dropped. */
  ideas(
    input: IdeasInput,
    onPartial: (ideas: readonly IdeaDraft[]) => void,
    onThinking?: (thoughts: string) => void,
  ): Drafted<IdeasDraft>;
  /** One idea the learner named (Standard tier). Refused twice by the size test, it fails with `INVALID`. */
  idea(
    input: IdeaInput,
    onPartial: (idea: IdeaDraft) => void,
    onThinking?: (thoughts: string) => void,
  ): Drafted<IdeaDraft>;
  /** The Space's big picture, with the model that wrote it (Standard tier). Without `work`, it is asked for. */
  overview(input: OverviewInput, work?: Work): Drafted<OverviewDraft & { readonly by: ModelRef }>;
  /** A plan placing each key point, idea or area exactly once (Standard tier), shown before the learner says yes. */
  splitIdea(input: IdeaSplitInput): Drafted<IdeaSplitPlan>;
  splitArea(input: AreaSplitInput): Drafted<AreaSplitPlan>;
  splitSpace(input: SpaceSplitInput): Drafted<SpaceSplitPlan>;
  /** The bridges the model chooses among the shortlisted pairs (Fast tier). Asks nothing for no pairs. */
  bridges(pairs: readonly Candidate[], work?: Work): Drafted<BridgeDraft[]>;
}

/** A Space's request offers catalogue icons, so it waits for the shortlist; an earlier stop asks nothing. */
function withIcons<T>(start: (icons: IconShortlist) => Drafted<T>): Drafted<T> {
  let stopped = false;
  let current: Drafted<T> | null = null;
  const result = iconShortlist().then((icons) => {
    if (stopped) throw new ModelError("STOPPED", "Stopped.");
    current = start(icons);
    return current.result;
  });
  return {
    result,
    stop() {
      stopped = true;
      current?.stop();
    },
  };
}

export function createDrafting(models: Asking): Drafting {
  const draft = <T, P = never>(
    task: TaskId,
    request: { readonly system: SystemPrompt; readonly messages: readonly ChatMessage[] },
    options: StreamedOptions<T, P>,
  ): Drafted<T> => {
    const reply = streamed(models, task, request, options);
    return { result: reply.result.then(({ value }) => value), stop: reply.stop };
  };
  const thinking = (onThinking: ((thoughts: string) => void) | undefined) =>
    onThinking ? { onStatus: onThoughts(onThinking) } : {};

  return {
    space: (goal, onPartial, onThinking) =>
      withIcons((icons) =>
        draft(SPACE_TASK, spaceRequest(goal, icons), {
          about: {},
          preview: { of: previewSpace, show: onPartial },
          read: (t) => readSpaceDraft(t, icons, goal),
          ...thinking(onThinking),
        }),
      ),
    spaceOrAsk: (goal, asking, onPartial, onThinking) =>
      withIcons((icons) =>
        draft(SPACE_TASK, spaceRequest(goal, icons, asking), {
          about: {},
          preview: { of: previewSpace, show: onPartial },
          read: (t) => readSpaceReply(t, icons, goal, asking.mayAsk === true),
          ...thinking(onThinking),
        }),
      ),
    ideas(input, onPartial, onThinking) {
      let current: { stop(): void } | null = null;
      let stopped = false;
      const result = (async () => {
        const first = draft(IDEAS_TASK, ideasRequest(input), {
          about: { name: input.area.title },
          preview: { of: previewIdeas, show: onPartial },
          read: (t) => screenIdeas(t, input.known),
          ...thinking(onThinking),
        });
        current = first;
        const screened = await first.result;
        // One redraft for refused ideas. If it fails they are dropped, but a stop ends it all.
        const refused = refusedOf(screened);
        let replacements: Replacements = [];
        if (refused.length > 0) {
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
          const second = draft(REDRAFT_TASK, redraftRequest(input, keptOf(screened), refused), {
            about: { name: input.area.title },
            read: (t) => screenReplacements(t, input.known),
            ...thinking(onThinking),
          });
          current = second;
          replacements = await second.result.catch((e: unknown) => {
            if (e instanceof ModelError && e.code === "STOPPED") throw e;
            return [];
          });
        }
        const done = finishIdeas(screened, replacements, input.known, input.links);
        if (done instanceof Refusal) throw new ModelError("INVALID", done.why);
        return { ...done, tidied: tidiedArea(input, screened) };
      })();
      return { result, stop: () => ((stopped = true), current?.stop()) };
    },
    idea(input, onPartial, onThinking) {
      let current: { stop(): void } | null = null;
      let stopped = false;
      // The second ask is the last: a draft it brings that the size test refuses is INVALID. The model work feed still
      // shows the call answered, since the refusal is the task's, not the call's.
      const ask = (refused: readonly string[]) => {
        const read = (t: string) => {
          const got = screenIdea(t, input);
          return refused.length > 0 && !(got instanceof Refusal) && "refused" in got
            ? new Refusal(tooBig(input.title))
            : got;
        };
        const one = draft(IDEA_TASK, ideaRequest(input, refused), {
          about: { name: input.title },
          preview: { of: (t) => previewIdea(t, input.title), show: onPartial },
          read,
          ...thinking(onThinking),
        });
        current = one;
        return one.result;
      };
      const result = (async () => {
        const first = await ask([]);
        if ("draft" in first) return first.draft;
        if (stopped) throw new ModelError("STOPPED", "Stopped.");
        const second = await ask(first.refused);
        if ("draft" in second) return second.draft;
        throw new ModelError("INVALID", tooBig(input.title));
      })();
      return { result, stop: () => ((stopped = true), current?.stop()) };
    },
    // Part of making the Space, so the learner's work unless a caller says otherwise.
    overview: (input, work) =>
      draft(OVERVIEW_TASK, overviewRequest(input), {
        about: { name: input.space },
        read: (t, by) => {
          const d = readOverview(t);
          return d instanceof Refusal ? d : { ...d, by };
        },
        work,
      }),
    splitIdea: (input) =>
      draft(IDEA_SPLIT_TASK, ideaSplitRequest(input), {
        about: { name: input.title },
        read: (t) => readIdeaSplit(t, input),
      }),
    splitArea: (input) =>
      draft(AREA_SPLIT_TASK, areaSplitRequest(input), {
        about: { name: input.title },
        read: (t) => readAreaSplit(t, input),
      }),
    splitSpace: (input) =>
      draft(SPACE_SPLIT_TASK, spaceSplitRequest(input), {
        about: { name: input.title },
        read: (t) => readSpaceSplit(t, input),
      }),
    bridges(pairs, work: Work = { demand: () => "ahead", distance: () => NEAR.space }) {
      if (pairs.length === 0) return { result: Promise.resolve([]), stop() {} };
      return draft(BRIDGES_TASK, bridgesRequest(pairs), { about: {}, read: (t) => readBridgeDrafts(t, pairs), work });
    },
  };
}

/** In Settings' order. */
export const DRAFTING_ROWS: readonly TaskInfo[] = [
  ...SPACE_ROWS,
  ...IDEAS_ROWS,
  ...IDEA_ROWS,
  ...OVERVIEW_ROWS,
  ...BRIDGES_ROWS,
  ...SPLIT_ROWS,
];
