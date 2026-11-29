/**
 * The tutor: "Explain it simpler" and "Ask anything" on one idea, or on a
 * passage of it the learner selected ("Explain this simpler", "Ask about
 * this"). A reply is
 * written from the idea's lesson and the learner's own note and highlights,
 * streamed as plain text, and shown. Nothing it says is graded, kept in the
 * record or counted as evidence: this module has no way to write the record,
 * and its replies are not read by anything but the learner.
 *
 * Hides: the prompts (prompt.ts), the Standard tier, that a reply arrives in
 * pieces, that a note, a question or a passage the learner chose is data in the message
 * and not part of the instructions, what is read of the record for it
 * (`context`, built by the caller from the lesson, the note and the
 * highlights), and the one state the screen draws (`state()`: nothing yet,
 * streaming, done or failed, the text so far and a sentence for a failure, and
 * the thoughts and how long they took, timed by the clock it is given).
 *
 * What a caller may rely on: no method throws; one reply at a time (asking
 * again stops the one under way); `stop` is safe at any moment and leaves the
 * text so far; a reply that is refused or fails leaves `error` and no text of
 * its own (and no thoughts); `thought` is there exactly when `thoughts` is and
 * the thinking is over (the first text came, or the reply ended); `state()` is a
 * new object after every change and `subscribe` is told.
 *
 * Design it twice
 * ---------------
 * Chosen: one small session per window (a state and four intents), like
 * `study`, so a screen reads one object and the reply survives the learner
 * moving between steps of the idea's page. Rejected: a function returning a
 * stream per call and the screen holding the text; each place that shows a
 * reply would own stopping, failing and "one at a time", and a reply would be
 * lost when its step went.
 */
import type { IdeaId, SpaceId } from "../ids";
import { onThoughts, toModelError, type Models } from "../models/models";
import { ASK_TASK, EXPLAIN_TASK, passageOf, readReply, request, type TutorContext } from "./prompt";

export { TUTOR_ROWS, ASK_MARKER, EXPLAIN_MARKER } from "./prompt";
export type { TutorContext } from "./prompt";

/**
 * The two ways to ask about a selection, in the words every place that offers them uses (the floating
 * action, the right-click menu, the panel): ask a question of one's own about it, or have it said simpler.
 */
export const ABOUT_SELECTION = { ask: "Ask about this", explain: "Explain this simpler" } as const;
export type AboutSelection = keyof typeof ABOUT_SELECTION;
export { readContext } from "./context";

export interface TutorState {
  readonly space: SpaceId;
  readonly idea: IdeaId;
  readonly kind: "explain" | "ask";
  /** The learner's question, for "ask". */
  readonly question: string | null;
  /** The passage asked about, as it was sent (`passageOf`); null when the question is about the whole idea. */
  readonly passage: string | null;
  readonly status: "streaming" | "done" | "failed";
  readonly text: string;
  readonly error: string | null;
  /**
   * What the model thought before it began to write, if the learner allows it. Kept for the reply's life (it stays
   * once the text begins, and on a reply that is done) so it can still be read; never kept past it, nor on a failure.
   */
  readonly thoughts?: string;
  /** Once the thinking is over: how long it took, from the call to the first text (or to the end), in whole seconds, at least 1. */
  readonly thought?: { readonly seconds: number };
}

export interface Tutor {
  state(): TutorState | null;
  subscribe(listener: () => void): () => void;
  /** The idea again, simpler, or only `passage` of it. The lesson, note and highlights are read when it is called. */
  explain(space: SpaceId, idea: IdeaId, passage?: string | null): Promise<void>;
  /** A question of the learner's about the idea, or about `passage` of it. */
  ask(space: SpaceId, idea: IdeaId, question: string, passage?: string | null): Promise<void>;
  /** Ends the reply under way, keeping the text so far. */
  stop(): void;
  /** Forgets the reply (the page for the idea was left). */
  clear(): void;
}

/**
 * `contextOf` reads what the idea has for the tutor (see context.ts); null if the idea is gone. `now` is the clock, in
 * milliseconds; the thinking is timed by it and by nothing of the window's.
 */
export function createTutor(models: Models, contextOf: (space: SpaceId, idea: IdeaId) => Promise<TutorContext | null>, now: () => number): Tutor {
  let current: TutorState | null = null;
  let stopCurrent: (() => void) | null = null;
  let turn = 0;
  const listeners = new Set<() => void>();
  const publish = (next: TutorState | null): void => {
    current = next;
    for (const l of listeners) l();
  };

  async function run(space: SpaceId, idea: IdeaId, kind: TutorState["kind"], question: string | null, passage: string | null = null): Promise<void> {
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
    /** The thinking is over: time it once, if there was any. */
    const thinkingOver = (): void => {
      if (thoughts !== undefined && thought === undefined) thought = { seconds: Math.max(1, Math.round((now() - began) / 1000)) };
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
      const { text: whole } = await reply.result;
      if (!alive()) return;
      const read = readReply(whole);
      if (typeof read === "string") done(read);
      else publish({ ...base, status: "failed", text: "", error: read.refused });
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
