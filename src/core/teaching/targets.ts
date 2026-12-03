/**
 * A key point's targets: how the lesson call asks for them, and how a reply's are read and bounded. Hides the rules
 * that cut, fill and make them up, so after reading every key point has one to `targetsPerPoint` valid targets, the
 * idea no more than `targetsPerIdea`, and every must-have is shown by one. Callers may rely on: `readTargets` never
 * throws and never refuses a lesson.
 */
import { TARGET_KINDS, type IdeaKind, type TargetKind } from "../types";
import type { TeachingTarget } from "../record/space-teaching";
import { targetKindOf } from "../learning/catalogue";
import { DEFAULT_RULES, type Rules } from "../learning/rules";
import { line, objects, sentence } from "../drafting/text";
import { appearsIn, wordKey } from "./loose-match";

/** What each kind of content is, in the words the prompts use. */
export const KIND_WORDS: Readonly<Record<TargetKind, string>> = {
  term: "a definition, a name or a fact",
  distinction: "a line between this and a neighbouring idea",
  mechanism: "a cause: why or how something comes about",
  procedure: "steps in an order, or a calculation",
  tradeoff: "a choice that depends on conditions",
  code: "something written or read in a formal language",
};

/** The lesson contract's words on targets; the numbers are the default bounds, which the reader holds to. */
export const TARGETS_ASKED = `For every key point also write "targets": the separate things that understanding it \
lets a person do, in order from what must be known first, 1 to ${DEFAULT_RULES.targetsPerPoint} for a key point and \
no more than ${DEFAULT_RULES.targetsPerIdea} for the whole idea. How many you write is how many questions the key \
point is worth: a plain fact has one; a mechanism with a boundary and a consequence has four. Never pad, and never \
write two targets that test the same thing. A target is {"kind": "${TARGET_KINDS.join("|")}", "claim": "...", \
"shows": [1, 2], "guards": "W2", "taughtBy": "..."}:
- "kind" is what the content is:
${TARGET_KINDS.map((k) => `  - ${k}: ${KIND_WORDS[k]}`).join("\n")}
- "claim" is what the learner can do or say once they understand it, in one sentence.
- "shows" are the numbers (from 1) of the key point's must-haves that an answer to it shows.
- "guards" names the key point's wrong answer it guards against (W1, W2, ...); leave it out when none fits.
- "taughtBy" is one sentence copied exactly from the lesson that teaches it.`;

/** A key point as the lesson reply wrote it: its must-haves and wrong answers, and the targets as written. */
export interface WrittenPoint {
  readonly id: string;
  readonly text: string;
  readonly mustHaves: readonly string[];
  readonly wrongs: number;
  readonly targets: unknown;
}

interface LessonText {
  readonly opener: string;
  readonly cards: readonly { readonly text: string; readonly keyPoints: readonly string[] }[];
}

/**
 * Each key point's targets, in the order of `points`: those written, cut to what is taught, distinct and shows or
 * guards something, within the bounds; one made from the key point if none is left; every must-have shown.
 */
export function readTargets(
  points: readonly WrittenPoint[],
  lesson: LessonText,
  idea: IdeaKind,
  rules: Pick<Rules, "targetsPerPoint" | "targetsPerIdea">,
): TeachingTarget[][] {
  const whole = [lesson.opener, ...lesson.cards.map((c) => c.text)].join("\n\n");
  const kept = points.map((p) => distinct(readWritten(p, whole, lesson, idea)).slice(0, rules.targetsPerPoint));
  cutToIdea(kept, rules.targetsPerIdea);
  return points.map((p, n) => {
    const own = kept[n] ?? [];
    return showEveryMustHave(own.length > 0 ? own : [madeUp(p, lesson, idea)], p.mustHaves.length);
  });
}

