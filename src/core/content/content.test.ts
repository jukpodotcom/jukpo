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

describe("a lesson kept before lessons were set out in paragraphs", () => {
  it("is read with its one-sentence paragraphs joined, in the opener and the cards, its list and lead-in kept", () => {
    const opener = "Imagine three servers that must agree on one log.\n\nAny of them may crash at any moment.\n\nHow could they still agree on what happened?";
    const card = [
      "Under normal operation, one node is the leader.",
      "Most nodes are followers.",
      "Followers remain passive.",
      "Key rules for a follower:",
      "- It never sends requests on its own.\n- It redirects clients to the leader.",
      "If a follower hears nothing, it becomes a candidate.",
      "It then asks the others for their votes.",
    ].join("\n\n");
    const kept = parseLesson(lessonMarkdown({ opener: { kind: "problem", text: opener }, cards: [{ card: C, text: card }] }))!;
    expect(kept.opener.text).toBe("Imagine three servers that must agree on one log. Any of them may crash at any moment. How could they still agree on what happened?");
    expect(kept.cards[0]!.text.split("\n\n")).toEqual([
      "Under normal operation, one node is the leader. Most nodes are followers. Followers remain passive.",
      "Key rules for a follower:",
      "- It never sends requests on its own.\n- It redirects clients to the leader.",
      "If a follower hears nothing, it becomes a candidate. It then asks the others for their votes.",
    ]);
  });
});
