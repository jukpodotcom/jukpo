import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, MARK_WORDS, selfMarks, type KeyPointId, type MustHaveId } from "../../src/core";
import { markResult, SELF_MARK } from "../../src/ui/app/words";

const k = (n: string) => `k_${n.padStart(12, "0")}` as KeyPointId;
const m = (n: string) => `m_${n.padStart(12, "0")}` as MustHaveId;
const points = [
  { id: k("1"), mustHaves: [{ id: m("1") }, { id: m("2") }] },
  { id: k("2"), mustHaves: [{ id: m("3") }] },
];

describe("self-marking as the learner sees it", () => {
  it("starts with nothing ticked, so every point reads Not yet", () => {
    const marks = selfMarks(points, [], {}, DEFAULT_RULES);
    expect(marks.map((x) => x.ticked)).toEqual([[], []]);
    expect(marks.map((x) => markResult(MARK_WORDS[x.mark!]))).toEqual(["→ Not yet", "→ Not yet"]);
  });
  it("reads the ticks in words beside each point", () => {
    const marks = selfMarks(points, [m("1"), m("3")], {}, DEFAULT_RULES);
    expect(marks.map((x) => markResult(MARK_WORDS[x.mark!]))).toEqual(["→ Partly", "→ Got it"]);
  });
  it("says the lower mark counts", () => {
    expect(SELF_MARK.grader).toContain("lower mark counts");
  });
});
