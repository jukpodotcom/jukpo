import { describe, expect, it } from "vitest";
import { UNMATCHED, placeQuotes } from "../../src/ui/content/prose/spans";

const q = (id: string, quote: string) => ({ id, quote });
/** Pieces as `[from, to, id]`, with `<` on a highlight's first piece and `>` on its last. */
const short = (pieces: { from: number; to: number; id: string; first: boolean; last: boolean }[][]) => pieces.map((l) => l.map((p) => [p.from, p.to, `${p.first ? "<" : ""}${p.id}${p.last ? ">" : ""}`]));

describe("where highlights fall in a text's leaves", () => {
  const text = "A new node takes keys from its neighbour only.";
  it("finds each once, in its leaf, and says each highlight's first and last piece", () => {
    const { pieces, missing } = placeQuotes([text], [q("n", "neighbour"), q("a", "A new node")]);
    expect(short(pieces)).toEqual([[[0, 10, "<a>"], [31, 40, "<n>"]]]);
    expect(missing).toEqual([]);
  });
  it("gives an overlap to the shorter, so one inside another keeps its own part", () => {
    const { pieces, missing } = placeQuotes([text], [q("long", "node takes keys from its"), q("in", "keys")]);
    expect(short(pieces)).toEqual([[[6, 17, "<long"], [17, 21, "<in>"], [21, 30, "long>"]]]);
    expect(missing).toEqual([]);
  });
  it("crosses bold words and a line or block break, matching whitespace runs as one space", () => {
    // "On a **ring**, each\nkey" then a new paragraph "Every key".
    const leaves = ["On a ", "ring", ", each\nkey", " ", "Every key"];
    const { pieces } = placeQuotes(leaves, [q("x", "a ring, each key Every")]);
    expect(short(pieces)).toEqual([[[3, 5, "<x"]], [[0, 4, "x"]], [[0, 10, "x"]], [[0, 1, "x"]], [[0, 5, "x>"]]]);
  });
  it("does not match through a formula", () => {
    expect(placeQuotes(["a ", UNMATCHED, " b"], [q("x", "a b")]).missing).toEqual(["x"]);
  });
  it("says which are shown nowhere: not there, empty, or the same words as an older one", () => {
    expect(placeQuotes([text], [q("1", "absent"), q("2", ""), q("3", "new node"), q("4", "new node")]).missing).toEqual(["1", "2", "4"]);
  });
});
