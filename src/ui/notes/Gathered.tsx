/**
 * Every highlight of an idea, gathered under its note in the notes panel, wherever in the idea's
 * lessons it was made (an earlier lesson's included); removing one here takes it off the idea.
 */
import type { IdeaId, SpaceId } from "../../core";
import { HighlightList } from "../components/HighlightList";
import { useSpaceView } from "../app/useRead";
import { useWorkspace } from "../app/workspace";

export function Gathered({ space, idea }: { space: SpaceId; idea: IdeaId }) {
  const ws = useWorkspace();
  const view = useSpaceView(space);
  const found = view?.state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea);
  if (!found || found.highlights.length === 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Highlights</p>
      <HighlightList highlights={found.highlights} onRemove={(id) => void ws.removeHighlight(space, id)} />
    </div>
  );
}
