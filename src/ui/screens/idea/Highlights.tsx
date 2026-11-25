/**
 * Highlights and margin notes on a lesson's cards: select words in a card, then
 * highlight them or write beside them. A card shows its highlights in place and
 * lists them under it with their margin notes (`HighlightList`, which the notes
 * panel also shows under each idea's note).
 *
 * The selection is the browser's; what is kept is its text (`study.highlight`
 * decides the rest). The buttons keep the selection when they are pressed. The
 * bar stays until it is used, Escape is pressed, the learner presses elsewhere or
 * Tabs out of it. (Chromium selects text from the keyboard only in caret-browsing
 * mode, F7, so a keyboard-only learner can highlight there and nowhere else; the
 * lesson's own text stays readable by keyboard either way.)
 */
import { Highlighter, StickyNote } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CardId, Study } from "../../../core";
import { Button } from "../../components/Button";
import { HighlightList, type Marked } from "../../components/HighlightList";
import { Prose } from "../../content/prose/Prose";
import { askable } from "../../content/selection";

/** The text of the selection if it lies inside `root`, else null. */
function selectedIn(root: HTMLElement | null): string | null {
  const sel = window.getSelection();
  if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  // A formula is drawn twice (for the eye, and as MathML for a screen reader): only what is seen is quoted.
  let raw = sel.toString();
  const copy = range.cloneContents();
  if (copy.querySelector(".katex-mathml")) {
    copy.querySelectorAll(".katex-mathml").forEach((el) => el.remove());
    raw = copy.textContent ?? "";
  }
  const text = raw.replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

/** A card's text with its highlights: select to highlight, or to write beside it; what was kept is listed below and can be taken off. */
export function Highlightable({ study, card, text, highlights }: { study: Study; card: CardId; text: string; highlights: readonly Marked[] }) {
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [margin, setMargin] = useState("");

  // The quote is kept from the moment it is selected until it is used, cancelled, or the learner presses elsewhere: another widget on the page (the note's editor) may take the browser's selection, and the bar must not vanish under the pointer.
  useEffect(() => {
    const look = () => {
      const now = selectedIn(root.current);
      if (now !== null) setSelected(now);
    };
    const elsewhere = (e: MouseEvent) => {
      if (!(e.target instanceof Node) || !bar.current?.contains(e.target)) setSelected(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setSelected(null);
      setWriting(false);
      setMargin("");
    };
    document.addEventListener("selectionchange", look);
    document.addEventListener("mousedown", elsewhere);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("selectionchange", look);
      document.removeEventListener("mousedown", elsewhere);
    };
  }, []);

  const done = () => {
    setSelected(null);
    setWriting(false);
    setMargin("");
    window.getSelection()?.removeAllRanges();
  };
  const keep = (note?: string) => {
    if (selected !== null) void study.highlight(card, selected, note);
    done();
  };

  return (
    <div className="flex flex-col gap-2">
      {/* Running text keeps a reading measure; diagrams, tables and code may use the card's width. */}
      <div ref={root} data-testid="card-text" {...askable()} className="[&_blockquote]:max-w-[68ch] [&_h3]:max-w-[68ch] [&_li]:max-w-[68ch] [&_p]:max-w-[68ch]"><Prose text={text} marks={highlights.map((h) => ({ id: h.id, quote: h.quote, noted: h.note !== null }))} /></div>
      {selected !== null && (
        <div ref={bar} role="toolbar" aria-label="Highlight" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSelected(null); }} data-testid="highlight-bar" className="flex flex-wrap items-center gap-2 rounded-row border border-line bg-recessed p-2">
          <span className="max-w-[28ch] truncate text-small text-faint">“{selected}”</span>
          {!writing && (
            <>
              <Button onMouseDown={(e) => e.preventDefault()} onClick={() => keep()}><Highlighter className="size-3.5" aria-hidden /> Highlight</Button>
              <Button onMouseDown={(e) => e.preventDefault()} onClick={() => setWriting(true)}><StickyNote className="size-3.5" aria-hidden /> Write beside it</Button>
            </>
          )}
          {writing && (
            <>
              <textarea aria-label="Beside it" autoFocus rows={2} value={margin} onChange={(e) => setMargin(e.target.value)} className="min-w-[16rem] flex-1 rounded-control border border-line bg-card p-2 text-body" />
              <Button variant="primary" onClick={() => keep(margin)}>Keep</Button>
              <Button variant="quiet" onClick={done}>Cancel</Button>
            </>
          )}
        </div>
      )}
      {highlights.length > 0 && <HighlightList highlights={highlights} onRemove={(id) => void study.unhighlight(id)} />}
    </div>
  );
}
