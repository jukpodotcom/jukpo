import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "./rules";
import { markFromTicks, overallWord } from "./marks";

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
