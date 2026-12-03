/**
 * How each type of question is asked for, and the rules that make a question hard with the check of each: the words
 * the bank prompts use and the reader's checks sit together, so they cannot drift apart. Callers may rely on: every
 * check is pure, and a check's threshold is the constant beside it.
 */
import type { Asks } from "../types";
import type { TeachingQuestion } from "../record/space-teaching";
import { CARRIERS, CHECK_ASKS, type Mechanic } from "../learning/catalogue";
import { appearsIn, sameWords, wordKey } from "./loose-match";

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

/** A card's check is marked by the app: never typed, never with a reason. */
const UNMARKED: readonly Mechanic[] = ["typed", "code", "reason"];
/** For the lesson prompt: the types a card's check may ask, each with the mechanics a check may use. */
export const CHECK_LINES = CHECK_ASKS.map((a) => {
  const marked = CARRIERS[a].filter((m) => !UNMARKED.includes(m));
  return typeLine(a, marked);
}).join("\n");

// ---- the wording rules, and their checks -----------------------------------------------------------------------

/** The types asked without a case of their own: a cue, a why and a beginner's explanation are about the lesson. */
const CASE_FREE: readonly Asks[] = ["recall", "explain", "teach", "whole"];
/** The types whose answer is worked out, so the lesson never states it. */
const WORKED_OUT: readonly Asks[] = ["predict", "perform", "diagnose"];

/** A recall brings the lesson's own words back, so it may hold them. */
const COPY_FREE: readonly Asks[] = ["recall"];

/** A type set in a case the lesson does not contain. */
export const needsCase = (asks: Asks): boolean => !CASE_FREE.includes(asks);

/** What a bank prompt says of the rules below, each of which the reader checks. */
export const WORDING_RULES = `Each question is held to these rules, and one that breaks a rule is thrown away:
- A case is new: every type but ${CASE_FREE.join(", ")} has "case", one line saying the situation it is set in, found \
nowhere in the lesson and in no other question of the idea (the Space's contexts are settings to draw it from).
- Nothing is copied: no prompt, option or item repeats a sentence of the lesson (a \
${COPY_FREE.join(", ")} excepted).
- The answer is not in the lesson: the right option or the reference of ${WORKED_OUT.join(", ")} is not a sentence \
of the lesson.
- The prompt does not hold the answer: no must-have that the slot's target shows is in the prompt.
- A wrong option is a wrong answer: where the slot's target guards a wrong answer, one wrong option of a "choose" or \
one wrong item of a "spot" names it.
- The options look alike: the right option of a "choose" is not far the longest, and is not the only option that \
shares a word with the prompt.`;

/** Shorter than this many words, a phrase is a term, not a copied sentence. */
const COPY_WORDS = 5;
/** The right option is far the longest at this many times the longest wrong one. */
const LONGER = 1.5;
/** A word this long or longer is distinctive enough to give a choice away when only the right option shares it. */
const DISTINCT_LETTERS = 5;

const wordsIn = (text: string): string[] => {
  const key = wordKey(text.replace(/\[\[\d\]\]/g, " "));
  return key === "" ? [] : key.split(" ");
};

const sentencesOf = (lesson: string): string[] =>
  lesson.split(/(?<=[.!?])\s+|\n+/).filter((s) => wordsIn(s).length >= COPY_WORDS);

/** `text` is in the lesson, or a lesson sentence is in it. */
function repeatsLesson(text: string, lesson: string, sentences: readonly string[]): boolean {
  if (wordsIn(text).length < COPY_WORDS) return false;
  return appearsIn(text, lesson) || sentences.some((s) => appearsIn(s, text));
}

/** The texts a question shows: its prompt and every option or item. */
const shownTexts = (q: TeachingQuestion): string[] =>
  q.form === "tap" ? [q.prompt, ...q.options.map((o) => o.text)] : [q.prompt];

/** The texts that hold its answer: a choice's right options, or a typed reference. */
function answerTexts(q: TeachingQuestion): string[] {
  if (q.form === "typed") return [q.reference];
  if (q.form === "tap" && q.shape === "choose") return q.key.flatMap((i) => q.options[i]?.text ?? []);
  return [];
}

function givesAway(q: TeachingQuestion): boolean {
  if (q.form !== "tap" || q.shape !== "choose") return false;
  const right = q.key.flatMap((i) => q.options[i] ?? []);
  const wrong = q.options.filter((_, i) => !q.key.includes(i));
  if (right.length !== 1 || wrong.length === 0) return false;
  const [key] = right;
  if (!key) return false;
  const longest = Math.max(...wrong.map((o) => o.text.length));
  if (key.text.length >= LONGER * longest) return true;
  const distinct = new Set(wordsIn(q.prompt).filter((w) => w.length >= DISTINCT_LETTERS));
  const shares = (text: string) => wordsIn(text).some((w) => distinct.has(w));
  return shares(key.text) && !wrong.some((o) => shares(o.text));
}

export type WordingFault = "copied" | "stated" | "giveaway";

/** The first wording rule `q` breaks against the lesson's text, or null. */
export function wordingFault(q: TeachingQuestion, lesson: string): WordingFault | null {
  const sentences = sentencesOf(lesson);
  if (!COPY_FREE.includes(q.asks) && shownTexts(q).some((t) => repeatsLesson(t, lesson, sentences))) return "copied";
  if (
    WORKED_OUT.includes(q.asks) &&
    answerTexts(q).some((t) => wordsIn(t).length >= COPY_WORDS && appearsIn(t, lesson))
  )
    return "stated";
  if (givesAway(q)) return "giveaway";
  return null;
}

/**
 * A question that needs a case and has none, or one the lesson holds or `seen` (the cases of the idea's other
 * questions) already has.
 */
export function caseUsed(q: TeachingQuestion, lesson: string, seen: readonly string[]): boolean {
  if (!needsCase(q.asks)) return false;
  const given = q.case;
  return given === undefined || appearsIn(given, lesson) || seen.some((s) => sameWords(s, given));
}

export type TargetFault = "leaks" | "unaimed";

/**
 * The first rule of its target `q` breaks: its prompt holds a must-have the target shows (`shown`), or the target
 * guards wrong answer `guards` and none of its options names it. Only a choice and a spot have options that name wrong
 * answers, so only they can miss one.
 */
export function targetFault(
  q: TeachingQuestion,
  shown: readonly string[],
  guards: number | undefined,
): TargetFault | null {
  if (shown.some((m) => appearsIn(m, q.prompt))) return "leaks";
  if (guards === undefined || q.form !== "tap" || (q.shape !== "choose" && q.shape !== "spot")) return null;
  const point = q.keyPoints[0];
  const names = (o: (typeof q.options)[number]) => o.wrong?.keyPoint === point && o.wrong?.index === guards;
  return q.options.some(names) ? null : "unaimed";
}
