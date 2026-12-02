/**
 * The tutor: "Explain it simpler" and "Ask anything" on one idea, or on a passage the learner selected. A reply is
 * written from the lesson and the learner's own note and highlights, streamed as plain text. Nothing it says is graded
 * or kept in the record: this module has no way to write it.
 *
 * Hides: the prompts (prompt.ts), the Standard tier, that a reply arrives in pieces, that the learner's words are data
 * in the message and not instructions, and the one state a screen draws (`state()`). It is one session per window, so a
 * reply survives the learner moving between steps of the idea's page.
 *
 * Callers may rely on: no method throws; one reply at a time (asking again stops the one under way); `stop` is safe at
 * any moment and leaves the text so far; a failed reply leaves `error` and no text or thoughts; `thought` is there
 * exactly when `thoughts` is and the thinking is over; `state()` is a new object after every change and `subscribe` is
 * told.
 */
import type { IdeaId, SpaceId } from "../ids";
import { onThoughts, toModelError, type Asking } from "../models/models";
import { ASK_TASK, EXPLAIN_TASK, passageOf, readReply, request, type TutorContext } from "./prompt";

export { TUTOR_ROWS, ASK_MARKER, EXPLAIN_MARKER } from "./prompt";
export type { TutorContext } from "./prompt";

// The words every place that offers them uses (the floating action, the right-click menu, the panel).
export const ABOUT_SELECTION = { ask: "Ask about this", explain: "Explain this simpler" } as const;
export type AboutSelection = keyof typeof ABOUT_SELECTION;
export { readContext } from "./context";

export interface TutorState {
  readonly space: SpaceId;
  readonly idea: IdeaId;
  readonly kind: "explain" | "ask";
  readonly question: string | null;
  /** As sent (`passageOf`); null when the question is about the whole idea. */
  readonly passage: string | null;
  readonly status: "streaming" | "done" | "failed";
  readonly text: string;
  readonly error: string | null;
  /** Kept for the reply's life so it can still be read; not on a failure. */
  readonly thoughts?: string;
  /** Once the thinking is over: whole seconds from the call to the first text (or the end), at least 1. */
  readonly thought?: { readonly seconds: number };
}

export interface Tutor {
  state(): TutorState | null;
  subscribe(listener: () => void): () => void;
  /** The lesson, note and highlights are read when it is called. */
  explain(space: SpaceId, idea: IdeaId, passage?: string | null): Promise<void>;
  ask(space: SpaceId, idea: IdeaId, question: string, passage?: string | null): Promise<void>;
  stop(): void;
  clear(): void;
}

/** `contextOf` is null if the idea is gone; `now` (ms) times the thinking. */
export function createTutor(
  models: Asking,
  contextOf: (space: SpaceId, idea: IdeaId) => Promise<TutorContext | null>,
  now: () => number,
): Tutor {
  let current: TutorState | null = null;
  let stopCurrent: (() => void) | null = null;
  let turn = 0;
  const listeners = new Set<() => void>();
  const publish = (next: TutorState | null): void => {
    current = next;
    for (const l of listeners) l();
  };

  async function run(
    space: SpaceId,
    idea: IdeaId,
    kind: TutorState["kind"],
    question: string | null,
    passage: string | null = null,
  ): Promise<void> {
    stopCurrent?.();
    const mine = ++turn;
    const alive = () => turn === mine;
    const base = { space, idea, kind, question, passage };
    publish({ ...base, status: "streaming", text: "", error: null });
    let stopped = false;
    let text = "";
    let thoughts: string | undefined;
    let thought: TutorState["thought"];
    let began = 0;
    const thinkingOver = (): void => {
      if (thoughts !== undefined && thought === undefined)
        thought = { seconds: Math.max(1, Math.round((now() - began) / 1000)) };
    };
    const mind = () => ({ ...(thoughts !== undefined && { thoughts }), ...(thought && { thought }) });
    const done = (written: string): void => {
      thinkingOver();
      publish({ ...base, status: "done", text: written, error: null, ...mind() });
    };
    stopCurrent = () => {
      stopped = true;
    };
    try {
      const known = await contextOf(space, idea);
      if (!alive()) return;
      if (stopped) return done("");
      if (!known) return publish({ ...base, status: "failed", text: "", error: "This idea could not be read." });
      const asked = kind === "explain" ? request.explain(known, passage) : request.ask(known, question ?? "", passage);
      began = now();
      const reply = models.ask(kind === "explain" ? EXPLAIN_TASK : ASK_TASK, asked.system, asked.messages, {
        about: { name: known.idea.title, space, idea },
        read: readReply,
        onStatus: onThoughts((next) => {
          if (!alive() || stopped || text !== "") return;
          thoughts = next;
          publish({ ...base, status: "streaming", text, error: null, ...mind() });
        }),
        onText: (piece) => {
          if (!alive() || stopped) return;
          if (text === "") thinkingOver();
          text += piece;
          publish({ ...base, status: "streaming", text, error: null, ...mind() });
        },
      });
      stopCurrent = () => {
        stopped = true;
        reply.stop();
      };
      const { value } = await reply.result;
      if (!alive()) return;
      done(value);
    } catch (e) {
      if (!alive()) return;
      const error = toModelError(e);
      // Stopping by the learner is not a failure: what was written stays.
      if (error.code === "STOPPED") return done(current?.text ?? "");
      publish({ ...base, status: "failed", text: "", error: error.message });
    }
  }

  return {
    state: () => current,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    explain: (space, idea, passage) => run(space, idea, "explain", null, passageOf(passage)),
    ask(space, idea, question, passage) {
      return question.trim() === "" ? Promise.resolve() : run(space, idea, "ask", question.trim(), passageOf(passage));
    },
    stop() {
      stopCurrent?.();
    },
    clear() {
      turn++;
      stopCurrent?.();
      stopCurrent = null;
      publish(null);
    },
  };
}
