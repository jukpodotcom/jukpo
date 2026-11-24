import { describe, expect, it } from "vitest";
import { ACTIVITIES, WHY_THIS } from "../../src/ui/app/words";

describe("every learning activity's header", () => {
  const all = Object.entries(ACTIVITIES);
  it("has a title and an explanation, none empty", () => {
    expect(all.length).toBeGreaterThanOrEqual(17);
    for (const [kind, a] of all) {
      expect(a.title.trim(), kind).not.toBe("");
      expect(a.why.trim(), kind).not.toBe("");
    }
  });
  it("explains in one to three sentences", () => {
    for (const [kind, a] of all) {
      const sentences = a.why.split(/(?<=[.!?])\s+/).filter(Boolean).length;
      expect(sentences, kind).toBeGreaterThanOrEqual(1);
      expect(sentences, kind).toBeLessThanOrEqual(3);
    }
  });
  it("gives each activity its own title and the button its name", () => {
    expect(new Set(all.map(([, a]) => a.title)).size).toBe(all.length);
    expect(WHY_THIS).toBe("Why this?");
  });
});
