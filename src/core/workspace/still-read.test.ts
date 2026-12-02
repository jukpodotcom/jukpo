import { describe, expect, it } from "vitest";
import { learnerMessage } from "../learner-message";
import type { SpaceId } from "../ids";
import { RecordError } from "../record/context";
import { stillReadWords } from "./still-read";

const titles: Record<string, string> = { s_a: "Chemistry", s_b: "Physics" };
const titleOf = (id: string) => titles[id];
const stillRead = (...readers: string[]) => new RecordError("read-only", "s_a is still read", readers as SpaceId[]);

describe("a refused Delete forever", () => {
  it("says which Space still shows ideas kept here", () => {
    const e = stillReadWords(stillRead("s_b"), "s_a", titleOf);
    expect(learnerMessage(e)).toBe("“Chemistry” can't be deleted yet: “Physics” still shows ideas kept here.");
    expect(e).toMatchObject({ code: "read-only", readers: ["s_b"] });
  });
  it("names a Space that is not listed without its id", () => {
    expect(learnerMessage(stillReadWords(stillRead("s_x", "s_b"), "s_a", titleOf))).toContain(
      "“another Space”, “Physics” still",
    );
  });
  it("leaves any other error as it was", () => {
    const stale = new RecordError("stale", "x");
    expect(stillReadWords(stale, "s_a", titleOf)).toBe(stale);
    const readOnly = new RecordError("read-only", "s_a is archived");
    expect(stillReadWords(readOnly, "s_a", titleOf)).toBe(readOnly);
  });
});
