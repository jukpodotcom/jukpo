/**
 * Self-marking: from the must-haves a learner ticks after sending a typed answer to a mark for each key point, and from
 * a whole answer's marks to its one word.
 *
 * Hides: how ticks become a mark (the rules' `selfMark.mostly` share) and how marks become the word shown for the
 * answer. Which mark stands when the learner's and the model's disagree is decided in evidence.ts.
 *
 * Callers may rely on: both functions are pure and never throw; `markFromTicks` proposes nothing (null) for a key point
 * with no must-haves; `overallWord` ignores untested points and is null when none was tested.
 */
import type { KeyPointId, MustHaveId } from "../ids";
import type { Rules } from "./rules";
import type { Grade, Mark } from "../types";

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

export function overallWord(marks: readonly (Mark | "untested")[]): OverallWord | null {
  const tested = marks.filter((m): m is Mark => m !== "untested");
  if (tested.length === 0) return null;
  if (tested.every((m) => m === "gotIt")) return "Right";
  if (tested.every((m) => m === "gotIt" || m === "mostly")) return "Mostly correct";
  if (tested.every((m) => m === "notYet")) return "Incorrect";
  return "Somewhat correct";
}

interface MarkedPoint {
  readonly id: KeyPointId;
  readonly mustHaves: readonly { readonly id: MustHaveId }[];
}

interface SelfMark {
  readonly id: KeyPointId;
  readonly proposed: Mark | null;
  /** The mark that stands: the learner's own choice if they changed it, else the proposal; null until there is one. */
  readonly mark: Mark | null;
  readonly ticked: MustHaveId[];
}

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
