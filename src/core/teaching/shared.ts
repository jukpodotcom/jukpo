/**
 * What the lesson, the bank and the check share: how a model's labels become
 * ids, how a sentence is found loosely in a lesson, and how a tap question is
 * read (its four shapes) into the form the record stores.
 *
 * Hides: the label scheme (key points are P1, P2, …; a key point's wrong
 * answers P1.W1, P1.W2, …; cards C1, C2, …), the loose match (case, spacing,
 * punctuation and Markdown ignored; a few changed words tolerated), and the
 * four tap shapes and what each needs (R2: `choose` has one right option,
 * `order` stores its options in a scrambled order with `key` as the right
 * order, `match` stores the left column then the right column with `key`
 * naming each left option's partner, `spot` stores the steps with `key` naming
 * the wrong ones).
 *
 * What a caller may rely on: nothing here throws; `readTap` returns a tap
 * question's parts or the reason it is not one, and a `ReplyError` is only
 * thrown by `label`, for a reply that names something that is not there.
 */
import type { KeyPointId } from "../ids";
import type { WrongRef } from "../space";
import { line, objects, sentence } from "../drafting/text";

/** A reply that cannot be used: the whole reply is refused, with a sentence for the learner. */
export class ReplyError extends Error {}

/** One key point as a prompt shows it: its label, and what is written under it. */
export interface PointInfo {
  readonly id: KeyPointId;
  readonly label: string;
  readonly text: string;
  /** Its wrong answers in order: `P1.W1` is the first. Their text and why are what a wrong option's feedback is made from. */
  readonly wrongs: readonly { readonly text: string; readonly why: string }[];
}

/** The key points of an idea, labelled in order (P1, P2, …). */
export function labelled(points: readonly { id: KeyPointId; text: string; wrongs?: readonly { text: string; why: string }[] }[]): PointInfo[] {
  return points.map((p, i) => ({ id: p.id, label: `P${i + 1}`, text: p.text, wrongs: p.wrongs ?? [] }));
}

/** The point a label names (case and spacing ignored), or a refusal of the whole reply. */
export function label(value: unknown, points: readonly PointInfo[]): PointInfo {
  const text = typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() : "";
  const found = points.find((p) => p.label === text);
  if (!found) throw new ReplyError(`The model named a key point (${JSON.stringify(typeof value === "string" ? value.slice(0, 20) : value)}) that the idea does not have.`);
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
  if (!point || !wrong) throw new ReplyError(`The model named a wrong answer (${JSON.stringify(typeof value === "string" ? value.slice(0, 20) : value)}) that is not one of the key point's.`);
  return { ref: { keyPoint: point.id, index }, text: wrong.text, why: wrong.why };
}

// ---- finding a sentence in a lesson --------------------------------------------------------------

