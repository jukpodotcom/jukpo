import { describe, expect, it } from "vitest";
import { practiceNote } from "../../src/ui/idea/tag";

describe("the practice words", () => {
  it("a notes tag says how long ago and when it counts again", () => {
    expect(practiceNote({ counts: false, why: "notesOpen", again: null, minutes: 12, inMinutes: 18 }, false)).toBe("Not counted · you read this 12 minutes ago · counts again in 18 minutes");
    expect(practiceNote({ counts: false, why: "notesOpen", again: null, minutes: 0, inMinutes: 1 }, false)).toBe("Not counted · you read this just now · counts again in 1 minute");
    expect(practiceNote({ counts: true, why: null, again: null, minutes: null, inMinutes: null }, false)).toBeNull();
  });

  it("after the answer it says the idea's level did not change, with the same reason", () => {
    expect(practiceNote({ counts: false, why: "afterRefresher", again: null, minutes: null, inMinutes: null }, true)).toBe("Doesn't change the idea's level · you were just reminded of this");
    expect(practiceNote({ counts: false, why: null, again: null, minutes: null, inMinutes: null }, true)).toBe("Doesn't change the idea's level");
  });
});
