/**
 * Taps: checking a tap question's answer against its key, the feedback a wrong
 * answer earns, and the order its options are shown in.
 *
 * Hides: what "right" means for each of the six shapes, so no caller (and no
 * component) compares ids itself. The key is read as the record defines it:
 * - `choose`: exactly one right option; the answer is that one option. A choice
 *   may also ask for a reason (`reason`: the one line a good reason says): the pick is
 *   still checked here, alone; the reason is read by a grader (`readAnswer` lets it
 *   lower the mark, never raise it) and is no business of this module's.
 * - `spot`: the wrong step or steps; the answer is right only when it names
 *   exactly those, in any order (naming too many or too few is wrong). The
 *   misconception text lives on the wrong step (a key option): a wrong spot
 *   shows it for every wrong step, whether the learner picked it or missed
 *   it; a correct step carries none.
 * - `order`: the right order, first to last; the answer is the whole order,
 *   and a partial or wrong order is wrong, never part credit.
 * - `match`: for each left option in the order the question lists them, its
 *   right partner's id; the answer is the right ids in that same left order.
 * - `sort`: a match whose right options are 2 to 4 groups: for each item (left)
 *   the group (right) it belongs to; a group takes any number of items, so the
 *   answer may repeat a group.
 * - `label`: a match whose left options are the numbered blanks of a diagram and
 *   whose right options are a word bank with some words to spare: the answer
 *   names a distinct word for each blank, in the blanks' order.
 *
 * What a caller may rely on:
 * - `checkTap` never throws: an answer that is empty, repeats an option or
 *   names one the question lacks is simply wrong.
 * - A tap is graded by code, whole: every key point it tests gets Got it or
 *   Not yet (`tapGrade`). Whether the answer counts is decided elsewhere
 *   (guessing and the rest of the cold rule are not this module's business).
 * - `validateTapQuestion` says whether a question's key fits its shape, for
 *   whoever writes questions to call before keeping one; `checkTap` itself
 *   trusts nothing and needs no valid question.
 * - `layoutTap` shows options in an order that depends only on the bytes the
 *   random port gives, so a seeded port repeats it; an `order` question is
 *   never shown already solved.
 * - The feedback is only what the question carries (an option's `feedback`);
 *   nothing is invented, and a right answer carries none. For `choose` it is
 *   the picked wrong option's text; for `spot`, see above.
 * - `marks` says how each option came out, so a screen can mark the options
 *   themselves (what was picked, what was right, the misconception beside the
 *   option it belongs to) without knowing what "right" means for a shape.
 */
import type { OptionId } from "../ids";
import type { RandomPort } from "../port";
import { diagramProblem } from "../content/rich";
import type { AttemptAnswer, Grade, TapQuestion } from "../types";

type Option = TapQuestion["options"][number];

/**
 * The shapes that pair each left option with a right one (a match, a sort into groups, a diagram's labels): the one
 * list of them.
 */
const PAIRING_SHAPES = ["match", "sort", "label"] as const;
type PairingShape = (typeof PAIRING_SHAPES)[number];
const isPairing = (shape: TapQuestion["shape"]): shape is PairingShape => PAIRING_SHAPES.some((s) => s === shape);

export interface TapResult {
  readonly right: boolean;
  /**
   * The misconception text of each wrong option picked (a choice or a spot), in the order picked; empty when right or
   * when the question has none.
   */
  readonly feedback: readonly string[];
  /** The right answer as text: one line per right option, per step in order, or per pair ("left → right"). */
  readonly answer: readonly string[];
  /** The answer as given: what a screen draws once it is answered. */
  readonly given: readonly OptionId[];
  /** How each option came out, by its id (a match: its left options only). An option the question lacks has none. */
  readonly marks: ReadonlyMap<OptionId, OptionMark>;
}

