import { describe, expect, it } from "vitest";
import { readFill } from "./tap-reading";

describe("readFill", () => {
  it("keeps one of two accepted answers that grade the same, rather than refusing the question", () => {
    const read = readFill({
      prompt: "Australia's capital is [[1]].",
      gaps: [{ accepted: ["Canberra", "canberra", "Canberra city"] }],
    });
    expect(read).toEqual({
      prompt: "Australia's capital is [[1]].",
      gaps: [{ kind: "text", accepted: ["Canberra", "Canberra city"] }],
    });
  });

  it("still refuses a gap with no answer", () => {
    expect(typeof readFill({ prompt: "It is [[1]].", gaps: [{ accepted: [] }] })).toBe("string");
  });
});
