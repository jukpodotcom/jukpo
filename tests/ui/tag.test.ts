import { describe, expect, it } from "vitest";
import { practiceNote } from "../../src/ui/screens/idea/tag";

const NOW = new Date(2026, 10, 23, 15, 14).getTime();
const tag = (t: Partial<Parameters<typeof practiceNote>[0]>) => ({ counts: false, why: null, again: null, minutes: null, inMinutes: null, ...t });

describe("the practice words", () => {
  it("a recall has no note", () => {
    expect(practiceNote(tag({ counts: true }), null, NOW)).toBeNull();
  });

  it("after reading, it says when it is a recall again, as a time", () => {
    expect(practiceNote(tag({ why: "notesOpen", minutes: 0, inMinutes: 26 }), null, NOW)).toBe("You read this just now, so this is practice. From 15:40 it’s a recall again.");
    expect(practiceNote(tag({ why: "notesOpen", minutes: 12, inMinutes: 26 }), null, NOW)).toContain("You read this 12 minutes ago");
  });

  it("extra practice says it strengthens the idea and when the level moves", () => {
    expect(practiceNote(tag({ why: "notFirstToday", again: new Date(2026, 10, 24).getTime() }), null, NOW)).toBe("Extra practice — it strengthens the idea. Your level moves at your next recall, from 24 Nov.");
    expect(practiceNote(tag({ why: "reAsk" }), null, NOW)).toBe("Extra practice — it strengthens the idea. Your level moves at your next recall.");
  });

  it("after the answer: a warm word, never that it did not count", () => {
    expect(practiceNote(tag({ why: "notFirstToday", again: new Date(2026, 10, 24).getTime() }), true, NOW)).toBe("Nicely done. Your level moves at your next recall, from 24 Nov.");
    expect(practiceNote(tag({ why: "notFirstToday" }), false, NOW)).toBe("Good to catch this now — it’ll come back to you sooner.");
    for (const right of [true, false, null]) expect(practiceNote(tag({ why: "notesOpen", inMinutes: 3 }), right, NOW)).not.toMatch(/count/i);
  });
});
