/**
 * The proposal, shown before the learner says yes: what would go where, the level
 * each new idea would show at once, and, for a merge, whether the idea it joins
 * would go down (said in plain words before "Yes"). A Space split asks whether
 * to put the new Spaces in a folder named for the old one. "Yes" writes; closing
 * the dialog or "Cancel" writes nothing, and while a yes is being written the
 * store refuses to close it (Escape included), so the result is always shown.
 */
import { useState } from "react";
import { Button } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { LEVEL_WORDS } from "../app/words";
import { ModelLink } from "../components/ModelLink";
import { useStore, useWorkspace } from "../app/workspace";
import type { SpaceId } from "../../core";

const TITLES = {
  splitIdea: "Split this idea?",
  mergeIdea: "Join this idea to its neighbour?",
  splitArea: "Split this area?",
  splitSpace: "Split this Space?",
} as const;

export function ProposalDialog({ space }: { space: SpaceId }) {
  const { splits } = useWorkspace();
  const { proposal } = useStore(splits);
  const [folder, setFolder] = useState(true);
  const here = proposal && proposal.space === space ? proposal : null;
  const kind = here?.offer.kind;
  const merge = here?.merge;
  const busy = here?.phase === "drafting" || here?.phase === "writing";
  return (
    <Dialog
      open={here !== null}
      onOpenChange={(open) => !open && splits.cancel()}
      title={kind ? TITLES[kind] : "Split"}
      subtitle={here?.subject}
      done={null}
      className="w-[560px] max-w-[calc(100vw-2rem)]"
    >
      {here && (
        <div data-testid="proposal" className="flex flex-col gap-3">
          {here.phase === "drafting" && (
            <p role="status" className="text-body text-soft">
              Working out how to divide it…
            </p>
          )}
          {here.phase === "failed" && here.error && (
            <p role="alert" data-testid="proposal-error" className="text-body text-soft">
              {here.error.message} <ModelLink error={here.error} />
            </p>
          )}
          {(here.phase === "ready" || here.phase === "writing") && (
            <>
              <p className="text-small text-faint">
                Nothing changes until you say yes. Everything you have answered stays with the key points it was about.
              </p>
              <ol className="flex flex-col gap-2">
                {here.parts.map((part, n) => (
                  <li
                    key={n}
                    data-testid="proposal-part"
                    className="rounded-row border border-line bg-recessed px-4 py-3 shadow-well"
                  >
                    <p className="flex items-baseline gap-2 text-body font-semibold">
                      <span className="min-w-0 flex-1 truncate">{part.title}</span>
                      {part.level && (
                        <span data-testid="proposal-level" className="shrink-0 text-tiny font-normal text-faint">
                          {LEVEL_WORDS[part.level]}
                        </span>
                      )}
                    </p>
                    <ul className="mt-1 list-disc pl-5 text-small text-soft">
                      {part.items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
              {merge?.lowers && (
                <p role="note" data-testid="proposal-lowers" className="text-body text-soft">
                  “{merge.into}” is {LEVEL_WORDS[merge.before]} now. With this key point joined it would show{" "}
                  {LEVEL_WORDS[merge.after]} until the key point has been asked alongside the others.
                </p>
              )}
              {here.offer.kind === "splitSpace" && (
                <label className="flex items-center gap-2 text-body text-soft">
                  <input type="checkbox" checked={folder} onChange={(e) => setFolder(e.target.checked)} />
                  Put the new Spaces in a folder named “{here.subject}”
                </label>
              )}
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={() => splits.cancel()} disabled={here.phase === "writing"}>
              {here.phase === "failed" ? "Close" : "Cancel"}
            </Button>
            {here.phase === "failed" && (
              <Button variant="primary" onClick={() => void splits.propose(here.space, here.offer)}>
                Try again
              </Button>
            )}
            {!busy && here.phase === "ready" && (
              <Button variant="primary" autoFocus onClick={() => void splits.accept({ folder })}>
                Yes, do it
              </Button>
            )}
            {here.phase === "writing" && (
              <Button variant="primary" disabled>
                Saving…
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
