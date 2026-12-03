/**
 * The catalogue of question types: which types test which kind of content, best first, and which mechanics may carry
 * each, so a "why" is never a bare choice and a recall never has options to recognise. The one place, with
 * learning/kinds.ts, that reads a question's `asks`. Callers may rely on: every type in `ASKS` has at least one
 * mechanic, every target kind at least two types, and `asksOf` narrows any word read from disk.
 */
import {
  ASKS,
  TARGET_KINDS,
  type Asks,
  type FillGap,
  type IdeaKind,
  type Question,
  type TapShape,
  type TargetKind,
} from "../types";

/** The types that test each kind of content, best first. */
export const FITS: Readonly<Record<TargetKind, readonly Asks[]>> = {
  term: ["recall", "classify", "teach"],
  distinction: ["classify", "critique", "explain"],
  mechanism: ["explain", "predict", "diagnose", "critique"],
  procedure: ["perform", "predict", "diagnose"],
  tradeoff: ["decide", "predict", "critique"],
  code: ["write", "predict", "diagnose"],
};

/** The kind of content an idea's key points usually are: a target of no known kind is taken as this. */
const USUAL: Readonly<Record<IdeaKind, TargetKind>> = {
  fact: "term",
  concept: "mechanism",
  procedure: "procedure",
  viewpoint: "tradeoff",
};

/** The kind of content a word names, or the idea's usual kind for a word this version does not know. */
export const targetKindOf = (word: unknown, idea: IdeaKind): TargetKind =>
  TARGET_KINDS.find((k) => k === word) ?? USUAL[idea];

/**
 * The type a target of `kind` is asked next, given the types its questions already ask: the first of its row with the
 * fewest, so its first question is its best fit and a refill varies the type before it repeats one.
 */
export function askFor(kind: TargetKind, asked: readonly Asks[]): Asks {
  const row = FITS[kind];
  const uses = (a: Asks) => asked.filter((x) => x === a).length;
  return row.reduce((best, a) => (uses(a) < uses(best) ? a : best));
}

/** The types asked of one key point in practice: every type that fits some kind of content. */
export const PRACTICE_ASKS: readonly Asks[] = ASKS.filter((a) => Object.values(FITS).some((fit) => fit.includes(a)));

/** How an answer is given and checked, as far as a type cares: a tap's shape, a reasoned choice, code, a number. */
export type Mechanic = TapShape | "reason" | "typed" | "code" | "fill" | "number";

/** Read from a question in the record, or one a model has written that has no ids yet. */
export interface MechanicFacts {
  readonly form: Question["form"];
  readonly shape?: TapShape;
  readonly reason?: string;
  readonly language?: string;
  readonly gaps?: readonly FillGap[];
}

export function mechanicOf(q: MechanicFacts): Mechanic {
  if (q.form === "typed") return q.language === undefined ? "typed" : "code";
  if (q.form === "fill") return q.gaps?.length === 1 && q.gaps[0]?.kind === "number" ? "number" : "fill";
  if (q.shape === undefined || q.shape === "choose") return q.reason === undefined ? "choose" : "reason";
  return q.shape;
}

/** Which mechanics carry each type, best first. A type graded on its why is never a bare choice. */
export const CARRIERS: Readonly<Record<Asks, readonly Mechanic[]>> = {
  recall: ["fill", "number", "typed"],
  classify: ["sort", "match", "choose"],
  explain: ["typed", "reason"],
  predict: ["choose", "fill", "number", "typed"],
  diagnose: ["typed", "reason", "spot"],
  perform: ["order", "number", "label"],
  decide: ["typed", "reason"],
  critique: ["spot", "typed"],
  teach: ["typed"],
  write: ["code"],
  transfer: ["typed"],
  whole: ["typed"],
};

export const carries = (asks: Asks, q: MechanicFacts): boolean => CARRIERS[asks].includes(mechanicOf(q));

/** The types a lesson card's check may ask: those the app marks by itself that fit right after a card. */
export const CHECK_ASKS: readonly Asks[] = ["recall", "classify", "perform", "predict"];

/** The type a word names, or null: a type this version does not know is left out, never guessed. */
export const asksOf = (word: unknown): Asks | null => ASKS.find((a) => a === word) ?? null;
