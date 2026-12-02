/**
 * Self-marking: from the must-haves a learner ticks after sending a typed
 * answer to a mark for each key point, and from a whole answer's marks to its
 * one word.
 *
 * Hides: how ticks become a mark (all ticked is Got it, more than the rules'
 * `selfMark.mostly` share is Mostly, any is Partly, none is Not yet) and how
 * several points' marks become the word shown for the answer (Right, Mostly
 * correct, Somewhat correct, Incorrect). The learner may change a proposed
 * mark; whether the learner's and the model's marks agree, and which one
 * stands, is decided in evidence.ts and not here.
 *
 * What a caller may rely on: both functions are pure and never throw;
 * `markFromTicks` has no proposal (null) for a key point with no must-haves,
 * so the learner chooses; ticks beyond the total count as all ticked;
 * `overallWord` ignores points left untested and is null when none was tested.
 */
import type { KeyPointId, MustHaveId } from "../ids";
import type { Rules } from "./rules";
import type { Grade, Mark } from "../types";

/**
 * The proposed mark for a key point whose `total` must-haves the learner ticked `ticked` of, or null when there are
 * none to tick.
 */
export function markFromTicks(ticked: number, total: number, rules: Pick<Rules, "selfMark">): Mark | null {
  if (total <= 0) return null;
  const n = Math.min(Math.max(ticked, 0), total);
  if (n === total) return "gotIt";
  if (n === 0) return "notYet";
  return n / total > rules.selfMark.mostly ? "mostly" : "partly";
}

export const MARK_WORDS: Readonly<Record<Mark, string>> = {
  gotIt: "Got it",
  mostly: "Mostly",
  partly: "Partly",
  notYet: "Not yet",
};

export type OverallWord = "Right" | "Mostly correct" | "Somewhat correct" | "Incorrect";

/** The word for a whole answer from the marks of the points it was marked on. */
export function overallWord(marks: readonly (Mark | "untested")[]): OverallWord | null {
  const tested = marks.filter((m): m is Mark => m !== "untested");
  if (tested.length === 0) return null;
  if (tested.every((m) => m === "gotIt")) return "Right";
  if (tested.every((m) => m === "gotIt" || m === "mostly")) return "Mostly correct";
  if (tested.every((m) => m === "notYet")) return "Incorrect";
  return "Somewhat correct";
}

/** A key point as self-marking sees it: its must-haves, in order. */
interface MarkedPoint {
  readonly id: KeyPointId;
  readonly mustHaves: readonly { readonly id: MustHaveId }[];
}

interface SelfMark {
  readonly id: KeyPointId;
  /** What the learner's ticks propose (null when there is nothing to tick). */
  readonly proposed: Mark | null;
  /** The mark that stands: the learner's own choice if they changed it, else the proposal; null until there is one. */
  readonly mark: Mark | null;
  readonly ticked: MustHaveId[];
}

/** Each point's self-mark from the must-haves ticked and the marks the learner chose over the proposals. */
export function selfMarks(
  points: readonly MarkedPoint[],
  ticked: readonly MustHaveId[],
  chosen: Readonly<Partial<Record<KeyPointId, Mark>>>,
  rules: Pick<Rules, "selfMark">,
): SelfMark[] {
  return points.map((p) => {
    const mine = p.mustHaves.filter((m) => ticked.includes(m.id)).map((m) => m.id);
    const proposed = markFromTicks(mine.length, p.mustHaves.length, rules);
    return { id: p.id, proposed, mark: chosen[p.id] ?? proposed, ticked: mine };
  });
}

/** The learner's grade of an answer, or null while some point has no mark yet. */
export function selfGrade(
  points: readonly MarkedPoint[],
  ticked: readonly MustHaveId[],
  chosen: Readonly<Partial<Record<KeyPointId, Mark>>>,
  rules: Pick<Rules, "selfMark">,
): Grade | null {
  const graded: Grade["points"] = {};
  for (const m of selfMarks(points, ticked, chosen, rules)) {
    if (m.mark === null) return null;
    graded[m.id] = { mark: m.mark, ticked: m.ticked };
  }
  return { by: { kind: "learner" }, points: graded };
}
