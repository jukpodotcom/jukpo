/**
 * The lesson's wrap-up: what Explain it asks, by kind of idea, and which key points get one quick question after it.
 * Pure. study.ts draws Explain it with `explainPrompt` and, at Next, asks `recallPoints` which points to put a question
 * to and `recallQuestion` which question; the same rule holds on the idea page and in a sitting, which drives the same
 * session (learning/sitting.ts has no recall round of its own).
 *
 * Hides: the four prompts (made here, never by a model); that the explanation stands in for a recall round, so only a
 * point it got Partly or Not yet, or left out, is asked about again; that nothing is asked while the explanation's
 * marks are still to come (the learner never waits: a miss the late grade shows is the visit's to re-teach and re-ask);
 * and that the question is in another form than the lesson's own: never a card's check or the Explain it itself, a
 * tap or a fill before a typed one.
 *
 * What a caller may rely on: the same arguments give the same answer; nothing here reads the record or the clock.
 */
import type { KeyPointId, QuestionId } from "../ids";
import { nextQuestion } from "../learning/bank";
import type { Rules } from "../learning/rules";
import type { IdeaView } from "../record/replay";
import type { IdeaKind, Mark, Question } from "../types";

/** What Explain it asks, by the kind of idea: in the learner's words for a concept, everything remembered from a cue for a fact, the steps and why for a procedure, the position and its objection for a viewpoint. */
export function explainPrompt(kind: IdeaKind, title: string): string {
  switch (kind) {
    case "fact":
      return `**${title}**\n\nSay everything you remember about it.`;
    case "procedure":
      return `Walk through **${title}**: the steps in order, and why each one is needed.`;
    case "viewpoint":
      return `On **${title}**: state the position, its strongest objection, and what follows from it.`;
    case "concept":
      return `Explain **${title}** in your own words, in two or three sentences.`;
  }
}

/** One key point of the explanation as its feedback has it now: the mark that counts, the model's (or null), the learner's own (or null). */
export interface Explained {
  readonly id: KeyPointId;
  readonly mark: Mark | null;
  readonly model: { readonly mark: Mark | "untested" } | null;
  readonly learner: Mark | null;
}

/**
 * The key points to ask one quick question on after the explanation, in its order: those it got Partly or Not yet, and
 * those it left out. None while some point has no mark yet (the model's grade has not come): nothing is waited for.
 */
export function recallPoints(points: readonly Explained[]): KeyPointId[] {
  const out: KeyPointId[] = [];
  for (const p of points) {
    const shown = p.model ? (p.model.mark === "untested" ? "untested" : (p.mark ?? p.model.mark)) : p.learner;
    if (shown === null) return [];
    if (shown === "partly" || shown === "notYet" || shown === "untested") out.push(p.id);
  }
  return out;
}

/** The quick question on `point`: not a card's check, the explanation's question or one in `exclude`; a tap or a fill if there is one. */
export function recallQuestion(view: Pick<IdeaView, "keyPoints">, point: KeyPointId, now: number, rules: Rules, exclude: readonly QuestionId[]): Question | null {
  const checks = view.keyPoints.flatMap((k) => k.bank.filter((q) => q.card !== undefined).map((q) => q.id));
  const skip = [...exclude, ...checks];
  const typed = view.keyPoints.flatMap((k) => k.bank.filter((q) => q.form === "typed").map((q) => q.id));
  return nextQuestion(view, [point], now, rules, { exclude: [...skip, ...typed] }) ?? nextQuestion(view, [point], now, rules, { exclude: skip });
}
