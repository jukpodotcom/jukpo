import { afterEach, describe, expect, it, vi } from "vitest";
import { showQuoted } from "../../src/ui/content/selection";

/** A page whose <html> says `motion` (as App sets it) and whose one card records how it was scrolled. */
function page(motion: "reduced" | "full"): ScrollIntoViewOptions[] {
  const scrolls: ScrollIntoViewOptions[] = [];
  const card = { scrollIntoView: (o: ScrollIntoViewOptions) => void scrolls.push(o), contains: () => false };
  vi.stubGlobal("document", { documentElement: { dataset: { motion } }, querySelector: () => card });
  vi.stubGlobal("CSS", { escape: (s: string) => s, highlights: new Map() });
  return scrolls;
}

afterEach(() => vi.unstubAllGlobals());

describe("showing quoted words again", () => {
  it("scrolls their card smoothly, and at once when Reduce motion is on", () => {
    const words = { collapsed: true } as Range;
    const full = page("full");
    showQuoted({ card: "c", n: 1, words });
    expect(full).toEqual([{ block: "center", behavior: "smooth" }]);
    const reduced = page("reduced");
    showQuoted({ card: "c", n: 1, words });
    expect(reduced).toEqual([{ block: "center", behavior: "instant" }]);
  });
});
