/**
 * What the lesson, the bank and the check share: how a model's labels become ids, how a sentence is found loosely in a
 * lesson, and how a tap question is read (its six shapes) into the form the record stores, how a fill question is read,
 * and which framings suit which kind of question.
 *
 * Hides: the label scheme (key points are P1, P2, …; a key point's wrong
 * answers P1.W1, P1.W2, …; cards C1, C2, …), the loose match (case, spacing,
 * punctuation and Markdown ignored; a few changed words tolerated), and the
 * tap shapes and what each needs (`sort` and `label` as the bank's own kinds, and `choose` has one right option,
 * `order` stores its options in a scrambled order with `key` as the right
 * order, `match` stores the left column then the right column with `key`
 * naming each left option's partner, `spot` stores the steps with `key` naming
 * the wrong ones).
 *
 * What a caller may rely on: nothing here throws; `readTap` returns a tap
 * question's parts or the reason it is not one, and a `ReplyError` is only
 * thrown by `label`, for a reply that names something that is not there.
 */
import type { KeyPointId, OptionId } from "../ids";
import { validateFillQuestion } from "../learning/fill";
import { SORT_GROUPS, SORT_ITEMS, validateTapQuestion } from "../learning/taps";
import { TAP_SHAPES, type FillGap, type TapQuestion } from "../types";
import type { TeachingQuestion, WrongRef } from "../record/space-teaching";
import { line, objects, sentence } from "../drafting/text";
import { repairMarkdown } from "../content/rich";
import { Refusal } from "../models/model-error";

/** A line of a question as the learner will see it: one line, in a form the renderer can show. */
const shown = (value: unknown, max: number): string => repairMarkdown(line(value, max));

/**
 * A reply that cannot be used: the whole reply is refused, with a sentence for the learner and, when its caller
 * recovers from it, a reason.
 */
export class ReplyError extends Error {
  constructor(
    message: string,
    readonly reason: string | null = null,
  ) {
    super(message);
  }

  /** The refusal as a task's checks return it (`AskOptions.read`): the sentence, and the reason if it has one. */
  get refusal(): Refusal {
    return new Refusal(this.message, this.reason);
  }
}

/** One key point as a prompt shows it: its label, and what is written under it. */
export interface PointInfo {
  readonly id: KeyPointId;
  readonly label: string;
  readonly text: string;
  /**
   * Its wrong answers in order: `P1.W1` is the first. Their text and why are what a wrong option's feedback is made
   * from.
   */
  readonly wrongs: readonly { readonly text: string; readonly why: string }[];
}

/** A key point's label and text, with the `source` it was made from, so a caller never looks it up by position. */
export type Labelled<Source> = PointInfo & { readonly source: Source };

/** The key points of an idea, labelled in order (P1, P2, …). */
export function labelled<
  Source extends { id: KeyPointId; text: string; wrongs?: readonly { text: string; why: string }[] },
>(points: readonly Source[]): Labelled<Source>[] {
  return points.map((p, i) => ({ id: p.id, label: `P${i + 1}`, text: p.text, wrongs: p.wrongs ?? [], source: p }));
}

/** The point a label names (case and spacing ignored), or a refusal of the whole reply. */
function label(value: unknown, points: readonly PointInfo[]): PointInfo {
  const text = typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() : "";
  const found = points.find((p) => p.label === text);
  if (!found)
    throw new ReplyError(
      `The model named a key point (${JSON.stringify(typeof value === "string" ? value.slice(0, 20) : value)}) that \
the idea does not have.`,
    );
  return found;
}

/** The labels of `value` (a list or a lone string), each a key point of the idea; none, or a repeat, is a refusal. */
export function labels(value: unknown, points: readonly PointInfo[]): PointInfo[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out: PointInfo[] = [];
  for (const item of list) {
    const found = label(item, points);
    if (!out.includes(found)) out.push(found);
  }
  if (out.length === 0) throw new ReplyError("The model left out which key point a part is about.");
  return out;
}

