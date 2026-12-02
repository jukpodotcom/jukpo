/**
 * The kind of a question, for the one thing that needs it: the label on its
 * card ("Sort into groups", "Write code") and the words that explain it.
 *
 * Hides which fields make which kind, so no screen reads a shape, a `frame` or a
 * type to find out. A plain question (a choice, an order, a match, a spot, a typed
 * answer) has no kind: the activity it is asked in names it. Every kind is one
 * mechanic (how the answer is given and checked) or one framing (the same mechanic
 * asked in a way that suits an idea), and the record stores only what the mechanic
 * needs; the framings are the `frame` field and, for a flaw, the `spotError` type.
 *
 * What a caller may rely on: `kindOf` and `varietyOf` are pure and total, and the same question
 * always has the same kind.
 */
import type { FillGap, Question, TapQuestion } from "../types";

/**
 * What the kind is read from: a question in the record, or one a model has written and the record has not yet given
 * ids.
 */
export interface KindFacts {
  readonly form: Question["form"];
  readonly type: Question["type"];
  readonly frame?: Question["frame"];
  readonly shape?: TapQuestion["shape"];
  readonly reason?: string;
  readonly language?: string;
  readonly gaps?: readonly FillGap[];
}

type QuestionKind = "sort" | "label" | "cloze" | "number" | "reason" | "code" | "predict" | "teach" | "cue" | "flaw";

export function kindOf(question: KindFacts): QuestionKind | null {
  if (question.frame !== undefined) return question.frame;
  if (question.form === "tap") {
    if (question.shape === "sort") return "sort";
    if (question.shape === "label") return "label";
    if (question.reason !== undefined) return "reason";
  }
  if (question.form === "typed" && question.language !== undefined) return "code";
  if (question.form === "fill")
    return question.gaps?.length === 1 && question.gaps[0]?.kind === "number" ? "number" : "cloze";
  // A flaw is a spot question about an explanation that has one: the type that says so. (A typed spot-the-error
  // question stays plain.)
  if (question.type === "spotError" && question.form === "tap" && question.shape === "spot") return "flaw";
  return null;
}

/**
 * Which way a question is asked, for telling questions apart by it: its kind, or "plain" for every question that has
 * none (a choice, an order, a match, a spot, a typed answer are one way here: how a plain question is told apart is the
 * type's business).
 */
export const varietyOf = (question: KindFacts): string => kindOf(question) ?? "plain";
