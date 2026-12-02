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
 * - a number gap reads a number from the answer (see `parseNumber`) and is right when it is
 *   within the tolerance of the value, the edges included. An answer that cannot be read
 *   as a number, or that names another unit, is not an answer at all (`unreadable`): it is
 *   not checked and not recorded, and the learner is asked to write it again.
 * - a question is right only when every gap is; there is no part credit.
 *
 * What a caller may rely on:
 * - `checkFill` never throws: a missing or blank entry is wrong; an unreadable number is flagged, not counted.
 * - The grade is the tap's: whole, by code, on every key point (`tapGrade`).
 * - `validateFillQuestion` says whether a question can be asked and answered
 *   (1 or 2 gaps; each text gap has accepted answers that are not the same
 *   once normalised; each number gap is finite with a tolerance of 0 or more),
 *   for whoever writes questions to call before keeping one.
 * - `promptParts` cuts a prompt at its gap markers (`[[1]]`, `[[2]]`) so a screen draws a box where
 *   each one stood; a gap with no marker is drawn after the prompt, in order.
 */
import type { FillGap, FillQuestion } from "../types";

interface GapResult {
  readonly right: boolean;
  /** What the learner entered, as entered. */
  readonly given: string;
  /** The right answer as words: the first accepted answer, or the number (with its range). */
  readonly expected: string;
  /**
   * A number gap's entry could not be read as a number (or has a different unit): it is not an answer, right or wrong.
   */
  readonly unreadable: boolean;
}

export interface FillResult {
  readonly right: boolean;
  readonly gaps: readonly GapResult[];
  /**
   * Some number gap's entry could not be read: the answer is not to be recorded, and the learner is asked to write it
   * as a number.
   */
  readonly unreadable: boolean;
  /** The right answer as text, one line per gap. */
  readonly answer: readonly string[];
}

/** A cloze has at most this many gaps: more is a sentence to rebuild, not a gap to fill. */
const MAX_GAPS = 2;
const MAX_ACCEPTED = 6;
const MAX_UNIT = 12;

const MARKER = /\[\[([1-9])\]\]/g;

/** Quote marks, which are never part of an answer. */
const QUOTES = /^["\u201c\u201d\u00ab\u00bb]+|["\u201c\u201d\u00ab\u00bb]+$/g;
const OPEN = "([{";
const CLOSE = ")]}";

/** Drops a bracket at an end that has no partner in the text: "(the ring" and "ring)" lose it, "O(n)" does not. */
function unbalanced(text: string): string {
  let t = text;
  for (;;) {
    const first = t[0] ?? "";
    const last = t[t.length - 1] ?? "";
    const count = (c: string) => [...t].filter((x) => x === c).length;
    if (OPEN.includes(first) && count(first) > count(CLOSE[OPEN.indexOf(first)] ?? "")) t = t.slice(1).trimStart();
    else if (CLOSE.includes(last) && count(last) > count(OPEN[CLOSE.indexOf(last)] ?? "")) t = t.slice(0, -1).trimEnd();
    else return t;
  }
}

/** A text as it is compared: see the module's opening. */
export function normalise(text: string): string {
  let t = text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b']/g, "")
    .replace(/[\u2212\u2010-\u2015]/g, "-")
    // A hyphen or underscore between letters or digits is a space ("mod-n"); at the start it is a sign ("-5").
    .replace(/(?<=[\p{L}\p{N}])[-_]+(?=[\p{L}\p{N}])/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(QUOTES, "")
    .trim();
  // Sentence punctuation at the end goes; "!" and "?" stay after a lone letter or digit ("n!"). Symbols that belong to
  // the token (+ # % - . degrees) stay.
  for (;;) {
    const before = t;
    t = t.replace(/[.,;:]+$/, "");
    if (!/(^|\s)[\p{L}\p{N}][!?]$/u.test(t)) t = t.replace(/[!?]+$/, "");
    t = unbalanced(t.trim());
    if (t === before) break;
  }
  return t.replace(/^(?:a|an|the) /, "").trim();
}

const VULGAR: Record<string, string> = {
  "\u00bc": " 1/4",
  "\u00bd": " 1/2",
  "\u00be": " 3/4",
  "\u2153": " 1/3",
  "\u2154": " 2/3",
  "\u215b": " 1/8",
};
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, million: 1e6, billion: 1e9 };

