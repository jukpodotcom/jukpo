/**
 * The tutor: "Explain it simpler" and "Ask anything" on one idea, or on a
 * passage of it the learner selected ("Explain this simpler", "Ask about
 * this"). A reply is
 * written from the idea's lesson and the learner's own note and highlights,
 * streamed as plain text, and shown. Nothing it says is graded, kept in the
 * record or counted as evidence: this module has no way to write the record,
 * and its replies are not read by anything but the learner.
 *
 * Hides: the prompts (prompt.ts), the Standard tier (the Fast one for the comment on a first guess), that a reply arrives in
 * pieces, that a note, a question or a passage the learner chose is data in the message
 * and not part of the instructions, what is read of the record for it
 * (`context`, built by the caller from the lesson, the note and the
 * highlights), and the one state the screen draws (`state()`: nothing yet,
 * streaming, done or failed, the text so far and a sentence for a failure).
 *
 * What a caller may rely on: no method throws; one reply at a time (asking
 * again stops the one under way); `stop` is safe at any moment and leaves the
 * text so far; a reply that is refused or fails leaves `error` and no text of
 * its own; `state()` is a new object after every change and `subscribe` is told.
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
import { ASK_TASK, COMPARE_TASK, EXPLAIN_TASK, passageOf, readReply, request, type TutorContext } from "./prompt";

export { TUTOR_ROWS, ASK_MARKER, ASK_TASK, COMPARE_MARKER, COMPARE_TASK, EXPLAIN_MARKER, EXPLAIN_TASK, MAX_GUESS_CHARS, MAX_HIGHLIGHTS, MAX_LESSON_CHARS, MAX_NOTE_CHARS, MAX_PASSAGE_CHARS, MAX_QUESTION_CHARS, passageOf } from "./prompt";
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
  readonly kind: "explain" | "ask" | "compare";
  /** The learner's question, for "ask". */
  readonly question: string | null;
  /** The passage asked about, as it was sent (`passageOf`); null when the question is about the whole idea. */
  readonly passage: string | null;
  readonly status: "streaming" | "done" | "failed";
  readonly text: string;
  readonly error: string | null;
  /** What the model has thought so far, while it has not begun to write, if the learner allows it. Never kept past the reply. */
  readonly thoughts?: string;
}

export interface Tutor {
  state(): TutorState | null;
  subscribe(listener: () => void): () => void;
  /** The idea again, simpler, or only `passage` of it. The lesson, note and highlights are read when it is called. */
  explain(space: SpaceId, idea: IdeaId, passage?: string | null): Promise<void>;
  /** A question of the learner's about the idea, or about `passage` of it. */
  ask(space: SpaceId, idea: IdeaId, question: string, passage?: string | null): Promise<void>;
  /** A short comment on the learner's first guess at the opening problem beside the lesson just read (Fast tier; never graded, never evidence). */
  compare(space: SpaceId, idea: IdeaId, guess: string): Promise<void>;
  /** Ends the reply under way, keeping the text so far. */
  stop(): void;
  /** Forgets the reply (the page for the idea was left). */
  clear(): void;
}

/** `contextOf` reads what the idea has for the tutor (see context.ts); null if the idea is gone. */
export function createTutor(models: Models, contextOf: (space: SpaceId, idea: IdeaId) => Promise<TutorContext | null>): Tutor {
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
    const base = { space, idea, kind, question: kind === "compare" ? null : question, passage };
    publish({ ...base, status: "streaming", text: "", error: null });
    let stopped = false;
    stopCurrent = () => {
      stopped = true;
    };
    try {
      const known = await contextOf(space, idea);
      if (!alive()) return;
      if (stopped) return publish({ ...base, status: "done", text: "", error: null });
      if (!known) return publish({ ...base, status: "failed", text: "", error: "This idea could not be read." });
      const asked = kind === "explain" ? request.explain(known, passage) : kind === "compare" ? request.compare(known, question ?? "") : request.ask(known, question ?? "", passage);
      let text = "";
      const reply = models.ask(kind === "explain" ? EXPLAIN_TASK : kind === "compare" ? COMPARE_TASK : ASK_TASK, asked.system, asked.messages, {
        about: { name: known.idea.title, space, idea },
        onStatus: onThoughts((thoughts) => {
          if (alive() && !stopped && text === "") publish({ ...base, status: "streaming", text, error: null, thoughts });
        }),
        onText: (piece) => {
          if (!alive() || stopped) return;
          text += piece;
          publish({ ...base, status: "streaming", text, error: null });
        },
      });
      stopCurrent = () => {
        stopped = true;
        reply.stop();
      };
      const { text: whole } = await reply.result;
      if (!alive()) return;
      const read = readReply(whole);
      publish(typeof read === "string" ? { ...base, status: "done", text: read, error: null } : { ...base, status: "failed", text: "", error: read.refused });
    } catch (e) {
      if (!alive()) return;
      const error = toModelError(e);
      // Stopping by the learner is not a failure: what was written stays.
      if (error.code === "STOPPED") return publish({ ...base, status: "done", text: current?.text ?? "", error: null });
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
    compare: (space, idea, guess) => (guess.trim() === "" ? Promise.resolve() : run(space, idea, "compare", guess.trim())),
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
