/**
 * The page's selection and the learner's highlights, as the one toolbar by the selection needs them: where words may
 * be asked about or highlighted, what text they are, and which highlight a drawn mark is.
 *
 * Where: a selection is askable only if it begins and ends inside one element marked `askable()` (a lesson card, the
 * reading view, the opener there, the feedback on an answered question, the idea's note). A part of the page that
 * must not be asked about (a question still being answered) is simply never marked, so nothing has to remember to
 * refuse it. It may be highlighted only if it begins and ends inside one element marked `highlightable(card)` (a kept
 * lesson's card) and touches nothing drawn (a formula, a code block, a diagram), so every highlight made can be drawn
 * where it was made.
 *
 * What: to ask, the selected text, with each formula touched given as its TeX source between dollars (what is drawn
 * is glyphs a model reads badly, and the copy a screen reader gets would say it twice) and code as its lines. How long
 * it may be and how it is tidied are the tutor's (`passageOf`), not this module's. To highlight, the words as seen,
 * their whitespace run together (what `content/prose/spans.ts` finds again), and which appearance of them in the card
 * they are: the card's text is read from the page as Prose gives it to `spans.ts` (a break at each block, each drawn
 * thing as one character nothing matches through, words marked `notText()` left out), so the place found here is the
 * place drawn there.
 *
 * Which: each drawn piece of a highlight carries its id (`highlightPiece`); its first piece is the one the keyboard
 * reaches, as a button.
 *
 * From where: words asked about inside a card (`highlightable(card, n)`, which also says the card's place in its
 * lesson) keep that card, its place and the words' range (`Quoted`), so they can be shown again (`showQuoted`):
 * the card scrolled into view and the words painted in the selection colour for a moment, as a named CSS highlight
 * (`::highlight(quoted)` in the theme), never as a real selection, which would bring the toolbar back. Words since
 * drawn differently (the range collapsed or gone from the card) are not painted; the card is still scrolled to.
 */

import type { HighlightPlace } from "../../core";
import { UNMATCHED, placeAt } from "./prose/spans";

const ASKABLE = "data-askable";

/** Spread on the element whose text may be asked about: `{...askable(answered)}`. */
export const askable = (on = true): Record<string, string> => (on ? { [ASKABLE]: "" } : {});

const CARD = "data-highlight-card";
const CARD_N = "data-card-n";
const NOT_TEXT = "data-not-text";

/** Spread on words a card shows that are not its text (a label): they are not where a highlight is. */
export const notText = (): Record<string, string> => ({ [NOT_TEXT]: "" });
const HIGHLIGHT = "data-highlight";

/** Spread on a kept lesson card's text: words selected in it may be highlighted, as that card's; `n` is its place in the lesson, from 1. */
export const highlightable = (card: string, n: number): Record<string, string> => ({ [CARD]: card, [CARD_N]: String(n) });

/** Words asked about in a card: which card, its place in the lesson (from 1), and where the words are on the page. */
export interface Quoted {
  readonly card: string;
  readonly n: number;
  readonly words: Range;
}

/** The card's text on the page, if it is drawn now. */
export const cardOnPage = (card: string): HTMLElement | null => document.querySelector<HTMLElement>(`[${CARD}="${CSS.escape(card)}"]`);

/** Calls `change` whenever the page's elements change, so a caller can ask again whether a card is drawn; returns the stop. */
export function watchPage(change: () => void): () => void {
  const watch = new MutationObserver(change);
  watch.observe(document.body, { childList: true, subtree: true });
  return () => watch.disconnect();
}

/** The name the painted words go by: `::highlight(quoted)` gives them the selection's colour. */
const QUOTED = "quoted";
/** How long words shown again stay painted, in ms. */
const SHOWN_MS = 2000;
let unpaint: ReturnType<typeof setTimeout> | undefined;

