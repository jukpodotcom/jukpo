import { describe, expect, it } from "vitest";
import { coverOf, dueCover } from "./notes-cover";
import type { SittingState } from "../study/sittings";
import type { Ask, IdeaSession, Step as StudyStep } from "../study/session";

const ask = (id: string, stage: Ask["stage"] = "asking") => ({ question: { id }, stage }) as unknown as Ask;
const session = (step: unknown) => ({ step }) as unknown as IdeaSession;
const sitting = (kind: string) => ({ step: { kind } }) as unknown as SittingState;
const steps: Record<string, StudyStep> = {
  head: { kind: "head" },
  writing: { kind: "writing", waiting: { for: "opener" }, read: [] },
  card: { kind: "card", ask: ask("t1") } as unknown as StudyStep,
  reading: { kind: "reading" } as unknown as StudyStep,
  offer: { kind: "offer", missed: null, next: null },
};

describe("which steps cover the notes", () => {
  it("covers a practice question, Explain it and the questions of I already know this", () => {
    expect(coverOf("idea", session({ kind: "practice", ask: ask("q1") }), null)).toBe("practice:q1");
    expect(coverOf("idea", session({ kind: "explain", ask: ask("q2") }), null)).toBe("explain:q2");
    expect(
      coverOf("idea", session({ kind: "know", index: 1, of: 3, ask: ask("q3"), result: null, missed: null }), null),
    ).toBe("know1:q3");
  });

  it("gives each question its own key, so showing the notes holds for that question only", () => {
    const a = coverOf("idea", session({ kind: "practice", ask: ask("q1") }), null);
    const b = coverOf("idea", session({ kind: "practice", ask: ask("q2") }), null);
    expect(a).not.toBe(b);
  });

  it("covers a question still being fetched, so the notes are never on screen as it arrives", () => {
    expect(coverOf("idea", session({ kind: "practice", ask: null }), null)).toBe("practice");
    expect(
      coverOf("idea", session({ kind: "know", index: 0, of: 3, ask: null, result: null, missed: null }), null),
    ).toBe("know0");
  });

  it("does not cover an answered question, or a finished run", () => {
    expect(coverOf("idea", session({ kind: "practice", ask: ask("q1", "answered") }), null)).toBeNull();
    expect(
      coverOf("idea", session({ kind: "know", index: 2, of: 3, ask: null, result: "passed", missed: null }), null),
    ).toBeNull();
  });

  it("does not cover the head, lesson cards (a card's tap included), reading, or the stop", () => {
    for (const step of Object.values(steps)) expect(coverOf("idea", session(step), null)).toBeNull();
  });

  it("covers a sitting's question and re-ask, from the first moment", () => {
    expect(coverOf("sitting", null, sitting("question"))).toBe("sitting");
    expect(coverOf("sitting", session({ kind: "practice", ask: ask("q9") }), sitting("reask"))).toBe("practice:q9");
  });

  it("covers an Explain it inside a sitting's lesson, but not its cards, nor any other sitting step", () => {
    expect(coverOf("sitting", session({ kind: "explain", ask: ask("q2") }), sitting("lesson"))).toBe("explain:q2");
    expect(coverOf("sitting", session(steps.card), sitting("lesson"))).toBeNull();
    // A left-over question of the idea session is not the sitting's.
    for (const kind of ["planning", "overview", "reteach", "everything", "close"])
      expect(coverOf("sitting", session({ kind: "practice", ask: ask("q1") }), sitting(kind))).toBeNull();
  });

  it("covers nothing on the Space page or any other page, whatever the session was left at", () => {
    const left = session({ kind: "practice", ask: ask("q1") });
    expect(coverOf("space", left, null)).toBeNull();
    expect(coverOf("other", left, null)).toBeNull();
  });
});

describe("a note covered because its recall is due", () => {
  it("covers an idea's note while a key point is ready and it has not been read lately", () => {
    expect(dueCover({ kind: "idea", ready: true }, false)).toBe(true);
  });
  it(
    "uncovers it once read (an answer is practice already), and never covers a note with nothing due, " +
      "the notebook or a removed idea's",
    () => {
      expect(dueCover({ kind: "idea", ready: true }, true)).toBe(false);
      expect(dueCover({ kind: "idea", ready: false }, false)).toBe(false);
      expect(dueCover({ kind: "space", ready: true }, false)).toBe(false);
      expect(dueCover({ kind: "removed", ready: true }, false)).toBe(false);
    },
  );
});
