import { describe, expect, it } from "vitest";
import { questionPrompt, readFill } from "./tap-reading";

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

describe("questionPrompt", () => {
  it("keeps a long prompt whole: a case and then its question", () => {
    const setting = "A feed stores posts in one database and three derived stores. ".repeat(10);
    const prompt = `${setting}Which is the system of record?`;
    expect(questionPrompt({ prompt })).toBe(prompt);
  });

  it("asks nothing for a runaway reply, rather than a prompt cut short", () => {
    expect(questionPrompt({ prompt: "x ".repeat(2100) })).toBe("");
  });
});
