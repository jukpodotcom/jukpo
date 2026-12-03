/**
 * How each type of question is asked for: what it asks the learner to do, what makes it hard and which mechanics
 * carry it (from learning/catalogue.ts), in the words the bank prompts use. Hides the wording, so a type is described
 * once and the mechanics a prompt offers are the ones the reader accepts.
 */
import { TARGET_KINDS, type Asks, type TargetKind } from "../types";
import { CARRIERS, CHECK_ASKS, FITS, type Mechanic } from "../learning/catalogue";

const KIND_WORDS: Readonly<Record<TargetKind, string>> = {
  term: "a definition, a name or a fact",
  distinction: "a line between this and a neighbouring idea",
  mechanism: "a cause: why or how something comes about",
  procedure: "steps in an order, or a calculation",
  tradeoff: "a choice that depends on conditions",
  code: "something written or read in a formal language",
};

const DOES: Readonly<Record<Asks, { readonly does: string; readonly hard: string }>> = {
  recall: {
    does: "bring a term or fact to mind from a cue",
    hard: "there is nothing to recognise: never options; a typed recall's prompt is only the cue, and its reference is \
what a full answer says",
  },
  classify: {
    does: "place cases the lesson did not show",
    hard: "one case is a near miss that fits one of the key point's wrong answers",
  },
  explain: { does: "say why", hard: "the reason is graded, so a lucky pick is not enough" },
  predict: { does: "say what happens when a case changes", hard: "the outcome is nowhere in the lesson" },
  diagnose: {
    does: "name the cause behind a symptom",
    hard: "it runs the lesson backwards, from effect to cause",
  },
  perform: { does: "carry the steps out on a case", hard: "the case and its numbers are new" },
  decide: {
    does: "choose under stated conditions, and say why",
    hard: "the conditions, not the options' wording, make one side right; never ask what the learner believes",
  },
  critique: {
    does: "find the flaw in an argument or explanation",
    hard: "the flaw is a wrong answer someone really holds; each wrong step names the wrong answer it expresses",
  },
  teach: {
    does: "explain the key point to a complete beginner",
    hard: "jargon is not credited; the reference is plain, with no term left unexplained",
  },
  write: {
    does: "write code",
    hard: "the prompt says exactly what to write; only for an idea that is itself about code",
  },
  transfer: {
    does: "use one key point in a context found nowhere in the lesson and in no other question",
    hard: "the case is new, so the lesson cannot be quoted",
  },
  whole: {
    does: "use every key point together",
    hard: "it can only be answered by combining them",
  },
};

const MECHANIC_WORDS: Readonly<Record<Mechanic, string>> = {
  choose: 'a plain "choose"',
  reason: 'a "choose" with "reason"',
  order: 'an "order"',
  match: 'a "match"',
  spot: 'a "spot"',
  sort: 'a "sort"',
  label: 'a "label"',
  typed: "a typed answer",
  code: 'typed code (with "language")',
  fill: "a fill",
  number: "a fill with a number",
};

const typeLine = (a: Asks, carriers: readonly Mechanic[]): string => {
  const { does, hard } = DOES[a];
  return `- ${a}: ${does}. As ${carriers.map((m) => MECHANIC_WORDS[m]).join(", or ")}. Hard because ${hard}.`;
};

/** For a bank prompt: one line a type for each of `types` (what it asks, what carries it, what makes it hard). */
export const asksLines = (types: readonly Asks[]): string => types.map((a) => typeLine(a, CARRIERS[a])).join("\n");

/** For a bank prompt: which types fit each kind of content, best first, so a type is chosen for what is tested. */
export const FIT_LINES = TARGET_KINDS.map((kind) => `- ${KIND_WORDS[kind]}: ${FITS[kind].join(", ")}`).join("\n");

/** A card's check is marked by the app: never typed, never with a reason. */
const UNMARKED: readonly Mechanic[] = ["typed", "code", "reason"];
/** For the lesson prompt: the types a card's check may ask, each with the mechanics a check may use. */
export const CHECK_LINES = CHECK_ASKS.map((a) => {
  const marked = CARRIERS[a].filter((m) => !UNMARKED.includes(m));
  return typeLine(a, marked);
}).join("\n");
