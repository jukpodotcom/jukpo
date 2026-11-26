/**
 * The plan of a walk through an idea: which steps it has, which are done, which one the learner is at and which lie
 * ahead, and which of them can be looked at again, for the rail beside the step. Also what a look at a past step
 * shows. Pure and synchronous: study.ts tells it each step put on screen (`note`) and asks for the plan (`planOf`),
 * the step a press on the rail shows (`lookAt`) and where Alt+↑/↓ goes (`along`).
 *
 * A walk is what the learner set out on from the idea's head (or a sitting gave): the lesson (its warm-up when its
 * opener asks for something, one step per card, its wrap-up: Explain it, the quick questions on what it missed, the
 * lesson's end), a practice round (the questions asked so far, the one on screen, then "…", since
 * a round has no length and no end; the lesson offered after misses in a row has no dot), or a run of "I already know this" (its questions, whose
 * number is known). The groups always come in one order: Warm-up · Lesson · Questions · Wrap-up, each only where the
 * walk has it. Back at the head, the walk is over and the trail starts again.
 *
 * Hides: what the trail keeps (how far into the cards the learner got, each question as it was last on screen), how a
 * step's place is read off the step on screen, a card's name (its heading, else its first words), a question's (the
 * kind of question in the learner's words, as History says it) and the dots' keys.
 *
 * What a caller may rely on:
 * - a dot says done, here or ahead, never right or wrong;
 * - a done step can be looked at again when what it showed is still to hand (a card's words, a question's answer);
 *   a step ahead cannot, except a card of the lesson that is already written;
 * - exactly one dot is `here` while the walk is on a step (none at a run's end, nor at the lesson offered in a round), and
 *   at most one is `shown`: the one looked at, else the one here;
 * - there is no total that is not real: the questions of a round end in "…" (`more`), as do the cards of a lesson
 *   still being written;
 * - nothing here reads the record or the clock, writes, or waits;
 * - `placeOf` says where the learner is for the head's one line during a walk, as facts (a group, a number, whether the
 *   answer on screen is in), never as words: the page maps it to words and decides nothing. It covers what the plan has no
 *   dot for (an answer given to Explain it or a typed question, the reading step, the lesson's end).
 */
import type { CardId, QuestionId } from "../ids";
import { ASKED_WORDS, type AskedWord } from "../record/history";
import type { Hash } from "../record/sha256";
import type { Opener } from "../types";
import { openerAsks } from "./reading";
import type { Ask, Step } from "./study";

/** What the learner set out on from the head. */
export type WalkKind = "lesson" | "practice" | "know";

/** What a walk has kept of the steps it put on screen. */
export interface Trail {
  readonly walk: WalkKind | null;
  /** The furthest card (0-based) that was on screen in this walk; -1 if none. */
  readonly reached: number;
  /** The questions asked in this walk, in order, each as it was last on screen. */
  readonly asked: readonly Ask[];
}

export const NO_TRAIL: Trail = { walk: null, reached: -1, asked: [] };

/** The lesson as far as it can be read now: kept whole, or as much as is written. */
export interface LessonShape {
  readonly opener: { readonly kind: Opener; readonly text: string } | null;
  readonly cards: readonly { readonly text: string; readonly id: CardId | null; readonly file: Hash | null }[];
  /** No card is still to come. */
  readonly done: boolean;
}

export type PlanGroupKind = "warmUp" | "lesson" | "questions" | "wrapUp";

/** What a dot stands for, for its name. */
export type PlanWhat =
  | { readonly kind: "opener"; readonly opener: Opener | null }
  | { readonly kind: "card"; readonly heading: string }
  | { readonly kind: "question"; readonly asked: AskedWord | null }
  | { readonly kind: "explain" }
  | { readonly kind: "end" };

export interface PlanDot {
  /** What `lookAt` and the session's `visit` take. */
  readonly key: string;
  /** 1-based, within its group. */
  readonly n: number;
  readonly what: PlanWhat;
  readonly state: "done" | "here" | "ahead";
  /** A press shows it (for the dot here while another is looked at: back to it). */
  readonly visitable: boolean;
  /** On screen now. */
  readonly shown: boolean;
}

export interface PlanGroup {
  readonly kind: PlanGroupKind;
  readonly dots: readonly PlanDot[];
  /** More steps are to come than the dots show ("…"). */
  readonly more: boolean;
}

export interface Plan {
  readonly walk: WalkKind;
  readonly groups: readonly PlanGroup[];
  /** Something other than the step here is on screen. */
  readonly looking: boolean;
}

