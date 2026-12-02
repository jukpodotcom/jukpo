// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { HighlightPlace } from "../../../core";
import { Prose } from "./Prose";
import { highlightable, selectionNow } from "../selection";

// Drawings and colours stay pending: the page shows what it shows while they load.
vi.mock("./diagram", () => ({ drawDiagram: () => new Promise(() => {}) }));
vi.mock("./highlight", () => ({ highlight: () => new Promise(() => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  // jsdom lays nothing out; the toolbar's rect is not what is tested here.
  Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0 }) as DOMRect;
});

const mounted: { unmount(): void }[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

/** Draws `text` as a kept lesson card's text, with `marks` highlighted. */
function card(text: string, marks: { id: string; quote: string; place?: HighlightPlace }[] = []) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() =>
    root.render(
      createElement(
        "div",
        highlightable("c1", 1),
        createElement(Prose, { text, marks: marks.map((m) => ({ ...m, noted: false })) }),
      ),
    ),
  );
  return host;
}

/** Selects the `nth` appearance (from 0) of `words` inside one text node of `host`, and reads the selection. */
function select(host: Element, words: string, nth: number) {
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text;
    for (let k = t.data.indexOf(words); k >= 0; k = t.data.indexOf(words, k + 1)) {
      if (seen++ < nth) continue;
      const range = document.createRange();
      range.setStart(t, k);
      range.setEnd(t, k + words.length);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      return selectionNow();
    }
  }
  throw new Error(`no appearance ${nth} of ${words}`);
}

/** Every kind of block and inline Prose draws, with "the ring" five times through it. */
const TEXT = [
  "The ring is **the ring** here, with `the ring` and $x^2$ the ring.",
  "> **Key idea:** Hold the ring.",
  "- one\n- two, the ring",
  "| a | b |\n| --- | --- |\n| the ring | c |",
  "```mermaid\nflowchart LR\nA-->B\n```\n\n*Notice the ring.*",
  "```js\nthe ring\n```",
  "---",
  "Last, the ring.",
].join("\n\n");

/**
 * The places capture gave each appearance before Prose gave selection its leaves (read from the DOM then): highlights
 * kept since carry them, so each must still be drawn at the appearance it was made on. The seventh is in a code block,
 * which may not be highlighted.
 */
const KEPT: readonly { nth: number; place: HighlightPlace }[] = [
  { nth: 0, place: { n: 0, before: "The ring is ", after: " here, with the ring and" } },
  { nth: 1, place: { n: 1, before: " is the ring here, with ", after: " and \ufffc the ring. Hold th" } },
  { nth: 2, place: { n: 2, before: "re, with the ring and \ufffc ", after: ". Hold the ring. one two" } },
  { nth: 3, place: { n: 3, before: "ng and \ufffc the ring. Hold ", after: ". one two, the ring a b " } },
  { nth: 4, place: { n: 4, before: "Hold the ring. one two, ", after: " a b the ring c \ufffcNotice " } },
  { nth: 5, place: { n: 5, before: ". one two, the ring a b ", after: " c \ufffcNotice the ring.\ufffc\ufffc L" } },
  { nth: 6, place: { n: 6, before: " a b the ring c \ufffcNotice ", after: ".\ufffc\ufffc Last, the ring." } },
  { nth: 8, place: { n: 7, before: "otice the ring.\ufffc\ufffc Last, ", after: "." } },
];

/** Which appearance of "the ring" (counted as `select` counts them) the one highlight drawn in `host` is. */
function drawnAt(host: Element): number {
  const marks = host.querySelectorAll("mark");
  expect(marks.length).toBeGreaterThan(0);
  const before = document.createRange();
  before.setStart(host, 0);
  before.setEndBefore(marks[0]!);
  return before.toString().split("the ring").length - 1;
}

describe("a highlight's place", () => {
  it("a kept one is drawn at the appearance it was made on", () => {
    for (const { nth, place } of KEPT)
      expect(drawnAt(card(TEXT, [{ id: "h", quote: "the ring", place }])), `appearance ${nth}`).toBe(nth);
  });

  it(
    "is taken from the leaves Prose draws in: each appearance selected is the one drawn, and counted as " + "before",
    () => {
      const host = card(TEXT);
      for (const { nth, place: kept } of KEPT) {
        const place = select(host, "the ring", nth)!.highlight!.place!;
        expect(place.n, `appearance ${nth}`).toBe(kept.n);
        expect(drawnAt(card(TEXT, [{ id: "h", quote: "the ring", place }])), `appearance ${nth}`).toBe(nth);
      }
    },
  );

  it("is not offered for words in something drawn (a code block), nor across something drawn (a rule)", () => {
    expect(select(card(TEXT), "the ring", 7)?.highlight ?? null).toBeNull();
    const host = card("One.\n\n---\n\nTwo.");
    const [one, two] = [...host.querySelectorAll("p")].map((p) => p.firstChild!.firstChild as Text);
    const range = document.createRange();
    range.setStart(one!, 0);
    range.setEnd(two!, 3);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(selectionNow()?.highlight ?? null).toBeNull();
  });
});