function readWritten(p: WrittenPoint, whole: string, lesson: LessonText, idea: IdeaKind): TeachingTarget[] {
  return objects(p.targets).flatMap((raw) => {
    const claim = line(raw["claim"], 300);
    const taught = sentence(raw["taughtBy"], 400);
    if (claim === "" || !appearsIn(taught, whole)) return [];
    const shows = numbers(raw["shows"]).filter((n) => n < p.mustHaves.length);
    const guards = wrongIndex(raw["guards"], p.wrongs);
    // Not padded: a target that shows nothing and guards nothing tests nothing the key point needs.
    if (shows.length === 0 && guards === undefined) return [];
    const card = lesson.cards.findIndex((c) => appearsIn(taught, c.text));
    return [
      {
        kind: targetKindOf(raw["kind"], idea),
        claim,
        shows,
        ...(guards !== undefined ? { guards } : {}),
        taughtBy: { ...(card >= 0 ? { card } : {}), sentence: taught },
      },
    ];
  });
}

/** The must-haves a reply numbers from 1, as places from 0, each once. */
function numbers(value: unknown): number[] {
  const list = Array.isArray(value) ? value : [value];
  const places = list.flatMap((v) => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
    return Number.isInteger(n) && n >= 1 ? [n - 1] : [];
  });
  return [...new Set(places)].sort((a, b) => a - b);
}

/** "W2" or "P1.W2" as the place (from 0) of one of `count` wrong answers; anything else names none. */
function wrongIndex(value: unknown, count: number): number | undefined {
  const m = typeof value === "string" ? /W(\d+)\s*$/i.exec(value.trim()) : null;
  const index = m ? Number(m[1]) - 1 : -1;
  return index >= 0 && index < count ? index : undefined;
}

/** Drops a target that repeats an earlier one: the same kind, must-haves and wrong answer, or the same words. */
function distinct(targets: readonly TeachingTarget[]): TeachingTarget[] {
  const tests = new Set<string>();
  const words = new Set<string>();
  return targets.filter((t) => {
    const test = `${t.kind}|${t.shows.join(",")}|${t.guards ?? ""}`;
    const said = wordKey(t.claim);
    if (tests.has(test) || words.has(said)) return false;
    tests.add(test);
    words.add(said);
    return true;
  });
}

/** Past `most` for the idea, cuts the last target of the key point with the most, never a key point's only one. */
function cutToIdea(kept: TeachingTarget[][], most: number): void {
  const count = () => kept.reduce((n, list) => n + list.length, 0);
  while (count() > most) {
    const widest = kept.reduce((best, list, n) => (list.length >= (kept[best]?.length ?? 0) ? n : best), 0);
    const list = kept[widest];
    if (!list || list.length <= 1) return;
    list.pop();
  }
}

/** A key point left with no target is tested as a whole: its idea's usual kind, showing every must-have. */
function madeUp(p: WrittenPoint, lesson: LessonText, idea: IdeaKind): TeachingTarget {
  const at = lesson.cards.findIndex((c) => c.keyPoints.includes(p.id));
  const card = at >= 0 ? at : 0;
  return {
    kind: targetKindOf(undefined, idea),
    claim: p.text,
    shows: p.mustHaves.map((_, i) => i),
    taughtBy: { card, sentence: firstSentence(lesson.cards[card]?.text ?? lesson.opener) },
  };
}

/** The first sentence of a card's prose, past its heading. */
function firstSentence(markdown: string): string {
  const prose = markdown
    .split("\n")
    .map((l) => l.replace(/^[>\-*\s]+/, "").trim())
    .find((l) => l !== "" && !l.startsWith("#"));
  return (prose ?? "").split(/(?<=[.!?])\s/)[0] ?? "";
}

/** A must-have no target shows is added to the first, so everything that matters is asked. */
function showEveryMustHave(targets: TeachingTarget[], mustHaves: number): TeachingTarget[] {
  const shown = new Set(targets.flatMap((t) => t.shows));
  const missing = Array.from({ length: mustHaves }, (_, i) => i).filter((i) => !shown.has(i));
  const [first, ...rest] = targets;
  if (!first || missing.length === 0) return targets;
  return [{ ...first, shows: [...first.shows, ...missing].sort((a, b) => a - b) }, ...rest];
}