/** A wrong answer named as "P1.W2": the key point's second. A name that is not there refuses the reply. */
function wrongOf(value: unknown, among: readonly PointInfo[]): { ref: WrongRef; text: string; why: string } {
  const m = typeof value === "string" ? /^(P\d+)\.W(\d+)$/.exec(value.replace(/\s+/g, "").toUpperCase()) : null;
  const point = m ? among.find((p) => p.label === m[1]) : undefined;
  const index = m ? Number(m[2]) - 1 : -1;
  const wrong = point?.wrongs[index];
  if (!point || !wrong)
    throw new ReplyError(
      `The model named a wrong answer (${JSON.stringify(typeof value === "string" ? value.slice(0, 20) : value)}) that \
is not one of the key point's.`,
    );
  return { ref: { keyPoint: point.id, index }, text: wrong.text, why: wrong.why };
}

// ---- finding a sentence in a lesson --------------------------------------------------------------

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[`*_~#>]/g, " ")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * A share of a sentence's words that must be found near each other for the sentence to be "in" the lesson when it is
 * not there word for word.
 */
const LOOSE = 0.8;
const LOOSE_MIN_WORDS = 4;

/**
 * Whether `quoted` is in `text`: the same words in the same order ignoring case, spacing, punctuation and Markdown, or
 * (for a sentence of four words or more) at least four in five of its distinct words in one stretch of the text about
 * its length.
 */
export function appearsIn(quoted: string, text: string): boolean {
  const need = wordsOf(quoted);
  if (need.length === 0) return false;
  const have = wordsOf(text);
  const joined = ` ${have.join(" ")} `;
  if (joined.includes(` ${need.join(" ")} `)) return true;
  const wanted = new Set(need);
  if (need.length < LOOSE_MIN_WORDS) return false;
  const span = Math.ceil(need.length * 1.5) + 2;
  for (let from = 0; from < have.length; from++) {
    const near = new Set(have.slice(from, from + span));
    let hit = 0;
    for (const w of wanted) if (near.has(w)) hit++;
    if (hit / wanted.size >= LOOSE) return true;
  }
  return false;
}

/** The words of a text as one key: case, spacing and punctuation do not make two. */
export const wordKey = (text: string): string => wordsOf(text).join(" ");

/** The same words, so two contexts or titles that differ only in case or spacing are one. */
export const sameWords = (a: string, b: string): boolean => wordsOf(a).join(" ") === wordsOf(b).join(" ");

// ---- tap questions -------------------------------------------------------------------------------------------

const MIN_OPTIONS = 3;
const MAX_CHOOSE = 4;
const MAX_ITEMS = 5;

interface TapParts {
  readonly shape: TapQuestion["shape"];
  readonly prompt: string;
  readonly options: { text: string; wrong?: WrongRef; feedback?: string; side?: "left" | "right" }[];
  readonly key: number[];
  readonly diagram?: string;
  readonly reason?: string;
}

/** How a model is to write a tap question: said once, shown in both the lesson's and the bank's prompts. */
export const TAP_FORMS = `A tap question has a "shape". Each shape is written like this:
- "choose": "options" has 3 or 4 items; exactly one is {"text": "...", "right": true}; every other is {"text": "...", \
"wrong": "P1.W2"}, naming a wrong answer of the key point (P1.W2 is the second wrong answer written under P1) that the \
option expresses. Make each wrong option a believable form of that mistake, never a joke and never one that gives the \
answer away.
- "order": "items" lists 3 to 5 steps in their RIGHT order (the app scrambles them).
- "match": "pairs" lists 3 to 5 {"left": "...", "right": "..."} that belong together (the app scrambles the right side).
- "spot": "items" lists 3 to 5 steps or statements as {"text": "...", "wrong": "P1.W2"} for the wrong one or ones \
(naming the wrong answer of the key point that the step expresses, or true if none fits) and {"text": "..."} for the \
rest. At least one is wrong and at least one is right.
A question's "prompt" may use any of what the app can show; an option, item or pair is one short line and takes only \
inline \`code\`, **bold**, *italic* and $maths$ (no diagram, table or code fence).`;

/** The three more ways of asking that the app checks by itself, said once for the lesson's checks and the bank. */
export const SORT_FORM = `- sort: {"form": "tap", "shape": "sort", "groups": ["...", "..."], "items": [{"text": "...", \
"group": "..."}]} for an idea that is a classification (a concept with two to four categories): 2 to 4 groups, 3 to 8 \
items, each group with at least one item; the items are things a learner can place by what the idea says, never by the \
item's wording.`;
export const FILL_FORM = `- fill: {"form": "fill", "prompt": "...", "gaps": [...]} is a question the learner answers \
by typing into one or two gaps, which the app checks by itself, so it must have only answers that can be matched. A \
cloze: the prompt is one or two sentences with [[1]] (and [[2]]) where the gap is, and each gap is {"accepted": \
["...", ...]}, every wording you would accept (up to 6, words or a short phrase, never a long answer), best for a \
fact: a term, a name, a rule's missing word. A number: the prompt asks for a value, and the gap is {"number": 4, \
"tolerance": 1, "unit": "keys"} (or {"min": 3, "max": 5, "unit": "keys"} for a range), for an idea whose answer is a \
quantity (an estimate, a calculation); with no [[1]] the box is drawn after the prompt. An answer that has to be said \
in words, or has many right wordings, is a typed question instead, which a grader reads (write an open cloze that way: \
a typed question whose prompt has a blank in it).`;
export const LABEL_FORM = `- label: {"form": "tap", "shape": "label", "diagram": "...", "words": ["...", "..."], \
"extra": ["..."]} for a procedure or a structure that a diagram shows: a Mermaid flowchart, sequenceDiagram, \
stateDiagram-v2 or classDiagram source (no fence), with @1, @2, ... in the text of the nodes (for example A["@1"] --> \
B["@2"]) where a label is missing; "words" are the words that belong at @1, @2, ... in that order (2 to 6, short), \
"extra" up to 3 more words that fit nowhere.`;

export const FRAMES = ["predict", "teach", "cue"] as const;

/**
 * Whether a framing suits the mechanic it is put on: predicting suits a choice, a fill or a typed answer; teaching and
 * cueing a recall are typed.
 */
export function frameFits(frame: (typeof FRAMES)[number], question: TeachingQuestion): boolean {
  if (question.form === "fill") return frame === "predict";
  if (question.form === "tap")
    return frame === "predict" && question.shape === "choose" && question.reason === undefined;
  return question.language === undefined;
}

/**
 * A tap question's parts from `raw` (its `shape` and what that shape needs), or why it is not one. `among` are the key
 * points whose wrong answers a "choose" option may name (the question's own).
 */
export function readTap(
  raw: Record<string, unknown>,
  among: readonly PointInfo[],
  allow: "check" | "bank" = "check",
): TapParts | string {
  if (!TAP_SHAPES.some((s) => s === raw["shape"])) return "no known shape";
  const read = readShape(raw, among);
  if (typeof read === "string") return read;
  // Only the bank asks for a reason: a lesson's check is code-checked, one tap.
  const { reason, ...plain } = read;
  const tap: TapParts = allow === "bank" && reason !== undefined ? read : plain;
  // The one rule for "does the key fit the shape" is the taps module's; options get stand-in ids only to be asked.
  const standIn = (i: number): OptionId => `o_${String(i).padStart(12, "0")}`;
  const problem = validateTapQuestion({
    ...tap,
    id: "q_000000000000",
    keyPoints: [],
    type: "recall",
    taughtBy: { sentence: "" },
    form: "tap",
    options: tap.options.map((o, i) => ({ ...o, id: standIn(i) })),
    key: tap.key.map(standIn),
  });
  return problem === null ? tap : problem;
}

function readShape(raw: Record<string, unknown>, among: readonly PointInfo[]): TapParts | string {
  const shape = raw["shape"];
  const prompt = repairMarkdown(sentence(raw["prompt"], 500));
  if (prompt === "") return "no prompt";
  if (shape === "choose") {
    const items = objects(raw["options"]);
    if (items.length < MIN_OPTIONS || items.length > MAX_CHOOSE) return "choose needs 3 or 4 options";
    if (items.filter((o) => o["right"] === true).length !== 1) return "choose needs exactly one right option";
    const options: TapParts["options"] = [];
    let key = -1;
    for (const item of items) {
      const text = shown(item["text"], 300);
      if (text === "" || options.some((o) => o.text.toLowerCase() === text.toLowerCase()))
        return "an option is empty or repeated";
      if (item["right"] === true) {
        key = options.length;
        options.push({ text });
      } else {
        const w = wrongOf(item["wrong"], among);
        options.push({ text, wrong: w.ref, feedback: w.why });
      }
    }
    const reason = shown(raw["reason"], 200);
    return { shape, prompt, options, key: [key], ...(reason !== "" ? { reason } : {}) };
  }
  if (shape === "order") {
    const items = textsOf(raw["items"]);
    if (items === null || items.length < MIN_OPTIONS || items.length > MAX_ITEMS)
      return "order needs 3 to 5 distinct steps";
    // Scrambled by reversing: never the right order, and no randomness in the core. `key` is the right order.
    const n = items.length;
    return {
      shape,
      prompt,
      options: [...items].reverse().map((text) => ({ text })),
      key: items.map((_, k) => n - 1 - k),
    };
  }
  if (shape === "match") {
    const pairs = objects(raw["pairs"]).map((p) => ({ left: shown(p["left"], 200), right: shown(p["right"], 200) }));
    const lefts = pairs.map((p) => p.left.toLowerCase());
    const rights = pairs.map((p) => p.right.toLowerCase());
    if (
      pairs.length < MIN_OPTIONS ||
      pairs.length > MAX_ITEMS ||
      pairs.some((p) => p.left === "" || p.right === "") ||
      new Set(lefts).size !== pairs.length ||
      new Set(rights).size !== pairs.length
    )
      return "match needs 3 to 5 distinct pairs";
    // The right column is shifted by one, so no right option sits level with its partner.
    const n = pairs.length;
    const left = pairs.map((p) => ({ text: p.left, side: "left" as const }));
    const right = pairs.map((_, j) => ({ text: pairs[(j + 1) % n]?.right ?? "", side: "right" as const }));
    return { shape, prompt, options: [...left, ...right], key: pairs.map((_, i) => n + ((i - 1 + n) % n)) };
  }
  if (shape === "spot") {
    const items = objects(raw["items"]);
    const texts = items.map((i) => shown(i["text"], 300));
    if (
      items.length < MIN_OPTIONS ||
      items.length > MAX_ITEMS ||
      texts.some((t) => t === "") ||
      new Set(texts.map((t) => t.toLowerCase())).size !== items.length
    )
      return "spot needs 3 to 5 distinct steps";
    const key = items.flatMap((item, i) => (item["wrong"] === true || typeof item["wrong"] === "string" ? [i] : []));
    if (key.length === 0) return "spot needs at least one wrong step";
    // A wrong step may name the misconception it expresses; its why is the feedback, as for a wrong "choose" option.
    const options = texts.map((text, i) => {
      const wrong = items[i]?.["wrong"];
      const named = typeof wrong === "string" ? wrongOf(wrong, among) : null;
      return named ? { text, wrong: named.ref, feedback: named.why } : { text };
    });
    return { shape, prompt, options, key };
  }
  if (shape === "sort") return readSort(raw, prompt);
  if (shape === "label") return readLabel(raw, prompt);
  return "no known shape";
}

/**
 * A sort: "groups" (2 to 4) and "items" with the group each belongs in. The items are stored spread across the groups
 * (the first of each group, then the second of each, and so on), so the written order never gives the groups away.
 */
function readSort(raw: Record<string, unknown>, prompt: string): TapParts | string {
  const groups = textsOf(raw["groups"]);
  if (groups === null || groups.length < SORT_GROUPS.min || groups.length > SORT_GROUPS.max)
    return "sort needs 2 to 4 distinct groups";
  const items = objects(raw["items"]).map((i) => ({
    text: shown(i["text"], 200),
    group: groups.findIndex((g) => g.toLowerCase() === shown(i["group"], 200).toLowerCase()),
  }));
  if (
    items.length < SORT_ITEMS.min ||
    items.length > SORT_ITEMS.max ||
    items.some((i) => i.text === "" || i.group < 0) ||
    new Set(items.map((i) => i.text.toLowerCase())).size !== items.length
  )
    return "sort needs 3 to 8 distinct items, each in a group";
  const spread: typeof items = [];
  for (let round = 0; spread.length < items.length; round++)
    for (let g = 0; g < groups.length; g++) {
      const found = items.filter((i) => i.group === g)[round];
      if (found) spread.push(found);
    }
  const n = spread.length;
  return {
    shape: "sort",
    prompt,
    options: [
      ...spread.map((i) => ({ text: i.text, side: "left" as const })),
      ...groups.map((text) => ({ text, side: "right" as const })),
    ],
    key: spread.map((i) => n + i.group),
  };
}

/**
 * A labelled diagram: "diagram" with `@1`, `@2`, … where the blanks are, "words" the words that go in them in that
 * order, and "extra" (up to 3) words that fit none. The core's validation (a drawable diagram that shows every blank)
 * is `readTap`'s.
 */
function readLabel(raw: Record<string, unknown>, prompt: string): TapParts | string {
  const diagram = typeof raw["diagram"] === "string" ? raw["diagram"].replace(/\r\n?/g, "\n").trim() : "";
  const words = textsOf(raw["words"]);
  const extra = raw["extra"] === undefined ? [] : textsOf(raw["extra"]);
  if (diagram === "" || words === null || extra === null) return "label needs a diagram and distinct words";
  const bank = [...words, ...extra];
  if (new Set(bank.map((w) => w.toLowerCase())).size !== bank.length || bank.some((w) => w.length > 40))
    return "the words are distinct and short";
  const n = words.length;
  return {
    shape: "label",
    prompt,
    diagram,
    options: [
      ...words.map((_, i) => ({ text: String(i + 1), side: "left" as const })),
      ...bank.map((text) => ({ text, side: "right" as const })),
    ],
    key: words.map((_, i) => n + i),
  };
}

/** The distinct, non-empty strings of a list of strings (case ignored), or null if there is a blank or a repeat. */
function textsOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.map((v) => shown(v, 300));
  return out.some((t) => t === "") || new Set(out.map((t) => t.toLowerCase())).size !== out.length ? null : out;
}

