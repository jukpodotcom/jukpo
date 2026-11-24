import { describe, expect, it } from "vitest";
import { learnerMessage } from "../learner-message";
import { RecordError } from "../record/context";
import { stillReadWords } from "./still-read";

const titles: Record<string, string> = { s_a: "Chemistry", s_b: "Physics" };
const titleOf = (id: string) => titles[id];

describe("a refused Delete forever", () => {
  it("says which Space still shows ideas kept here", () => {
    const e = stillReadWords(new RecordError("read-only", "s_a is still read by s_b"), "s_a", titleOf);
    expect(learnerMessage(e)).toBe("“Chemistry” can't be deleted yet: “Physics” still shows ideas kept here.");
  });
  it("names a Space that is not listed without its id", () => {
    expect(learnerMessage(stillReadWords(new RecordError("read-only", "s_a is still read by s_x, s_b"), "s_a", titleOf))).toContain("“another Space”, “Physics” still");
  });
  it("leaves any other error as it was", () => {
    const e = new RecordError("stale", "x");
    expect(stillReadWords(e, "s_a", titleOf)).toBe(e);
  });
});
