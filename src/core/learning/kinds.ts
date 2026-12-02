/**
 * The kind of a question, for the label on its card ("Sort into groups", "Write code") and the words that explain it.
 *
 * Hides which fields make which kind, so no screen reads a shape, a `frame` or a type to find out. A plain question has
 * no kind: the activity it is asked in names it.
 *
 * Callers may rely on: `kindOf` and `varietyOf` are pure and total, and a question always has the same kind.
 */
import type { FillGap, Question, TapQuestion } from "../types";

// Read from a question in the record, or one a model has written that has no ids yet.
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
  // A typed spot-the-error question stays plain.
  if (question.type === "spotError" && question.form === "tap" && question.shape === "spot") return "flaw";
  return null;
}

/** The kind, or "plain" for every question that has none; plain questions are told apart by their type instead. */
export const varietyOf = (question: KindFacts): string => kindOf(question) ?? "plain";