/**
 * The number in an answer, or null if it cannot be read as one. Read: a sign, "~", "\u2248", "about", "around" and
 * currency signs before it are dropped; digits with thousands separators or a decimal point or comma; "e" and "x 10^n"
 * powers, "10^6"; fractions, mixed ("2 1/2") and vulgar ("\u00bd"); a scale (1.5k, 3 million; not "m" or "b", which are
 * units). After the number only a blank, "%" or the gap's `unit` (with a plural "s") may follow: any other word is a
 * different unit or a different answer, and is not read. A range ("40-50", "40 to 50") is not one number and is not
 * read. A European "1.000" is read as 1 (a point is the decimal point).
 */
export function parseNumber(text: string, unit?: string): number | null {
  let t = text
    .trim()
    .toLowerCase()
    .replace(/[\u2212\u2012-\u2014]/g, "-")
    .replace(/[\u00bc\u00bd\u00be\u2153\u2154\u215b]/g, (c) => VULGAR[c] ?? c)
    .trim();
  t = t.replace(/^(?:~|\u2248|about|around|approx\.?|roughly|circa)\s*/, "").replace(/^[$\u20ac\u00a3\u00a5]\s*/, "");
  let value: number;
  let rest: string;
  const mixed = /^([+-]?)(\d+)\s+(\d+)\s*\/\s*(\d+)(?!\d)/.exec(t);
  const fraction = /^([+-]?)(\d+)\s*\/\s*(\d+)(?!\d)/.exec(t);
  if (mixed) {
    if (Number(mixed[4]) === 0) return null;
    value = (mixed[1] === "-" ? -1 : 1) * (Number(mixed[2]) + Number(mixed[3]) / Number(mixed[4]));
    rest = t.slice(mixed[0].length);
  } else if (fraction) {
    if (Number(fraction[3]) === 0) return null;
    value = (fraction[1] === "-" ? -1 : 1) * (Number(fraction[2]) / Number(fraction[3]));
    rest = t.slice(fraction[0].length);
  } else {
    // 1,000 / 1 000 / 1_000 group thousands; "1,5" and "0,25" are decimal commas.
    const m =
      /^([+-]?)(\d{1,3}(?:[,_ ]\d{3})+|\d+)(?:([.,])(\d+))?(?:e([+-]?\d+))?/.exec(t) ??
      /^([+-]?)()(?:([.,])(\d+))(?:e([+-]?\d+))?/.exec(t);
    if (!m) return null;
    const whole = (m[2] ?? "").replace(/[,_ ]/g, "");
    const n = Number(
      `${m[1] === "-" ? "-" : ""}${whole === "" ? "0" : whole}${m[4] ? `.${m[4]}` : ""}${m[5] ? `e${m[5]}` : ""}`,
    );
    if (!Number.isFinite(n)) return null;
    value = n;
    rest = t.slice(m[0].length);
    // A power: "3 x 10^8", "3*10**8", or a bare "10^6".
    const power = /^\s*(?:[x\u00d7*]\s*10|)\s*(?:\^|\*\*)\s*([+-]?\d+)/.exec(rest);
    const times = /^\s*[x\u00d7*]\s*10\s*(?:\^|\*\*)\s*([+-]?\d+)/.exec(rest);
    if (times) {
      value *= 10 ** Number(times[1]);
      rest = rest.slice(times[0].length);
    } else if (power && value === 10) {
      value = 10 ** Number(power[1]);
      rest = rest.slice(power[0].length);
    }
  }
  rest = rest.trim().replace(/[.]$/, "").trim();
  const u = (unit ?? "").trim().toLowerCase();
  const isUnit = (r: string) => r !== "" && u !== "" && (r === u || r === `${u}s` || `${r}s` === u);
  if (/^(?:-|to\b|\u2013)\s*[$\u20ac\u00a3\u00a5]?\s*[0-9.]/.test(rest) || /^to\s+\d/.test(rest)) return null;
  if (rest !== "" && rest !== "%" && !isUnit(rest)) {
    // A scale: 1.5k, 2M, 3 million, then the unit, if any.
    const sc = /^(k|thousand|million|billion)\b\s*(.*)$/.exec(rest);
    if (!sc) return null;
    const [, scaleWord = "", tail = ""] = sc;
    const after = tail.trim();
    if (after !== "" && after !== "%" && !isUnit(after)) return null;
    value *= SCALE[scaleWord] ?? 1;
  }
  return Number.isFinite(value) ? value : null;
}

const EPS = 1e-9;
const show = (n: number): string => String(Number(n.toPrecision(12)));

