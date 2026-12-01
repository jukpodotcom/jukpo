/**
 * Every highlight of an idea, gathered under its note in the notes panel, wherever in the idea's
 * lessons it was made (an earlier lesson's included); removing one here takes it off the idea.
 * It draws the highlights it is given (the panel has read the Space once for all it shows).
 */
import type { SpaceId } from "../../core";
import { HighlightList, type Marked } from "../components/HighlightList";
import { useWorkspace } from "../app/workspace";

export function Gathered({ space, highlights }: { space: SpaceId; highlights: readonly Marked[] }) {
  const ws = useWorkspace();
  if (highlights.length === 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Highlights</p>
      <HighlightList highlights={highlights} onRemove={(id) => void ws.notes.removeHighlight(space, id)} />
    </div>
  );
}
