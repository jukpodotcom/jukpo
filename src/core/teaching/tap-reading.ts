/**
 * Tap and fill questions as a model writes them: the wording that asks for each shape, and reading a reply into the
 * form the record stores (an `order`'s options scrambled with `key` as the right order, a `match`'s two columns with
 * `key` naming partners, a `spot`'s steps with `key` naming the wrong ones). `readTap` and `readFill` return the parts
 * or the reason the reply is not one; a bad name in them is a `ReplyError`.
 */
import type { OptionId } from "../ids";
import { normalise, validateFillQuestion } from "../learning/fill";
import { SORT_GROUPS, SORT_ITEMS, validateTapQuestion } from "../learning/taps";
import { TAP_SHAPES, type FillGap, type TapQuestion } from "../types";
import type { WrongRef } from "../record/space-teaching";
import { line, objects, sentence } from "../drafting/text";
import { repairMarkdown } from "../content/rich";
import { wrongOf, type PointInfo } from "./labels";

const shown = (value: unknown, max: number): string => repairMarkdown(line(value, max));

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

/** A tap question's parts from `raw`, or why it is not one. `among` are the key points a "choose" may name. */
export function readTap(
  raw: Record<string, unknown>,
  among: readonly PointInfo[],
  allow: "check" | "bank" = "check",
): TapParts | string {
  if (!TAP_SHAPES.some((s) => s === raw["shape"])) return "no known shape";
  const read = readShape(raw, among);
  if (typeof read === "string") return read;
  const { reason, ...plain } = read;
  const tap: TapParts = allow === "bank" && reason !== undefined ? read : plain;
  // Whether the key fits the shape is the taps module's rule; options get stand-in ids only to ask it.
  const standIn = (i: number): OptionId => `o_${String(i).padStart(12, "0")}`;
  const problem = validateTapQuestion({
    ...tap,
    id: "q_000000000000",
    keyPoints: [],
    asks: "recall",
    taughtBy: { sentence: "" },
    form: "tap",
    options: tap.options.map((o, i) => ({ ...o, id: standIn(i) })),
    key: tap.key.map(standIn),
  });
  return problem === null ? tap : problem;
}

function readShape(raw: Record<string, unknown>, among: readonly PointInfo[]): TapParts | string {
  const shape = raw["shape"];
  const prompt = questionPrompt(raw);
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
    // Reversed, so never the right order and no randomness in the core.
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
    // Shifted by one, so no right option sits level with its partner.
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

/** Items are stored spread across the groups, so the written order never gives the groups away. */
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

/** Whether the diagram is drawable and shows every blank is `readTap`'s to check. */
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

/** Null if there is a blank or a repeat (case ignored). */
function textsOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.map((v) => shown(v, 300));
  return out.some((t) => t === "") || new Set(out.map((t) => t.toLowerCase())).size !== out.length ? null : out;
}

/** A question's prompt as a model wrote it, whole; "" when there is none or the reply ran away. */
export function questionPrompt(raw: Record<string, unknown>): string {
  const text = typeof raw["prompt"] === "string" ? raw["prompt"].trim() : "";
  // Never cut: a case comes first, so a cut prompt loses its question. The limit only stops a runaway reply.
  return text.length > MAX_PROMPT ? "" : repairMarkdown(text);
}

const MAX_PROMPT = 4000;

export const taughtSentence = (raw: Record<string, unknown>): string => sentence(raw["taughtBy"], 400);

// ---- fill questions ------------------------------------------------------------------------------------------

/** A fill question's prompt and gaps from `raw`, or why it is not one. What can be asked is the fill module's rule. */
export function readFill(raw: Record<string, unknown>): { prompt: string; gaps: FillGap[] } | string {
  const prompt = questionPrompt(raw);
  if (prompt === "") return "no prompt";
  const gaps: FillGap[] = [];
  for (const g of objects(raw["gaps"])) {
    const accepted = Array.isArray(g["accepted"]) ? g["accepted"].map((a) => shown(a, 80)) : null;
    if (accepted !== null) {
      // A model often lists one answer twice in two spellings that grade the same: keep the first, not refuse it.
      const kept = accepted.filter((a, i) => accepted.findIndex((b) => normalise(b) === normalise(a)) === i);
      gaps.push({ kind: "text", accepted: kept });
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