/** Brings quoted words back into view: their card scrolled to the middle (smoothly, unless Reduce motion), the words painted for a moment. */
export function showQuoted(quoted: Quoted): void {
  const home = cardOnPage(quoted.card);
  if (!home) return;
  home.scrollIntoView({ block: "center", behavior: "smooth" });
  if (quoted.words.collapsed || !home.contains(quoted.words.commonAncestorContainer)) return;
  CSS.highlights.set(QUOTED, new Highlight(quoted.words));
  clearTimeout(unpaint);
  unpaint = setTimeout(() => CSS.highlights.delete(QUOTED), SHOWN_MS);
}

/** Spread on each drawn piece of a highlight. The first is a button the keyboard reaches; `noted` says words are written beside it. */
export function highlightPiece(id: string, first: boolean, noted: boolean): Record<string, string | number | undefined> {
  if (!first) return { [HIGHLIGHT]: id };
  return { [HIGHLIGHT]: id, tabIndex: 0, role: "button", "aria-haspopup": "true", "aria-description": noted ? "Your highlight, with a note" : "Your highlight" };
}

/** The highlight a drawn piece (or anything inside one) belongs to. */
export const highlightOf = (target: EventTarget | null): string | null => (target instanceof Element ? (target.closest(`[${HIGHLIGHT}]`)?.getAttribute(HIGHLIGHT) ?? null) : null);

/** Shows a highlight as the one being acted on (its toolbar or note open); the returned function stops. */
export function activate(id: string): () => void {
  const pieces = [...document.querySelectorAll<HTMLElement>(`mark[${HIGHLIGHT}="${CSS.escape(id)}"]`)];
  for (const p of pieces) p.setAttribute("data-active", "");
  return () => pieces.forEach((p) => p.removeAttribute("data-active"));
}

/** Where a highlight is drawn on the page now: its pieces' bounds, its first piece (to give the focus back to), or null if it is not drawn. */
export function highlightOnPage(id: string): { rect: DOMRect; first: HTMLElement } | null {
  const pieces = [...document.querySelectorAll<HTMLElement>(`mark[${HIGHLIGHT}="${CSS.escape(id)}"]`)];
  if (pieces.length === 0) return null;
  const rects = pieces.flatMap((p) => [...p.getClientRects()]);
  const top = Math.min(...rects.map((r) => r.top));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  return { rect: new DOMRect(left, top, right - left, bottom - top), first: pieces.find((p) => p.tabIndex === 0) ?? pieces[0]! };
}

const elementOf = (node: Node | null): Element | null => (node === null ? null : node instanceof Element ? node : node.parentElement);

/** A drawn formula's TeX: Prose marks its own, and KaTeX keeps it in its MathML for the notes editor's. */
function texOf(el: Element): string | null {
  const own = el.getAttribute("data-tex");
  if (own !== null) return own;
  return el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? null;
}

/** The text of a range, each formula in it as `$TeX$`. */
export function textOfRange(range: Range): string {
  // Inside one formula: the whole of it.
  const inside = elementOf(range.commonAncestorContainer)?.closest("[data-tex], .katex");
  if (inside) {
    const tex = texOf(inside);
    if (tex !== null) return `$${tex}$`;
  }
  const copy = range.cloneContents();
  // Prose's own formulas first (a cut-off one keeps its wrapper and so its TeX), then any other KaTeX.
  for (const el of [...copy.querySelectorAll("[data-tex]"), ...copy.querySelectorAll(".katex")]) {
    if (!copy.contains(el)) continue; // inside a formula already replaced
    const tex = texOf(el);
    if (tex !== null) el.replaceWith(`$${tex}$`);
    else el.querySelectorAll(".katex-mathml").forEach((m) => m.remove());
  }
  // A block's end is a line's end, so lists, paragraphs and code keep their lines.
  for (const el of copy.querySelectorAll("p, li, pre, h1, h2, h3, h4, blockquote, tr, .cm-line")) el.append("\n");
  return copy.textContent ?? "";
}

/**
 * The first and last text the range really selects. A range's own ends can lie outside it: a triple click ends at
 * the start of the next block, which may be outside the askable element the words are in.
 */
