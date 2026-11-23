import { describe, expect, it } from "vitest";
import { notesPracticeClose, practiceTag } from "../../src/ui/idea/tag";

describe("the practice words", () => {
  it("a notes tag says how long ago and when it counts again", () => {
    expect(practiceTag({ counts: false, why: "notesOpen", again: null, minutes: 12, inMinutes: 18 })).toBe("Practice · you read this 12 minutes ago · counts again in 18 minutes");
    expect(practiceTag({ counts: false, why: "notesOpen", again: null, minutes: 0, inMinutes: 1 })).toBe("Practice · you read this just now · counts again in 1 minute");
    expect(practiceTag({ counts: true, why: null, again: null, minutes: null, inMinutes: null })).toBeNull();
  });

  it("the close of a sitting says how many answers were practice because notes were open (for the sitting to show)", () => {
    expect(notesPracticeClose(4)).toBe("4 answers were practice because notes were open.");
    expect(notesPracticeClose(1)).toBe("1 answer was practice because notes were open.");
  });
});
