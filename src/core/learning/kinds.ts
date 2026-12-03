/**
 * The kind of a question, for the label on its card ("Sort into groups", "Write code"), and what History and levels
 * make of its type. Hides which fields make which kind, so no screen reads a shape or `asks`. A plain question has no
 * kind. Callers may rely on: every function here is pure and total, and a question always has the same kind.
 */
import type { Asks } from "../types";
import { mechanicOf, type Mechanic, type MechanicFacts } from "./catalogue";

// Read from a question in the record, or one a model has written that has no ids yet.
export interface KindFacts extends MechanicFacts {
  readonly asks: Asks;
}

type QuestionKind = "sort" | "label" | "cloze" | "number" | "reason" | "code" | "predict" | "teach" | "cue" | "flaw";
/** The mechanics that are a kind of their own, whatever the type. */
const NAMED = ["sort", "label", "reason", "code", "number"] as const satisfies readonly (Mechanic & QuestionKind)[];

export function kindOf(question: KindFacts): QuestionKind | null {
  if (question.asks === "predict" || question.asks === "teach") return question.asks;
  // A recall typed from a bare cue: say everything remembered about it.
  if (question.asks === "recall" && question.form === "typed") return "cue";
  const mechanic = mechanicOf(question);
  if (mechanic === "fill") return "cloze";
  const named = NAMED.find((m) => m === mechanic);
  if (named !== undefined) return named;
  if (question.asks === "critique" && mechanic === "spot") return "flaw";
  return null;
}

/** The kind, or "plain" for every question that has none; plain questions are told apart by their type instead. */
export const varietyOf = (question: KindFacts): string => kindOf(question) ?? "plain";

/** What the predicates below read: a question's type, as the record or a model wrote it. */
interface Typed {
  readonly asks: string;
}

/** A transfer case: the typed case in a new context that Holding needs passed. */
export const isTransfer = (question: Typed): boolean => question.asks === "transfer";

const PROBLEMS: readonly Asks[] = ["perform", "predict", "diagnose", "decide"];
/** A question worked on a case ("Problem" in History), not a transfer case. */
export const isProblem = (question: Typed): boolean => PROBLEMS.some((a) => a === question.asks);

/** A typed answer written for a complete beginner, which a grader credits only in plain words. */
export const forBeginner = (question: Typed): boolean => question.asks === "teach";