/**
 * How one option came out.
 * - `choose` and `spot`: "right" was picked and is the answer (for `spot`, a wrong step rightly spotted), "wrong"
 *   was picked and is not, "missed" is the answer and was not picked, null is neither.
 * - `order`: "right" when the learner put the step in its place, else "wrong"; `placed` is where they put it.
 * - a pairing shape (a left option): "right" when paired with its partner, else "wrong"; `partner` is the right
 * partner.
 */
interface OptionMark {
  readonly verdict: "right" | "wrong" | "missed" | null;
  /**
   * The misconception text to show beside this option: only on a wrong answer, and only where the module's rules put
   * it.
   */
  readonly feedback: string | null;
  /** `order`: the place (1-based) the learner gave the step; null when they did not place it. */
  readonly placed: number | null;
  /** `match`: the left option's right partner. */
  readonly partner: OptionId | null;
}

/** How many items and groups a sort has: a screenful, and few enough to carry in the head. */
export const SORT_ITEMS = { min: 3, max: 8 } as const;
export const SORT_GROUPS = { min: 2, max: 4 } as const;

/** How many blanks a labelled diagram has, and how many words the bank may have over. */
const LABEL_BLANKS = { min: 2, max: 6 } as const;
const LABEL_SPARE_WORDS = 3;

const BLANK = /@([1-9])(?![0-9])/g;
/** The blanks a diagram's source names (`@1`, `@2`, …), each once, in order. */
export const blanksOf = (diagram: string): number[] =>
  [...new Set([...diagram.matchAll(BLANK)].map((m) => Number(m[1])))].sort((a, b) => a - b);
/**
 * The blank as the diagram and the lists beside it name it: "Blank 1", "Blank 2", … (plain words we write, at the size
 * of the other labels, where a circled digit is drawn far smaller; no label of the model's is ever trusted to draw
 * one).
 */
export const blankMark = (n: number): string => `Blank ${n}`;
/** The diagram's source with each blank drawn as its number. */
export const numberedDiagram = (diagram: string): string =>
  diagram.replace(BLANK, (_, n: string) => blankMark(Number(n)));

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const distinct = (ids: readonly string[]) => new Set(ids).size === ids.length;

export function checkTap(question: TapQuestion, given: readonly OptionId[]): TapResult {
  const byId = new Map(question.options.map((o) => [o.id, o] as const));
  // A group of a sort takes many items; every other answer uses each option once.
  const known = given.every((id) => byId.has(id)) && (question.shape === "sort" || distinct(given));
  const key = question.key;
  let right: boolean;
  switch (question.shape) {
    case "order":
    case "match":
    case "sort":
    case "label":
      right = known && same(given, key);
      break;
    case "choose":
    case "spot":
      right = known && given.length === key.length && key.every((k) => given.includes(k));
      break;
  }
  const text = (id: OptionId | undefined) => (id === undefined ? "" : (byId.get(id)?.text ?? ""));
  const lefts = question.options.filter((o) => o.side === "left");
  const answer = isPairing(question.shape) ? lefts.map((l, i) => `${l.text} → ${text(key[i])}`) : key.map(text);
  const feedbackFrom =
    question.shape === "choose" ? given.filter((id) => !key.includes(id)) : question.shape === "spot" ? key : [];
  const shown = new Set(right ? [] : feedbackFrom);
  const feedback = right ? [] : feedbackFrom.flatMap((id) => byId.get(id)?.feedback ?? []);
  const marks = new Map<OptionId, OptionMark>();
  const mark = (id: OptionId, verdict: OptionMark["verdict"], extra: Partial<OptionMark> = {}) =>
    marks.set(id, {
      verdict,
      feedback: shown.has(id) ? (byId.get(id)?.feedback ?? null) : null,
      placed: null,
      partner: null,
      ...extra,
    });
  switch (question.shape) {
    case "choose":
    case "spot":
      for (const o of question.options) {
        const picked = given.includes(o.id);
        const inKey = key.includes(o.id);
        mark(o.id, picked && inKey ? "right" : picked ? "wrong" : inKey ? "missed" : null);
      }
      break;
    case "order":
      for (const o of question.options) {
        const at = given.indexOf(o.id);
        mark(o.id, at >= 0 && at === key.indexOf(o.id) ? "right" : "wrong", { placed: at >= 0 ? at + 1 : null });
      }
      break;
    case "match":
    case "sort":
    case "label":
      lefts.forEach((l, i) =>
        mark(l.id, given[i] !== undefined && given[i] === key[i] ? "right" : "wrong", {
          partner: key[i] ?? null,
        }),
      );
      break;
  }
  return { right, feedback, answer, given: [...given], marks };
}

