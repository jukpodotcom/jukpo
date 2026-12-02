/**
 * A list of highlights with their margin notes, each with a way to take it off: drawn under a
 * lesson's card (the idea page) and under an idea's note (the notes panel).
 *
 * Hides only how a highlight is drawn; what removing one does is the caller's (`onRemove`; none
 * draws no button).
 */
import { X } from "lucide-react";
import type { EventId } from "../../core";
import { Button } from "./Button";

/** A highlight as it is drawn: the words kept and what was written beside them. */
export interface Marked {
  readonly id: EventId;
  readonly quote: string;
  readonly note: string | null;
}

export function HighlightList({
  highlights,
  onRemove,
}: {
  highlights: readonly Marked[];
  onRemove?: (id: EventId) => void;
}) {
  return (
    <ul aria-label="Your highlights" data-testid="highlights" className="flex flex-col gap-1.5">
      {highlights.map((h) => (
        <li key={h.id} className="flex items-start gap-2 border-l-2 border-amber pl-2.5 text-small">
          <span className="min-w-0 flex-1">
            <span className="text-ink">{h.quote}</span>
            {h.note && (
              <span data-testid="margin-note" className="mt-0.5 block text-soft">
                {h.note}
              </span>
            )}
          </span>
          {onRemove && (
            <Button icon variant="quiet" aria-label={`Remove highlight: ${h.quote}`} onClick={() => onRemove(h.id)}>
              <X className="size-3" aria-hidden />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