/** The `taughtBy` sentence of a raw question, trimmed; "" if none. */
export const taughtSentence = (raw: Record<string, unknown>): string => sentence(raw["taughtBy"], 400);

// ---- fill questions ------------------------------------------------------------------------------------------

/**
 * A fill question's prompt and gaps from `raw`, or why it is not one. A text gap is {"accepted": ["...", ...]}; a
 * number gap is {"number": 4, "tolerance": 1, "unit": "km"} or a range {"min": 3, "max": 5, "unit": "km"}. The rules of
 * what can be asked are the fill module's; this only reads what the model wrote into them.
 */
export function readFill(raw: Record<string, unknown>): { prompt: string; gaps: FillGap[] } | string {
  const prompt = repairMarkdown(sentence(raw["prompt"], 500));
  if (prompt === "") return "no prompt";
  const gaps: FillGap[] = [];
  for (const g of objects(raw["gaps"])) {
    const accepted = Array.isArray(g["accepted"]) ? g["accepted"].map((a) => shown(a, 80)) : null;
    if (accepted !== null) {
      gaps.push({ kind: "text", accepted });
      continue;
    }
    const unit = typeof g["unit"] === "string" && g["unit"].trim() !== "" ? shown(g["unit"], 12) : undefined;
    const lo = g["min"],
      hi = g["max"];
    if (typeof lo === "number" && typeof hi === "number" && hi >= lo)
      gaps.push({ kind: "number", value: (lo + hi) / 2, tolerance: (hi - lo) / 2, ...(unit ? { unit } : {}) });
    else if (typeof g["number"] === "number")
      gaps.push({
        kind: "number",
        value: g["number"],
        tolerance: typeof g["tolerance"] === "number" ? g["tolerance"] : 0,
        ...(unit ? { unit } : {}),
      });
    else return "a gap is neither words nor a number";
  }
  const problem = validateFillQuestion({ prompt, gaps });
  return problem === null ? { prompt, gaps } : problem;
}
