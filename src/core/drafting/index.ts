/**
 * Drafting: asking a model for the first shape of a Space, an area's ideas and
 * the bridges between ideas, and getting typed drafts back.
 *
 * This directory is the one place that knows what the model is asked and how
 * it must answer: every prompt, every reply's schema, the preview of a reply
 * still streaming, and the checks a finished reply passes. The learning
 * design's phase L (drafting by idea kind) replaces it without touching the
 * UI or the workspace, which see only `Drafting`, the drafts, and `ModelError`.
 *
 * Hides: tiers (Standard drafts a Space and an area; Fast judges bridges), the
 * json flag, streaming, and that a reply is never trusted: `result` resolves
 * with a validated draft or rejects with a `ModelError` (code `INVALID` and a
 * sentence for the learner when the reply was not what was asked for, the
 * provider's own code otherwise). Nothing here writes the record; that is
 * `../spaces.ts`, after `result` has resolved.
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
 * types would be a union the caller must narrow, and phase L's change (new
 * kinds of idea) would still edit every registered kind.
 */
import type { ChatMessage } from "../port";
import { ModelError, type Models } from "../models";
import { BRIDGES_TASK, bridgesRequest, readBridgeDrafts, type BridgeDraft } from "./bridges";
import { IDEAS_TASK, ideasRequest, previewIdeas, readIdeasDraft, type IdeaDraft, type IdeasDraft, type IdeasInput } from "./ideas";
import type { Candidate } from "./shortlist";
import { SPACE_TASK, previewSpace, readSpaceDraft, spaceRequest, type SpaceDraft, type SpacePreview } from "./space";

export type { AreaDraft, SpaceDraft, SpacePreview } from "./space";
export type { Backlink, IdeaDraft, IdeasDraft, IdeasInput } from "./ideas";
export type { BridgeDraft } from "./bridges";
export type { Candidate, IdeaRef } from "./shortlist";
export { shortlist, MAX_PAIRS } from "./shortlist";
export { MAX_TITLE } from "./space";

/** A draft under way. */
export interface Drafted<T> {
  readonly result: Promise<T>;
  stop(): void;
}

export interface Drafting {
  /** A title and areas for what the learner wants to learn (Standard tier). */
  space(goal: string, onPartial: (draft: SpacePreview) => void): Drafted<SpaceDraft>;
  /** The ideas of one area (Standard tier). `known` are the titles of ideas the Space already has. */
  ideas(input: IdeasInput, onPartial: (ideas: readonly IdeaDraft[]) => void): Drafted<IdeasDraft>;
  /** The bridges the model chooses among the shortlisted pairs (Fast tier). Asks nothing, and costs nothing, for no pairs. */
  bridges(pairs: readonly Candidate[]): Drafted<BridgeDraft[]>;
}

export function createDrafting(models: Models): Drafting {
  /** One streamed, validated reply: `read` turns the whole text into a draft or a reason. */
  function run<T, P>(task: string, tier: "fast" | "standard", request: { system: string; messages: readonly ChatMessage[] }, preview: ((text: string) => P) | null, onPartial: (partial: P) => void, read: (text: string) => T | string): Drafted<T> {
    let text = "";
    let settled = false;
    let last = "";
    const reply = models.ask(task, tier, request.system, request.messages, {
      json: true,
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
    const result = reply.result.then((whole) => {
      const done = read(whole);
      if (typeof done === "string") throw new ModelError("INVALID", done);
      return done;
    });
    void result.then(() => (settled = true), () => (settled = true));
    return { result, stop: () => reply.stop() };
  }

  return {
    space: (goal, onPartial) => run(SPACE_TASK, "standard", spaceRequest(goal), previewSpace, onPartial, (t) => readSpaceDraft(t, goal)),
    ideas: (input, onPartial) => run(IDEAS_TASK, "standard", ideasRequest(input), previewIdeas, onPartial, (t) => readIdeasDraft(t, input.known, input.links)),
    bridges(pairs) {
      if (pairs.length === 0) return { result: Promise.resolve([]), stop() {} };
      return run(BRIDGES_TASK, "fast", bridgesRequest(pairs), null, () => {}, (t) => readBridgeDrafts(t, pairs));
    },
  };
}