/** A past step on screen in place of the one the learner is at (which is kept as it was). */
export type Look =
  | { readonly kind: "opener"; readonly key: string; readonly opener: { readonly kind: Opener; readonly text: string } }
  | { readonly kind: "card"; readonly key: string; readonly index: number; readonly of: number; readonly about: boolean; readonly text: string; readonly id: CardId | null; readonly file: Hash | null }
  /** A question answered: `answered` as it was given, and, after Try again, `again`, asked once more as practice. */
  | { readonly kind: "question"; readonly key: string; readonly n: number; readonly answered: Ask; readonly again: Ask | null };

const WARM = "warm";
const WRAP = "wrap";
const cardKey = (i: number): string => `card:${i}`;
const questionKey = (id: QuestionId): string => `q:${id}`;

const walkOf = (step: Step): WalkKind | null => {
  switch (step.kind) {
    case "opener": case "card": case "explain": case "recall": case "end": case "writing": return "lesson";
    case "practice": case "offer": return "practice";
    case "know": return "know";
    case "head": case "reading": return null;
  }
};

/** The question a step asks (not a card's quick check, which belongs to its card). */
const questionOf = (step: Step): Ask | null => (step.kind === "practice" || step.kind === "know" ? step.ask : null);

/** The trail once `step` is on screen. */
export function note(trail: Trail, step: Step): Trail {
  const walk = walkOf(step);
  if (walk === null) return NO_TRAIL;
  const t = walk === trail.walk ? trail : { ...NO_TRAIL, walk };
  const reached = step.kind === "card" ? Math.max(t.reached, step.index) : t.reached;
  const ask = questionOf(step);
  if (!ask) return reached === t.reached ? t : { ...t, reached };
  const at = t.asked.findIndex((a) => a.question.id === ask.question.id);
  const asked = at < 0 ? [...t.asked, ask] : t.asked.map((a, i) => (i === at ? ask : a));
  return { ...t, reached, asked };
}

