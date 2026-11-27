/**
 * A kept lesson card's text with the learner's highlights drawn in it. Words selected in it may be highlighted, noted
 * or asked about, and a highlight pressed offers its note and Remove: all from the one toolbar by the words
 * (`SelectionToolbar`); this only marks the text as the card's and draws what is kept.
 *
 * A highlight the text cannot show (one made on words since drawn differently, or the same words as another) is
 * listed under the card, so nothing kept is ever out of sight or out of reach.
 */
import { useMemo } from "react";
import type { CardId, HighlightPlace, Study } from "../../../core";
import { HighlightList, type Marked } from "../../components/HighlightList";
import { Prose, missingMarks } from "../../content/prose/Prose";
import { askable, highlightable } from "../../content/selection";

export function Highlightable({ study, card, text, highlights }: { study: Study; card: CardId; text: string; highlights: readonly (Marked & { readonly place?: HighlightPlace })[] }) {
  const marks = useMemo(() => highlights.map((h) => ({ id: h.id, quote: h.quote, ...(h.place ? { place: h.place } : {}), noted: h.note !== null })), [highlights]);
  const missing = useMemo(() => new Set(missingMarks(text, marks)), [text, marks]);
  const unshown = highlights.filter((h) => missing.has(h.id));
  return (
    <div className="flex flex-col gap-2">
      {/* Running text keeps a reading measure; diagrams, tables and code may use the card's width. */}
      <div data-testid="card-text" {...askable()} {...highlightable(card)} className="[&_blockquote]:max-w-[68ch] [&_h3]:max-w-[68ch] [&_li]:max-w-[68ch] [&_p]:max-w-[68ch]"><Prose text={text} marks={marks} /></div>
      {unshown.length > 0 && <HighlightList highlights={unshown} onRemove={(id) => void study.unhighlight(id)} />}
    </div>
  );
}
