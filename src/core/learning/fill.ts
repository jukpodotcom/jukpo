/**
 * Fill: checking what a learner typed into the gaps of a question, by code.
 * One mechanic for two ways to ask: a cloze (one or two gaps in a sentence, each
 * with the words that are accepted) and a number (a value with a tolerance and a
 * unit, which also takes a range: "between 3 and 5" is 4 give or take 1).
 *
 * Hides what "the same answer" means, so no caller compares text itself:
 * - a text gap is right when the answer is one of the accepted ones after both are
 *   normalised: case, accents, spacing, hyphens, a leading "a", "an" or "the", and
 *   punctuation at either end are ignored; nothing else is (no spelling guesses:
 *   a wrong word is wrong, and the learner is shown the accepted one);
 * - a number gap reads a number from the answer ("1,000", "1 000", "0.5", "1/4",
 *   "2.5 km", "50%"; a comma before one or two last digits is a decimal comma) and is right
 *   when it is within the tolerance of the value, the edges included; a unit typed
 *   after the number is ignored, since the unit is shown beside the box.
 * - a question is right only when every gap is; there is no part credit.
 *
 * What a caller may rely on:
 * - `checkFill` never throws: a missing, blank or unreadable entry is wrong.
 * - The grade is the tap's: whole, by code, on every key point (`tapGrade`).
 * - `validateFillQuestion` says whether a question can be asked and answered
 *   (1 or 2 gaps; each text gap has accepted answers that are not the same
 *   once normalised; each number gap is finite with a tolerance of 0 or more),
 *   for whoever writes questions to call before keeping one.
 * - `promptParts` cuts a prompt at its gap markers (`[[1]]`, `[[2]]`) so a screen draws a box where
 *   each one stood; a gap with no marker is drawn after the prompt, in order.
 */
import type { FillGap, FillQuestion } from "../types";

export interface GapResult {
  readonly right: boolean;
  /** What the learner entered, as entered. */
  readonly given: string;
  /** The right answer as words: the first accepted answer, or the number (with its range). */
  readonly expected: string;
}

export interface FillResult {
  readonly right: boolean;
  readonly gaps: readonly GapResult[];
  /** The right answer as text, one line per gap. */
  readonly answer: readonly string[];
}

/** A cloze has at most this many gaps: more is a sentence to rebuild, not a gap to fill. */
export const MAX_GAPS = 2;
export const MAX_ACCEPTED = 6;
export const MAX_UNIT = 12;

const MARKER = /\[\[([1-9])\]\]/g;

/** A text as it is compared: see the module's opening. */
export function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[‘’‛']/g, "")
    .replace(/[-_‐-―]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/^(?:a|an|the) /, "")
    .trim();
}

/** The number in an answer, or null if there is none. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/[−‒-—]/g, "-");
  const fraction = /^([+-]?\d+)\s*\/\s*(\d+)(?!\d)/.exec(t);
  if (fraction) {
    const d = Number(fraction[2]);
    return d === 0 ? null : Number(fraction[1]) / d;
  }
  // 1,000 / 1 000 / 1_000 group thousands; "1,5" and "0,25" are decimal commas.
  const m = /^([+-]?)(\d{1,3}(?:[,_ ]\d{3})+|\d+)(?:([.,])(\d+))?(?:e([+-]?\d+))?/i.exec(t) ?? /^([+-]?)()(?:([.,])(\d+))(?:e([+-]?\d+))?/i.exec(t);
  if (!m) return null;
  // "1,500" is thousands (the first alternative takes it); a comma after plain digits ("1,5") is the decimal point.
  const whole = (m[2] ?? "").replace(/[,_ ]/g, "");
  const fraction2 = m[4] ?? "";
  const n = Number(`${m[1] === "-" ? "-" : ""}${whole === "" ? "0" : whole}${fraction2 ? `.${fraction2}` : ""}${m[5] ? `e${m[5]}` : ""}`);
  return Number.isFinite(n) ? n : null;
}

const EPS = 1e-9;
const show = (n: number): string => String(Number(n.toPrecision(12)));

/** A number gap's right answer in words: the value, or, with a tolerance, the range it takes. */
function numberWords(g: Extract<FillGap, { kind: "number" }>): string {
  const unit = g.unit ? ` ${g.unit}` : "";
  return g.tolerance > 0 ? `between ${show(g.value - g.tolerance)} and ${show(g.value + g.tolerance)}${unit}` : `${show(g.value)}${unit}`;
}

