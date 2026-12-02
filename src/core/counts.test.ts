import { describe, expect, it } from "vitest";
import { plural } from "./counts";
import { levelGroup } from "./learning/levels";

describe("counts as the learner reads them", () => {
  it("says a number with its noun, one and many", () => {
    expect(plural(1, "idea")).toBe("1 idea");
    expect(plural(0, "idea")).toBe("0 ideas");
    expect(plural(2, "answer is", "answers are")).toBe("2 answers are");
  });

  it("groups the levels a summary counts: learned is still under way, mastered is held", () => {
    expect((["new", "learning", "learned", "holding", "mastered"] as const).map(levelGroup)).toEqual([
      "new",
      "learning",
      "learning",
      "holding",
      "holding",
    ]);
  });
});
