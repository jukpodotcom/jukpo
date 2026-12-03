import { describe, expect, it } from "vitest";
import { practiceNote } from "../../src/ui/study/practice/tag";

const NOW = new Date(2026, 10, 23, 15, 14).getTime();
const tag = (t: Partial<Parameters<typeof practiceNote>[0]>) => ({
  counts: false,
  why: null,
  again: null,
  minutes: null,
  inMinutes: null,
  ...t,
});

describe("the practice words", () => {
  it("a recall has no note", () => {
    expect(practiceNote(tag({ counts: true }), null, NOW)).toBeNull();
  });

  it("after reading, it says when it is a recall again, as a time", () => {
    expect(practiceNote(tag({ why: "notesOpen", minutes: 0, inMinutes: 26 }), null, NOW)).toBe(
      "You read this just now, so this is practice. From 15:40 it’s a recall again.",
    );
    expect(practiceNote(tag({ why: "notesOpen", minutes: 12, inMinutes: 26 }), null, NOW)).toContain(
      "You read this 12 minutes ago",
    );
  });

  it("practice says it strengthens the idea, and when an answer here is a recall again", () => {
    expect(practiceNote(tag({ why: "notFirstToday", again: new Date(2026, 10, 24).getTime() }), null, NOW)).toBe(
      "This is practice — it strengthens the idea. From 24 Nov an answer here is a recall again.",
    );
    expect(practiceNote(tag({ why: "reAsk" }), null, NOW)).toBe("This is practice — it strengthens the idea.");
  });

  it("a recall after the lesson is extra practice; an old answer made after a reminder still says so", () => {
    expect(practiceNote(tag({ why: "inLesson" }), null, NOW)).toBe("This is practice — it strengthens the idea.");
    expect(practiceNote(tag({ why: "afterRefresher" }), null, NOW)).toBe(
      "You were just reminded of this, so this is practice — it strengthens the idea.",
    );
  });

  it("after the answer: a warm word, never that it did not count", () => {
    expect(practiceNote(tag({ why: "notFirstToday", again: new Date(2026, 10, 24).getTime() }), true, NOW)).toBe(
      "Nicely done. From 24 Nov an answer here is a recall again.",
    );
    expect(practiceNote(tag({ why: "reAsk" }), true, NOW)).toBe("Nicely done — it strengthens the idea.");
    expect(practiceNote(tag({ why: "notFirstToday" }), false, NOW)).toBe(
      "Good to catch this now — it’ll come back to you sooner.",
    );
    for (const why of ["notesOpen", "notFirstToday", "seenRecently", "guessing", "reAsk", "inLesson"] as const)
      for (const right of [true, false, null])
        expect(practiceNote(tag({ why, inMinutes: 3 }), right, NOW) ?? "").not.toMatch(/count|not due|due yet/i);
  });
});