/** What the attempt records for this answer. */
export function tapAnswer(given: readonly OptionId[], reason?: string): AttemptAnswer {
  return reason === undefined ? { options: [...given] } : { options: [...given], reason };
}

/** The code's grade of the tap: whole, on every key point the question tests. */
export function tapGrade(question: Pick<TapQuestion, "keyPoints">, result: Pick<TapResult, "right">): Grade {
  const mark = result.right ? "gotIt" : "notYet";
  return { by: { kind: "code" }, points: Object.fromEntries(question.keyPoints.map((k) => [k, { mark }])) };
}

export type TapLayout =
  | { readonly shape: PairingShape; readonly left: readonly Option[]; readonly right: readonly Option[] }
  | { readonly shape: Exclude<TapQuestion["shape"], PairingShape>; readonly options: readonly Option[] };

/** A whole number in [0, n), uniform, from the port's bytes (rejection sampling on 16 bits). */
export function below(n: number, random: RandomPort): number {
  const limit = 65536 - (65536 % n);
  for (;;) {
    const [hi = 0, lo = 0] = random.bytes(2);
    const v = hi * 256 + lo;
    if (v < limit) return v % n;
  }
}

function shuffled<T>(items: readonly T[], random: RandomPort): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = below(i + 1, random);
    const atI = out.slice(i, i + 1);
    out.splice(i, 1, ...out.slice(j, j + 1));
    out.splice(j, 1, ...atI);
  }
  return out;
}

/**
 * The options in the order to show them: shuffled once per showing; a pairing shape keeps the left as written (the
 * answer is given in that order) and shuffles its right column, except a sort, whose groups keep their order (they are
 * headings).
 */
export function layoutTap(question: TapQuestion, random: RandomPort): TapLayout {
  if (isPairing(question.shape)) {
    const left = question.options.filter((o) => o.side === "left");
    const right = question.options.filter((o) => o.side !== "left");
    return { shape: question.shape, left, right: question.shape === "sort" ? right : shuffled(right, random) };
  }
  const options = question.options;
  let shown = shuffled(options, random);
  // An order must not arrive solved. Rotating is deterministic and cannot loop.
  if (
    question.shape === "order" &&
    options.length > 1 &&
    same(
      shown.map((o) => o.id),
      question.key,
    )
  )
    shown = [...shown.slice(1), ...shown.slice(0, 1)];
  return { shape: question.shape, options: shown };
}

/**
 * The answer as the components hold it while it is being made: one slot per
 * thing to give. An order is a full list from the start (the order as shown);
 * a pairing shape has a slot per left option, empty (null) until paired; a choice or a
 * spot starts with no slots and fills as options are chosen.
 */
export type DraftAnswer = readonly (OptionId | null)[];

export function startingAnswer(layout: TapLayout): DraftAnswer {
  if (layout.shape === "order") return layout.options.map((o) => o.id);
  if ("left" in layout) return layout.left.map(() => null);
  return [];
}

/** The draft as an answer to check, or null while it is not one yet (nothing chosen, or a pair still missing). */
export function answerOf(draft: DraftAnswer): OptionId[] | null {
  const given = draft.filter((x): x is OptionId => x !== null);
  return given.length > 0 && given.length === draft.length ? given : null;
}

