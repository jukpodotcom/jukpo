/**
 * The line under an added area or idea whose name the model tidied (spelling, capitals, spacing): "Saved as “…” ·
 * Keep “…”", with Keep putting the learner's own name back (`work.keepName`) and × putting the line away. Shown only
 * while the name is still the tidied one: renamed by any other way, the line has nothing left to say.
 */
import { cx } from "../../components/cx";
import { X } from "lucide-react";
import type { AreaId, IdeaId } from "../../../core";
import { Button } from "../../components/Button";
import { ADDING } from "../../app/words";
import { useWork, useWorkspace } from "../../app/workspace";

export function TidiedNote({ id, title, className }: { id: AreaId | IdeaId; title: string; className?: string }) {
  const ws = useWorkspace();
  const tidied = useWork((w) => w.tidied[id]);
  if (!tidied || tidied.saved !== title) return null;
  return (
    <div data-tidied={id} className={className}>
      <p data-testid="tidied-note" className="flex flex-wrap items-center gap-x-1.5 text-small text-soft">
        <span>{ADDING.tidied.saved(tidied.saved)}</span>
        <span aria-hidden="true" className="text-faint">
          ·
        </span>
        <button
          type="button"
          onClick={() => void ws.work.keepName(id)}
          className={cx(
            "rounded-chip text-sage-ink underline-offset-2 hover:underline",
            "focus-visible:outline-2 focus-visible:outline-focus",
          )}
        >
          {ADDING.tidied.keep(tidied.learner)}
        </button>
        <Button variant="quiet" icon aria-label={ADDING.tidied.dismiss} onClick={() => ws.work.dismissTidied(id)}>
          <X className="size-3" />
        </Button>
      </p>
      {tidied.problem && (
        <p role="alert" className="text-small text-danger">
          {tidied.problem}
        </p>
      )}
    </div>
  );
}
