import { describe, expect, it } from "vitest";
import { isMarkerLine, lessonMarkdown, parseLesson } from "./content";
import { tid } from "../testing/testkit";

const C = tid("c", 1);

describe("what is a marker line", () => {
  const marker = `<!-- jukpo:card ${C} -->`;
  it("is any line that reads as a marker once trimmed, however it is padded", () => {
    for (const pad of ["", " ", "\t", " ", "﻿", " ", "\v", "\f", "  \t"]) {
      expect(isMarkerLine(`${pad}${marker}${pad}`), JSON.stringify(pad)).toBe(true);
    }
    expect(isMarkerLine("<!-- JUKPO:opener hook -->")).toBe(true);
    expect(isMarkerLine("<!--jukpo:card x-->")).toBe(true);
  });
  it("is not ordinary text, or a comment that is not Jukpo's", () => {
    expect(isMarkerLine("Text then <!-- jukpo:card c -->")).toBe(false);
    expect(isMarkerLine("<!-- a comment -->")).toBe(false);
    expect(isMarkerLine("")).toBe(false);
  });
  it("is what parseLesson cuts on, so padded markers in a file are read the same way", () => {
    const text = lessonMarkdown({ opener: { kind: "hook", text: "Hello" }, cards: [{ card: C, text: "Body" }] }).replace(`<!-- jukpo:card ${C} -->`, `\u00a0<!-- jukpo:card ${C} -->`);
    expect(parseLesson(text)?.cards).toEqual([{ card: C, text: "Body" }]);
  });
});