/**
 * Why a tap question cannot be asked, as a sentence, or null when its key fits its shape:
 * - at least two options, with distinct ids;
 * - `choose`: exactly one key, an option;
 * - `spot`: one or more keys (the wrong steps), distinct options;
 * - `order`: the key is every option once (a full permutation);
 * - `match`: every option has a side, the sides are equal and at least two each, and the key
 *   names one right option per left option, each used once; no other shape has sides.
 */
export function validateTapQuestion(question: TapQuestion): string | null {
  const { options, key, shape } = question;
  const ids = options.map((o) => o.id);
  if (options.length < 2) return "A tap question needs at least two options.";
  if (!distinct(ids)) return "Two options share an id.";
  if ((shape !== "sort" && !distinct(key)) || !key.every((k) => ids.includes(k)))
    return "The key must name distinct options of the question.";
  if (question.reason !== undefined && (shape !== "choose" || question.reason.trim() === ""))
    return "Only a choice takes a reason, and it is not blank.";
  if (!isPairing(shape) && options.some((o) => o.side !== undefined))
    return "Only a match, a sort or a label has a side on its options.";
  switch (shape) {
    case "choose":
      return key.length === 1 ? null : "A choice has exactly one right option.";
    case "spot":
      return key.length >= 1 ? null : "A spot names at least one wrong step.";
    case "order":
      return key.length === options.length ? null : "An order's key must list every option once.";
    case "sort": {
      if (options.some((o) => o.side === undefined)) return "Every option of a sort is on a side.";
      const items = options.filter((o) => o.side === "left");
      const groups = options.filter((o) => o.side === "right");
      if (items.length < SORT_ITEMS.min || items.length > SORT_ITEMS.max)
        return `A sort has ${SORT_ITEMS.min} to ${SORT_ITEMS.max} items.`;
      if (groups.length < SORT_GROUPS.min || groups.length > SORT_GROUPS.max)
        return `A sort has ${SORT_GROUPS.min} to ${SORT_GROUPS.max} groups.`;
      if (key.length !== items.length || !key.every((k) => groups.some((g) => g.id === k)))
        return "A sort's key names one group for each item.";
      return groups.every((g) => key.includes(g.id)) ? null : "Every group of a sort must take at least one item.";
    }
    case "label": {
      if (options.some((o) => o.side === undefined)) return "Every option of a label question is on a side.";
      const blanks = options.filter((o) => o.side === "left");
      const words = options.filter((o) => o.side === "right");
      if (blanks.length < LABEL_BLANKS.min || blanks.length > LABEL_BLANKS.max)
        return `A diagram has ${LABEL_BLANKS.min} to ${LABEL_BLANKS.max} blanks.`;
      if (words.length < blanks.length || words.length > blanks.length + LABEL_SPARE_WORDS)
        return "The word bank has a word for each blank, and not many more.";
      if (blanks.some((b, i) => b.text !== String(i + 1))) return "The blanks are named 1, 2, 3, … in order.";
      if (key.length !== blanks.length || !key.every((k) => words.some((w) => w.id === k)))
        return "A label question's key names one word for each blank.";
      const diagram = question.diagram ?? "";
      // The diagram is drawn inside a fence of ours: it may not close it.
      if (/```|~~~/.test(diagram)) return "A diagram has no code fence in it.";
      const problem = diagramProblem(diagram);
      if (problem) return problem;
      const found = blanksOf(diagram);
      return found.length === blanks.length && found.every((n, i) => n === i + 1)
        ? null
        : "The diagram must show every blank, and no other.";
    }
    case "match": {
      if (options.some((o) => o.side === undefined)) return "Every option of a match is on a side.";
      const lefts = options.filter((o) => o.side === "left");
      const rights = options.filter((o) => o.side === "right");
      if (lefts.length !== rights.length || lefts.length < 2)
        return "A match has the same number of options on each side, at least two.";
      if (key.length !== lefts.length) return "A match's key names one right option for each left option.";
      return key.every((k) => rights.some((r) => r.id === k)) ? null : "A match's key must name right-hand options.";
    }
  }
}