function checkGap(gap: FillGap, entry: string): GapResult {
  if (gap.kind === "text") {
    const said = normalise(entry);
    return { right: said !== "" && gap.accepted.some((a) => normalise(a) === said), given: entry, expected: gap.accepted[0] ?? "" };
  }
  const n = parseNumber(entry);
  return { right: n !== null && Math.abs(n - gap.value) <= gap.tolerance + EPS * Math.max(1, Math.abs(gap.value)), given: entry, expected: numberWords(gap) };
}

export function checkFill(question: Pick<FillQuestion, "gaps">, given: readonly string[]): FillResult {
  const gaps = question.gaps.map((g, i) => checkGap(g, given[i] ?? ""));
  return { right: gaps.length > 0 && gaps.every((g) => g.right), gaps, answer: gaps.map((g) => g.expected) };
}

/** What the attempt records for this answer: the entries, one per gap. */
export const fillAnswer = (given: readonly string[]): { gaps: string[] } => ({ gaps: [...given] });

/** A prompt cut at its gap markers: the text between them, and each gap's place (from 0). Markers that do not name a gap of the question are left in the text. */
export function promptParts(prompt: string, gaps: number): readonly (string | { readonly gap: number })[] {
  const out: (string | { gap: number })[] = [];
  let at = 0;
  for (const m of prompt.matchAll(MARKER)) {
    const gap = Number(m[1]) - 1;
    if (gap >= gaps) continue;
    if (m.index > at) out.push(prompt.slice(at, m.index));
    out.push({ gap });
    at = m.index + m[0].length;
  }
  if (at < prompt.length) out.push(prompt.slice(at));
  return out;
}

/** The gaps that have a marker in the prompt, in the order they appear. */
const marked = (prompt: string, gaps: number): number[] => promptParts(prompt, gaps).flatMap((p) => (typeof p === "string" ? [] : [p.gap]));

/**
 * Why a fill question cannot be asked, as a sentence, or null when it can:
 * 1 or 2 gaps; a text gap has 1 to 6 accepted answers, none blank, none the same as another once normalised; a number gap
 * is finite with a tolerance of 0 or more and a unit of at most 12 characters; the prompt marks every gap or none (an
 * unmarked gap is drawn after the prompt), each once, and marks no gap the question lacks.
 */
export function validateFillQuestion(question: Pick<FillQuestion, "prompt" | "gaps">): string | null {
  const { gaps, prompt } = question;
  if (gaps.length < 1 || gaps.length > MAX_GAPS) return `A fill question has 1 or ${MAX_GAPS} gaps.`;
  for (const g of gaps) {
    if (g.kind === "text") {
      const said = g.accepted.map(normalise);
      if (g.accepted.length < 1 || g.accepted.length > MAX_ACCEPTED || said.some((s) => s === "")) return "A text gap has accepted answers, none blank.";
      if (new Set(said).size !== said.length) return "Two accepted answers are the same.";
    } else {
      if (!Number.isFinite(g.value) || !Number.isFinite(g.tolerance) || g.tolerance < 0) return "A number gap has a value and a tolerance of 0 or more.";
      if ((g.unit ?? "").length > MAX_UNIT) return "A unit is short.";
    }
  }
  const all = [...prompt.matchAll(MARKER)].map((m) => Number(m[1]) - 1);
  if (all.some((i) => i >= gaps.length)) return "The prompt marks a gap the question does not have.";
  const seen = marked(prompt, gaps.length);
  if (new Set(seen).size !== seen.length) return "A gap is marked twice.";
  if (seen.length !== 0 && seen.length !== gaps.length) return "The prompt marks every gap or none.";
  return null;
}
