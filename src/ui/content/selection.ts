/**
 * The page's selection as words the tutor can be asked about: where it may be
 * asked about, and what text it is.
 *
 * Where: a selection is askable only if it begins and ends inside one element
 * marked `askable()` (a lesson card, the reading view, the opener there, the
 * feedback on an answered question, the idea's note). A part of the page that
 * must not be asked about (a question still being answered) is simply never
 * marked, so nothing has to remember to refuse it.
 *
 * What: the selected text, with each formula touched given as its TeX source
 * between dollars (what is drawn is glyphs a model reads badly, and the copy a
 * screen reader gets would say it twice) and code as its lines. How long it may
 * be and how it is tidied are the tutor's (`passageOf`), not this module's.
 */

const ASKABLE = "data-askable";

/** Spread on the element whose text may be asked about: `{...askable(answered)}`. */
export const askable = (on = true): Record<string, string> => (on ? { [ASKABLE]: "" } : {});

const HIGHLIGHT = "data-highlight";

/** Spread on each drawn piece of a highlight. The first is a button the keyboard reaches; `noted` says words are written beside it. */
export function highlightPiece(id: string, first: boolean, noted: boolean): Record<string, string | number | undefined> {
  if (!first) return { [HIGHLIGHT]: id };
  return { [HIGHLIGHT]: id, tabIndex: 0, role: "button", "aria-haspopup": "true", "aria-description": noted ? "Your highlight, with a note" : "Your highlight" };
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

/** The selection, if it may be asked about: its text and where it is drawn (for the floating action). */
export function askableSelection(): { text: string; rect: DOMRect } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const ends = textEnds(range);
  if (!ends) return null;
  const home = ends[0].parentElement?.closest(`[${ASKABLE}]`);
  if (!home || ends[1].parentElement?.closest(`[${ASKABLE}]`) !== home) return null;
  const text = textOfRange(range);
  if (text.trim() === "") return null;
  return { text, rect: range.getBoundingClientRect() };
}
