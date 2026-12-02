import { describe, expect, it } from "vitest";
import type { Chosen, IdeaId } from "../../src/core";
import { startOffer } from "../../src/ui/screens/sitting/startOffer";

const idea = (continued: boolean) => ({ idea: "i1" as IdeaId, title: "Complement lookup with a hash map", continued });
const offer = (c: Partial<Pick<Chosen, "learn" | "review" | "practice" | "both">>) =>
  startOffer({ learn: null, review: false, practice: false, both: false, ...c });
const labels = (o: ReturnType<typeof startOffer>) => [o.primary.label, ...o.others.map((x) => x.label)];

describe("what Start says and offers, for every combination of what the core offers (Chosen)", () => {
  it(
    "a new lesson and " +
      "review: both, " +
      "in the order `begin` runs " +
      "it (review first, then the " +
      "lesson), with each part alone",
    () => {
      const o = offer({ learn: idea(false), review: true, both: true });
      expect(o.eyebrow).toBe("Up next");
      expect(o.sentence).toBe("Review what’s ready, then learn Complement lookup with a hash map.");
      expect(o.primary).toEqual({ intent: "both", label: "Start" });
      expect(o.others).toEqual([
        { intent: "learn", label: "Only the lesson" },
        { intent: "review", label: "Only review" },
      ]);
    },
  );

  it("a half-read lesson and review picks up where it was left", () => {
    const o = offer({ learn: idea(true), review: true, both: true });
    expect(o.eyebrow).toBe("Pick up where you left off");
    expect(o.sentence).toBe("Review what’s ready, then continue Complement lookup with a hash map.");
    expect(o.primary.intent).toBe("both");
    expect(o.others.map((x) => x.intent)).toEqual(["learn", "review"]);
  });

  it("a lesson and nothing ready: the lesson alone, and no part to pick", () => {
    expect(labels(offer({ learn: idea(false), both: true }))).toEqual(["Learn"]);
    const o = offer({ learn: idea(true), both: true });
    expect(o.sentence).toBe("Continue Complement lookup with a hash map.");
    expect(labels(o)).toEqual(["Continue"]);
    expect(o.eyebrow).toBe("Pick up where you left off");
  });

  it(
    "a lesson and begun ideas to " +
      "practice but nothing ready: " +
      "practice is a quiet way " +
      "in, not part of the primary",
    () => {
      const o = offer({ learn: idea(false), practice: true, both: true });
      expect(o.sentence).toBe("Learn Complement lookup with a hash map.");
      expect(o.primary).toEqual({ intent: "learn", label: "Learn" });
      expect(o.others).toEqual([{ intent: "practice", label: "Practice instead" }]);
    },
  );

  it("review alone", () => {
    const o = offer({ review: true, both: true });
    expect(o.eyebrow).toBe("Up next");
    expect(o.sentence).toBe("Review what’s ready.");
    expect(o.primary).toEqual({ intent: "review", label: "Review" });
    expect(o.others).toEqual([]);
  });

  it("practice alone, when nothing is ready and there is no lesson", () => {
    const o = offer({ practice: true });
    expect(o.sentence).toBe("Practice what you’ve begun.");
    expect(o.primary).toEqual({ intent: "practice", label: "Practice" });
    expect(o.others).toEqual([]);
  });

  it(
    "never says what " +
      "it will not do: " +
      "only the full offer mentions " +
      "both parts, and practice " +
      "only when it is the primary",
    () => {
      for (const learn of [null, idea(false), idea(true)]) {
        for (const review of [false, true]) {
          for (const practice of [false, true]) {
            const both = learn !== null || review;
            if (!both && !practice) continue; // Chosen is null then: nothing is shown.
            if (practice && review) continue; // practice is only offered when nothing is ready.
            const o = offer({ learn, review, practice, both });
            expect(o.sentence.includes("review") || o.sentence.includes("Review")).toBe(review);
            expect(o.sentence.includes("ractice")).toBe(!both);
            expect(o.sentence.includes("Complement")).toBe(learn !== null);
            expect(o.others.map((x) => x.intent)).not.toContain(o.primary.intent);
          }
        }
      }
    },
  );
});