const wordsOf = (text: string): string[] => text.toLowerCase().replace(/[`*_~#>]/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];

/** A share of a sentence's words that must be found near each other for the sentence to be "in" the lesson when it is not there word for word. */
const LOOSE = 0.8;
const LOOSE_MIN_WORDS = 4;

/**
 * Whether `quoted` is in `text`: the same words in the same order ignoring case, spacing, punctuation and Markdown, or (for a
 * sentence of four words or more) at least four in five of its distinct words in one stretch of the text about its length.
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

/** The same words, so two contexts or titles that differ only in case or spacing are one. */
export const sameWords = (a: string, b: string): boolean => wordsOf(a).join(" ") === wordsOf(b).join(" ");

// ---- tap questions -------------------------------------------------------------------------------------------

export const MIN_OPTIONS = 3;
export const MAX_CHOOSE = 4;
export const MAX_ITEMS = 5;

export interface TapParts {
  readonly shape: "choose" | "order" | "match" | "spot";
  readonly prompt: string;
  readonly options: { text: string; wrong?: WrongRef; feedback?: string; side?: "left" | "right" }[];
  readonly key: number[];
}

/** How a model is to write a tap question: said once, shown in both the lesson's and the bank's prompts. */
export const TAP_FORMS = `A tap question has a "shape". Each shape is written like this:
- "choose": "options" has 3 or 4 items; exactly one is {"text": "...", "right": true}; every other is {"text": "...", "wrong": "P1.W2"}, naming a wrong answer of the key point (P1.W2 is the second wrong answer written under P1) that the option expresses. Make each wrong option a believable form of that mistake, never a joke and never one that gives the answer away.
- "order": "items" lists 3 to 5 steps in their RIGHT order (the app scrambles them).
- "match": "pairs" lists 3 to 5 {"left": "...", "right": "..."} that belong together (the app scrambles the right side).
- "spot": "items" lists 3 to 5 steps or statements as {"text": "...", "wrong": "P1.W2"} for the wrong one or ones (naming the wrong answer of the key point that the step expresses, or true if none fits) and {"text": "..."} for the rest. At least one is wrong and at least one is right.`;

/**
 * A tap question's parts from `raw` (its `shape` and what that shape needs), or why it is not one. `among` are the key points
 * whose wrong answers a "choose" option may name (the question's own).
 */
export function readTap(raw: Record<string, unknown>, among: readonly PointInfo[]): TapParts | string {
  const tap = readShape(raw, among);
  return typeof tap === "string" || tapFits(tap) ? tap : "its key does not fit its shape";
}

function readShape(raw: Record<string, unknown>, among: readonly PointInfo[]): TapParts | string {
  const shape = raw["shape"];
  const prompt = sentence(raw["prompt"], 500);
  if (prompt === "") return "no prompt";
  if (shape === "choose") {
    const items = objects(raw["options"]);
    if (items.length < MIN_OPTIONS || items.length > MAX_CHOOSE) return "choose needs 3 or 4 options";
    if (items.filter((o) => o["right"] === true).length !== 1) return "choose needs exactly one right option";
    const options: TapParts["options"] = [];
    let key = -1;
    for (const item of items) {
      const text = line(item["text"], 300);
      if (text === "" || options.some((o) => o.text.toLowerCase() === text.toLowerCase())) return "an option is empty or repeated";
      if (item["right"] === true) {
        key = options.length;
        options.push({ text });
      } else {
        const w = wrongOf(item["wrong"], among);
        options.push({ text, wrong: w.ref, feedback: w.why });
      }
    }
    return { shape, prompt, options, key: [key] };
  }
  if (shape === "order") {
    const items = textsOf(raw["items"]);
    if (items === null || items.length < MIN_OPTIONS || items.length > MAX_ITEMS) return "order needs 3 to 5 distinct steps";
    // Scrambled by reversing: never the right order, and no randomness in the core. `key` is the right order.
    const n = items.length;
    return { shape, prompt, options: [...items].reverse().map((text) => ({ text })), key: items.map((_, k) => n - 1 - k) };
  }
  if (shape === "match") {
    const pairs = objects(raw["pairs"]).map((p) => ({ left: line(p["left"], 200), right: line(p["right"], 200) }));
    const lefts = pairs.map((p) => p.left.toLowerCase());
    const rights = pairs.map((p) => p.right.toLowerCase());
    if (pairs.length < MIN_OPTIONS || pairs.length > MAX_ITEMS || pairs.some((p) => p.left === "" || p.right === "") || new Set(lefts).size !== pairs.length || new Set(rights).size !== pairs.length) return "match needs 3 to 5 distinct pairs";
    // The right column is shifted by one, so no right option sits level with its partner.
    const n = pairs.length;
    const left = pairs.map((p) => ({ text: p.left, side: "left" as const }));
    const right = pairs.map((_, j) => ({ text: pairs[(j + 1) % n]!.right, side: "right" as const }));
    return { shape, prompt, options: [...left, ...right], key: pairs.map((_, i) => n + ((i - 1 + n) % n)) };
  }
  if (shape === "spot") {
    const items = objects(raw["items"]);
    const texts = items.map((i) => line(i["text"], 300));
    if (items.length < MIN_OPTIONS || items.length > MAX_ITEMS || texts.some((t) => t === "") || new Set(texts.map((t) => t.toLowerCase())).size !== items.length) return "spot needs 3 to 5 distinct steps";
    const key = items.flatMap((item, i) => (item["wrong"] === true || typeof item["wrong"] === "string" ? [i] : []));
    if (key.length === 0 || key.length === items.length) return "spot needs at least one wrong step and one right one";
    // A wrong step may name the misconception it expresses; its why is the feedback, as for a wrong "choose" option.
    const options = texts.map((text, i) => {
      const named = typeof items[i]!["wrong"] === "string" ? wrongOf(items[i]!["wrong"], among) : null;
      return named ? { text, wrong: named.ref, feedback: named.why } : { text };
    });
    return { shape, prompt, options, key };
  }
  return "no known shape";
}

/**
 * Whether a tap question's key fits its shape: choose exactly one; order every option once; match each left option to a distinct
 * right one (equal sides); spot some but not all. Everything `readTap` builds fits by construction; this is the check that says so
 * (the same rule the taps module applies when the learner answers), so a question that could not be answered never gets stored.
 */
export function tapFits(tap: TapParts): boolean {
  const n = tap.options.length;
  const inRange = tap.key.every((i) => Number.isInteger(i) && i >= 0 && i < n);
  const distinct = new Set(tap.key).size === tap.key.length;
  if (!inRange || !distinct) return false;
  if (tap.shape === "choose") return tap.key.length === 1;
  if (tap.shape === "order") return tap.key.length === n;
  if (tap.shape === "spot") return tap.key.length >= 1 && tap.key.length < n;
  const left = tap.options.flatMap((o, i) => (o.side === "left" ? [i] : []));
  const right = new Set(tap.options.flatMap((o, i) => (o.side === "right" ? [i] : [])));
  return left.length > 0 && left.length === right.size && left.length + right.size === n && tap.key.length === left.length && tap.key.every((i) => right.has(i));
}

/** The distinct, non-empty strings of a list of strings (case ignored), or null if there is a blank or a repeat. */
function textsOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.map((v) => line(v, 300));
  return out.some((t) => t === "") || new Set(out.map((t) => t.toLowerCase())).size !== out.length ? null : out;
}

/** The `taughtBy` sentence of a raw question, trimmed; "" if none. */
export const taughtSentence = (raw: Record<string, unknown>): string => sentence(raw["taughtBy"], 400);