function textEnds(range: Range): [Text, Text] | null {
  const root = range.commonAncestorContainer;
  if (root instanceof Text) return [root, root];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let first: Text | null = null;
  let last: Text | null = null;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text;
    if (!range.intersectsNode(t) || t.data.trim() === "") continue;
    if (t === range.startContainer && range.startOffset >= t.length) continue;
    if (t === range.endContainer && range.endOffset === 0) continue;
    first ??= t;
    last = t;
  }
  return first && last ? [first, last] : null;
}

/** What is drawn rather than written: a highlight may not touch it. */
const DRAWN = "pre, [data-tex], .katex, [data-testid='diagram'], [data-testid='diagram-loading'], [data-testid='diagram-failed']";

/** Where a break between blocks falls, as Prose's text gives them to `spans.ts`. A diagram's caption follows it with none. */
const BLOCK = new Set(["P", "LI", "UL", "OL", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "ASIDE", "TABLE", "TR", "TH", "TD", "FIGURE", "BR"]);

/** A card's text in the leaves `spans.ts` reads, and which leaf and offset `start` (a text in it, and an offset there) is. */
function leavesOf(home: Element, start: Text, offset: number): { leaves: string[]; start: { leaf: number; offset: number } } {
  const leaves: string[] = [];
  let at = { leaf: 0, offset: 0 };
  const walk = (node: Node) => {
    if (node instanceof Text) {
      if (node === start) at = { leaf: leaves.length, offset };
      leaves.push(node.data);
      return;
    }
    if (!(node instanceof Element) || node.hasAttribute(NOT_TEXT)) return;
    if (node.matches(`${DRAWN}, hr`)) {
      leaves.push(UNMATCHED);
      return;
    }
    if (BLOCK.has(node.tagName)) leaves.push("\n");
    node.childNodes.forEach(walk);
  };
  home.childNodes.forEach(walk);
  return { leaves, start: at };
}

/** The selected words as a highlight keeps them, if they may be highlighted, with the card they are in and where in it they are. */
function toHighlight(sel: Selection, range: Range, ends: [Text, Text]): { card: string; quote: string; place: HighlightPlace | null } | null {
  const home = ends[0].parentElement?.closest(`[${CARD}]`);
  if (!home || ends[1].parentElement?.closest(`[${CARD}]`) !== home) return null;
  if (ends.some((t) => t.parentElement?.closest(DRAWN)) || range.cloneContents().querySelector(DRAWN)) return null;
  // The selection's own text, not the range's: it puts a break between blocks, so two paragraphs' words do not run together.
  const quote = sel.toString().replace(/\s+/g, " ").trim();
  if (quote === "") return null;
  const { leaves, start } = leavesOf(home, ends[0], range.startContainer === ends[0] ? range.startOffset : 0);
  return { card: home.getAttribute(CARD)!, quote, place: placeAt(leaves, start, quote) };
}

/**
 * The selection, if anything may be done with it: where it is drawn (for the toolbar), its text if it may be asked
 * about (and, if that is in a card, where: `from`), and its card and words if it may be highlighted.
 */
export function selectionNow(): { rect: DOMRect; ask: string | null; from: Quoted | null; highlight: { card: string; quote: string; place: HighlightPlace | null } | null } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const ends = textEnds(range);
  if (!ends) return null;
  const home = ends[0].parentElement?.closest(`[${ASKABLE}]`);
  const text = home && ends[1].parentElement?.closest(`[${ASKABLE}]`) === home ? textOfRange(range) : "";
  const ask = text.trim() === "" ? null : text;
  const card = ask !== null ? home?.getAttribute(CARD) : null;
  const from = card ? { card, n: Number(home!.getAttribute(CARD_N)), words: range.cloneRange() } : null;
  const highlight = toHighlight(sel, range, ends);
  if (ask === null && highlight === null) return null;
  return { rect: range.getBoundingClientRect(), ask, from, highlight };
}
