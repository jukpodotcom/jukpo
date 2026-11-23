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
 * What a caller may rely on: `kindOf` is pure and total, and the same question
 * always has the same kind.
 */
import type { Question } from "../types";

export type QuestionKind = "sort" | "label" | "cloze" | "number" | "reason" | "code";

export function kindOf(question: Question): QuestionKind | null {
  if (question.form === "tap") {
    if (question.shape === "sort") return "sort";
    if (question.shape === "label") return "label";
    if (question.reason !== undefined) return "reason";
  }
  if (question.form === "typed" && question.language !== undefined) return "code";
  if (question.form === "fill") return question.gaps.length === 1 && question.gaps[0]!.kind === "number" ? "number" : "cloze";
  return null;
}