/** A card's name: its heading, else its first words. */
export function headingOf(text: string): string {
  const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(text)?.[1];
  const flat = (heading ?? text).replace(/[*_`>#[\]]+/g, " ").replace(/\$[^$]*\$/g, "…").replace(/\s+/g, " ").trim();
  if (heading) return flat;
  const end = flat.search(/[.!?:](\s|$)/);
  const first = end >= 0 ? flat.slice(0, end) : flat;
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
}

/** What kind of question it is, in the learner's words: History's. */
function askedOf(ask: Ask, walk: WalkKind): AskedWord {
  if (walk === "know") return ASKED_WORDS.prove;
  if (ask.question.type === "transfer") return ASKED_WORDS.transfer;
  if (ask.question.type === "apply") return ASKED_WORDS.problem;
  return (ask.counted ?? ask.tag).counts ? ASKED_WORDS.recall : ASKED_WORDS.practice;
}

/** Where the step on screen is in its walk, as a dot's key; null where no dot is (the lesson offered after misses in a row, a run's end). */
function hereOf(step: Step): string | null {
  switch (step.kind) {
    case "opener": return WARM;
    case "card": return cardKey(step.index);
    case "writing": return step.waiting.for === "opener" ? WARM : step.waiting.for === "card" ? cardKey(step.waiting.index) : WRAP;
    case "explain": case "recall": case "end": return WRAP;
    case "practice": return step.ask ? questionKey(step.ask.question.id) : null;
    case "offer": return null;
    case "know": return step.result === null && step.ask ? questionKey(step.ask.question.id) : null;
    case "head": case "reading": return null;
  }
}

/** The plan of the walk on screen; null when there is none (the head, the lesson read through, nothing to draw). */
export function planOf(trail: Trail, step: Step, lesson: LessonShape | null, looking: string | null): Plan | null {
  const walk = trail.walk;
  if (walk === null || walk !== walkOf(step)) return null;
  const here = hereOf(step);
  const dot = (key: string, n: number, what: PlanWhat, state: PlanDot["state"], canShow: boolean): PlanDot => {
    const shown = looking !== null ? key === looking : state === "here";
    return { key, n, what, state, visitable: state === "here" ? looking !== null && !shown : canShow && !shown, shown };
  };
  const groups: PlanGroup[] = [];
  if (walk === "lesson") {
    const cardHere = step.kind === "card" ? step.index : step.kind === "writing" && step.waiting.for === "card" ? step.waiting.index : -1;
    const past = here === WRAP;
    // A hook or worked example tops the first card: only an opener that asks for something is a step of its own.
    if (!lesson?.opener || openerAsks(lesson.opener.kind) || here === WARM) groups.push({ kind: "warmUp", more: false, dots: [dot(WARM, 1, { kind: "opener", opener: lesson?.opener?.kind ?? null }, here === WARM ? "here" : "done", lesson?.opener != null)] });
    const count = Math.max(lesson?.cards.length ?? 0, trail.reached + 1, cardHere + 1);
    const cards = Array.from({ length: count }, (_, i) => {
      const card = lesson?.cards[i];
      const state = i === cardHere ? "here" : past || i <= trail.reached ? "done" : "ahead";
      return dot(cardKey(i), i + 1, { kind: "card", heading: card ? headingOf(card.text) : "" }, state, card !== undefined);
    });
    groups.push({ kind: "lesson", more: !(lesson?.done ?? false), dots: cards });
    groups.push({ kind: "wrapUp", more: false, dots: [dot(WRAP, 1, { kind: "explain" }, past ? "here" : "ahead", false)] });
  } else if (walk === "practice") {
    // A round has no end: its questions, then "…" for as long as the learner goes on.
    const dots = trail.asked.map((a, i) => {
      const key = questionKey(a.question.id);
      return dot(key, i + 1, { kind: "question", asked: askedOf(a, walk) }, key === here ? "here" : "done", a.stage === "answered");
    });
    if (dots.length === 0) return null;
    groups.push({ kind: "questions", more: true, dots });
  } else {
    if (step.kind !== "know") return null;
    const dots = Array.from({ length: step.of }, (_, i) => {
      const a = trail.asked[i];
      const key = a ? questionKey(a.question.id) : `know:${i}`;
      const state = key === here ? "here" : i < step.index || step.result !== null ? "done" : "ahead";
      return dot(key, i + 1, { kind: "question", asked: ASKED_WORDS.prove }, state, a?.stage === "answered");
    });
    groups.push({ kind: "questions", more: false, dots });
  }
  return { walk, groups, looking: looking !== null };
}

/**
 * Where the learner is, for the head's line during a walk. `group` names the stretch: the warm-up, a card of the lesson
 * (`n` of `of`; `of` is 0 while that card is still being waited for, and `about` when the total is a guess), the lesson's
 * wrap-up, the lesson's end, a question of a round (`questions`) or of "I already know this" (`know`, `n` of `of`), or the
 * lesson read on its own (`reading`). `answered`: the answer to Explain it, or to a typed question, is given (a tap's
 * feedback does not count), so the line says how the learner did, not what is asked.
 */
export interface Place {
  readonly group: PlanGroupKind | "reading" | "know" | "end";
  readonly n: number;
  readonly of: number;
  readonly about: boolean;
  readonly answered: boolean;
}

const place = (group: Place["group"], extra: Partial<Place> = {}): Place => ({ group, n: 0, of: 0, about: false, answered: false, ...extra });

/** Where the step on screen is; null at the head, where no walk is. */
export function placeOf(step: Step): Place | null {
  switch (step.kind) {
    case "head": return null;
    case "opener": return place("warmUp");
    case "writing":
      return step.waiting.for === "opener" ? place("warmUp") : step.waiting.for === "card" ? place("lesson", { n: step.waiting.index + 1 }) : place("wrapUp");
    case "card": return place("lesson", { n: step.index + 1, of: step.of, about: step.about });
    case "explain": return place("wrapUp", { answered: step.ask.stage !== "asking" });
    case "recall": return place("wrapUp");
    case "end": return place("end");
    // A tap's feedback is "Question" still; only a typed answer is "How you did".
    case "practice": return place("questions", { answered: step.ask !== null && step.ask.stage !== "asking" && step.ask.question.form === "typed" });
    case "offer": return place("questions");
    case "know": return place("know", { n: step.index + 1, of: step.of });
    case "reading": return place("reading");
  }
}

/** The past step a press on `key` shows; null when it cannot be shown (the step here, a step ahead, a question not answered). */
export function lookAt(trail: Trail, key: string, lesson: LessonShape | null): Look | null {
  if (key === WARM) return lesson?.opener ? { kind: "opener", key, opener: lesson.opener } : null;
  if (key.startsWith("card:")) {
    const index = Number(key.slice(5));
    const card = lesson?.cards[index];
    if (!lesson || !card) return null;
    return { kind: "card", key, index, of: lesson.cards.length, about: !lesson.done, text: card.text, id: card.id, file: card.file };
  }
  const n = trail.asked.findIndex((a) => questionKey(a.question.id) === key);
  const answered = trail.asked[n];
  // "That's everything due today" was said of that moment, not of now.
  return answered?.stage === "answered" ? { kind: "question", key, n: n + 1, answered: { ...answered, thatsToday: false }, again: null } : null;
}

/** The step Alt+↑ (-1) or Alt+↓ (1) shows from the one on screen: the next that can be shown that way, or the one here; null at the end. */
export function along(plan: Plan, dir: -1 | 1): string | null {
  const dots = plan.groups.flatMap((g) => g.dots).filter((d) => d.visitable || d.shown || d.state === "here");
  const at = dots.findIndex((d) => d.shown);
  return dots[at + dir]?.key ?? null;
}
