import { describe, expect, it } from "vitest";
import { UNMATCHED, placeAt, placeQuotes } from "../../src/ui/content/prose/spans";

const q = (id: string, quote: string) => ({ id, quote });
/** Pieces as `[from, to, id]`, with `<` on a highlight's first piece and `>` on its last. */
const short = (pieces: { from: number; to: number; id: string; first: boolean; last: boolean }[][]) =>
  pieces.map((l) => l.map((p) => [p.from, p.to, `${p.first ? "<" : ""}${p.id}${p.last ? ">" : ""}`]));

describe("where highlights fall in a text's leaves", () => {
  const text = "A new node takes keys from its neighbour only.";
  it("finds each once, in its leaf, and says each highlight's first and last piece", () => {
    const { pieces, missing } = placeQuotes([text], [q("n", "neighbour"), q("a", "A new node")]);
    expect(short(pieces)).toEqual([
      [
        [0, 10, "<a>"],
        [31, 40, "<n>"],
      ],
    ]);
    expect(missing).toEqual([]);
  });
  it("gives an overlap to the shorter, so one inside another keeps its own part", () => {
    const { pieces, missing } = placeQuotes([text], [q("long", "node takes keys from its"), q("in", "keys")]);
    expect(short(pieces)).toEqual([
      [
        [6, 17, "<long"],
        [17, 21, "<in>"],
        [21, 30, "long>"],
      ],
    ]);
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
    expect(placeQuotes([text], [q("1", "absent"), q("2", ""), q("3", "new node"), q("4", "new node")]).missing).toEqual(
      ["1", "2", "4"],
    );
  });
});

describe("the same words in two places", () => {
  // "the network" twice: once in a bold run, once in a later paragraph.
  const leaves = ["\n", "Packets cross ", "the network", " in hops.", "\n", "Each hop, the network forwards them."];
  const second = { leaf: 5, offset: 10 };

  it("a selection says which appearance it is, with the text either side", () => {
    expect(placeAt(leaves, { leaf: 2, offset: 0 }, "the network")).toEqual({
      n: 0,
      before: "Packets cross ",
      after: " in hops. Each hop, the ",
    });
    expect(placeAt(leaves, second, "the network")).toEqual({
      n: 1,
      before: "ets cross the network in hops. Each hop, ".slice(-24),
      after: " forwards them.",
    });
    // Starting on the space before the words, or whitespace run differently, is the same place.
    expect(placeAt(leaves, { leaf: 5, offset: 9 }, " the\nnetwork ")?.n).toBe(1);
    expect(placeAt(leaves, second, "absent")).toBeNull();
  });

  it("the second is drawn at the second, and both are drawn when both are highlighted", () => {
    const at = placeAt(leaves, second, "the network")!;
    expect(short(placeQuotes(leaves, [{ id: "b", quote: "the network", place: at }]).pieces)).toEqual([
      [],
      [],
      [],
      [],
      [],
      [[10, 21, "<b>"]],
    ]);
    const both = placeQuotes(leaves, [
      { id: "a", quote: "the network", place: placeAt(leaves, { leaf: 2, offset: 0 }, "the network")! },
      { id: "b", quote: "the network", place: at },
    ]);
    expect(short(both.pieces)).toEqual([[], [], [[0, 11, "<a>"]], [], [], [[10, 21, "<b>"]]]);
    expect(both.missing).toEqual([]);
  });

  it(
    "one made before " +
      "places were kept " +
      "is at the first, as it always " +
      "was; the same words at its " +
      "place again are not drawn twice",
    () => {
      expect(short(placeQuotes(leaves, [q("old", "the network")]).pieces)[2]).toEqual([[0, 11, "<old>"]]);
      const first = placeAt(leaves, { leaf: 2, offset: 0 }, "the network")!;
      expect(
        placeQuotes(leaves, [q("old", "the network"), { id: "new", quote: "the network", place: first }]).missing,
      ).toEqual(["new"]);
    },
  );

  it(
    "the text either side finds " +
      "the place when the text " +
      "has changed a little; the " +
      "count settles what it cannot",
    () => {
      const at = placeAt(leaves, second, "the network")!;
      // A sentence with the words put in before both: the count is now wrong, the text around still right.
      const edited = [
        "Over the network.",
        "\n",
        "Packets cross the network in hops.",
        "\n",
        "Each hop, the network forwards them on.",
      ];
      const drawn = short(placeQuotes(edited, [{ id: "b", quote: "the network", place: at }]).pieces);
      expect(drawn).toEqual([[], [], [], [], [[10, 21, "<b>"]]]);
      // Nothing around fits any more: the appearance it was counted as.
      const plain = ["the network the network the network"];
      expect(
        short(
          placeQuotes(plain, [{ id: "b", quote: "the network", place: { n: 1, before: "zzz", after: "zzz" } }]).pieces,
        ),
      ).toEqual([[[12, 23, "<b>"]]]);
      // Fewer appearances than its count: the nearest there is.
      expect(
        short(placeQuotes(["only the network here"], [{ id: "b", quote: "the network", place: at }]).pieces),
      ).toEqual([[[5, 16, "<b>"]]]);
    },
  );
});
