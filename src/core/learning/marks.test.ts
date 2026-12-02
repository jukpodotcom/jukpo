import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "./rules";
import { markFromTicks, overallWord, selfGrade, selfMarks } from "./marks";
import { tid } from "../testing/testkit";

describe("markFromTicks", () => {
  const mark = (t: number, n: number) => markFromTicks(t, n, DEFAULT_RULES);
  it("all ticked is Got it, none is Not yet", () => {
    expect(mark(3, 3)).toBe("gotIt");
    expect(mark(0, 3)).toBe("notYet");
  });
  it("more than half is Mostly; exactly half or less is Partly", () => {
    expect(mark(2, 3)).toBe("mostly");
    expect(mark(3, 4)).toBe("mostly");
    expect(mark(1, 2)).toBe("partly");
    expect(mark(1, 3)).toBe("partly");
    expect(mark(2, 4)).toBe("partly");
  });
  it("reads the share from the rules", () => {
    expect(markFromTicks(1, 3, { selfMark: { mostly: 0.3 } })).toBe("mostly");
  });
  it("proposes nothing when there is nothing to tick, and clamps stray counts", () => {
    expect(mark(0, 0)).toBeNull();
    expect(mark(9, 3)).toBe("gotIt");
    expect(mark(-1, 3)).toBe("notYet");
  });
});

describe("overallWord", () => {
  it("is Right only when every point is Got it", () => {
    expect(overallWord(["gotIt", "gotIt"])).toBe("Right");
  });
  it("is Mostly correct when every point is Got it or Mostly", () => {
    expect(overallWord(["gotIt", "mostly"])).toBe("Mostly correct");
  });
  it("is Incorrect only when every point is Not yet", () => {
    expect(overallWord(["notYet", "notYet"])).toBe("Incorrect");
  });
  it("is Somewhat correct for anything between", () => {
    expect(overallWord(["gotIt", "notYet"])).toBe("Somewhat correct");
    expect(overallWord(["partly"])).toBe("Somewhat correct");
    expect(overallWord(["partly", "notYet"])).toBe("Somewhat correct");
  });
  it("leaves untested points out, and says nothing if none was tested", () => {
    expect(overallWord(["gotIt", "untested"])).toBe("Right");
    expect(overallWord(["untested"])).toBeNull();
    expect(overallWord([])).toBeNull();
  });
});

describe("self-marking a whole answer", () => {
  const k1 = tid("k", 1);
  const k2 = tid("k", 2);
  const [m1, m2, m3] = [tid("m", 1), tid("m", 2), tid("m", 3)];
  const points = [
    { id: k1, mustHaves: [{ id: m1 }, { id: m2 }] },
    { id: k2, mustHaves: [{ id: m3 }] },
  ];
  it("proposes a mark per point from its own ticks, ignoring ticks of other points", () => {
    expect(selfMarks(points, [m1, m3], {}, DEFAULT_RULES).map((s) => [s.proposed, s.mark, s.ticked])).toEqual([
      ["partly", "partly", [m1]],
      ["gotIt", "gotIt", [m3]],
    ]);
  });
  it("lets the learner change a mark, and keeps the ticks as ticked", () => {
    const [a] = selfMarks(points, [m1], { [k1]: "mostly" }, DEFAULT_RULES);
    expect(a).toEqual({ id: k1, proposed: "partly", mark: "mostly", ticked: [m1] });
  });
  it("is a learner grade with every point's mark and ticks", () => {
    expect(selfGrade(points, [m1, m2], { [k2]: "notYet" }, DEFAULT_RULES)).toEqual({
      by: { kind: "learner" },
      points: { [k1]: { mark: "gotIt", ticked: [m1, m2] }, [k2]: { mark: "notYet", ticked: [] } },
    });
  });
  it("is not a grade while a point with nothing to tick has no chosen mark", () => {
    const bare = [{ id: k1, mustHaves: [] }];
    expect(selfGrade(bare, [], {}, DEFAULT_RULES)).toBeNull();
    expect(selfGrade(bare, [], { [k1]: "partly" }, DEFAULT_RULES)).not.toBeNull();
  });
});