/** A number gap's right answer in words: the value, or, with a tolerance, the range it takes. */
function numberWords(g: Extract<FillGap, { kind: "number" }>): string {
  const unit = g.unit ? ` ${g.unit}` : "";
  return g.tolerance > 0
    ? `between ${show(g.value - g.tolerance)} and ${show(g.value + g.tolerance)}${unit}`
    : `${show(g.value)}${unit}`;
}

function checkGap(gap: FillGap, entry: string): GapResult {
  if (gap.kind === "text") {
    const said = normalise(entry);
    return {
      right: said !== "" && gap.accepted.some((a) => normalise(a) === said),
      given: entry,
      expected: gap.accepted[0] ?? "",
      unreadable: false,
    };
  }
  const n = parseNumber(entry, gap.unit);
  const unreadable = entry.trim() !== "" && n === null;
  return {
    right: n !== null && Math.abs(n - gap.value) <= gap.tolerance + EPS * Math.max(1, Math.abs(gap.value)),
    given: entry,
    expected: numberWords(gap),
    unreadable,
  };
}

export function checkFill(question: Pick<FillQuestion, "gaps">, given: readonly string[]): FillResult {
  const gaps = question.gaps.map((g, i) => checkGap(g, given[i] ?? ""));
  return {
    right: gaps.length > 0 && gaps.every((g) => g.right),
    gaps,
    answer: gaps.map((g) => g.expected),
    unreadable: gaps.some((g) => g.unreadable),
  };
}

/**
 * The gaps (from 0) whose entry is not an answer yet because it cannot be read as a number: the screen says so and does
 * not send it.
 */
export const unreadableGaps = (question: Pick<FillQuestion, "gaps">, given: readonly string[]): number[] =>
  question.gaps.flatMap((g, i) =>
    g.kind === "number" && (given[i] ?? "").trim() !== "" && parseNumber(given[i] ?? "", g.unit) === null ? [i] : [],
  );

/** What the attempt records for this answer: the entries, one per gap. */
export const fillAnswer = (given: readonly string[]): { gaps: string[] } => ({ gaps: [...given] });

/**
 * A prompt cut at its gap markers: the text between them, and each gap's place (from 0). Markers that do not name a gap
 * of the question are left in the text.
 */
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
const marked = (prompt: string, gaps: number): number[] =>
  promptParts(prompt, gaps).flatMap((p) => (typeof p === "string" ? [] : [p.gap]));

/**
 * Why a fill question cannot be asked, as a sentence, or null when it can:
 * 1 or 2 gaps; a text gap has 1 to 6 accepted answers, none blank, none the same as another once normalised; a number
 * gap is finite with a tolerance of 0 or more and a unit of at most 12 characters; the prompt marks every gap or none
 * (an unmarked gap is drawn after the prompt), each once, and marks no gap the question lacks.
 */
export function validateFillQuestion(question: Pick<FillQuestion, "prompt" | "gaps">): string | null {
  const { gaps, prompt } = question;
  if (gaps.length < 1 || gaps.length > MAX_GAPS) return `A fill question has 1 or ${MAX_GAPS} gaps.`;
  for (const g of gaps) {
    if (g.kind === "text") {
      const said = g.accepted.map(normalise);
      if (g.accepted.length < 1 || g.accepted.length > MAX_ACCEPTED || said.some((s) => s === ""))
        return "A text gap has accepted answers, none blank.";
      if (new Set(said).size !== said.length) return "Two accepted answers are the same.";
    } else {
      if (!Number.isFinite(g.value) || !Number.isFinite(g.tolerance) || g.tolerance < 0)
        return "A number gap has a value and a tolerance of 0 or more.";
      if ((g.unit ?? "").length > MAX_UNIT) return "A unit is short.";
    }
  }
  const all = [...prompt.matchAll(MARKER)].map((m) => Number(m[1]) - 1);
  if (all.some((i) => i >= gaps.length)) return "The prompt marks a gap the question does not have.";
  const seen = marked(prompt, gaps.length);
  if (new Set(seen).size !== seen.length) return "A gap is marked twice.";
  if (seen.length !== 0 && seen.length !== gaps.length) return "The prompt marks every gap or none.";
  // The prompt is cut at the markers before it is read as Markdown, so formatting may not run across a gap.
  if (/[*_`~$]\[\[[1-9]\]\]|\[\[[1-9]\]\][*_`~$]/.test(prompt)) return "Formatting may not touch a gap.";
  return null;
}
