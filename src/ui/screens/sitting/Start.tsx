/**
 * Start: three ways into a visit, with no counts. "Learn next" (or "Continue")
 * names the lesson it gives and is there only when there is one; "Review" only
 * when something is ready, and "Practice" in its place when nothing is but a
 * begun idea has questions (so there is always a way to practice more); "Both"
 * is the default when it has something to do, else Practice is. A visit has no length: it
 * runs until the learner stops. It calls `startSitting` with the intent; what
 * each way offers, which Space it sits in and what is asked are the core's
 * (`sittings.chosen`). It is on a Space's page only, never on Home, and shows
 * nothing when the Space has nothing to do.
 */
import { useEffect, useState } from "react";
import type { Chosen, Intent, SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { SITTING } from "../../app/words";
import { useSnapshot, useWorkspace } from "../../app/workspace";

export function Start({ space }: { space: SpaceId }) {
  const ws = useWorkspace();
  const revision = useSnapshot().revision;
  const [chosen, setChosen] = useState<Chosen | null | undefined>(undefined);

  // What Start offers, asked again when the record is read again.
  useEffect(() => {
    let stale = false;
    void ws.sittings.chosen(space).then((c) => !stale && setChosen(c));
    return () => {
      stale = true;
    };
  }, [ws, space, revision]);

  // The row keeps its place while what it offers is read, so the page under it (and a scroll being
  // restored) does not jump when it arrives; it goes only once the Space is known to have nothing to do.
  if (chosen === undefined) return <div aria-hidden data-testid="start-placeholder" className="invisible rounded-panel border border-line px-4 py-3"><Button>&nbsp;</Button></div>;
  if (!chosen) return null;
  const start = (intent: Intent) => void ws.startSitting({ space: chosen.space, intent });
  return (
    <section aria-label="Start" data-testid="start" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-panel border border-line bg-card px-4 py-3 shadow-card">
      <span className="flex-1" />
      {chosen.learn && (
        <Button data-testid="start-learn" className="max-w-full" onClick={() => start("learn")}>
          <span className="truncate">{SITTING.learn(chosen.learn.title, chosen.learn.continued)}</span>
        </Button>
      )}
      {chosen.review && <Button data-testid="start-review" onClick={() => start("review")}>{SITTING.review}</Button>}
      {chosen.practice && <Button variant={chosen.both ? "secondary" : "primary"} data-testid="start-practise" onClick={() => start("practice")}>{SITTING.practise}</Button>}
      {chosen.both && <Button variant="primary" data-testid="start-sitting" onClick={() => start("both")}>{SITTING.both}</Button>}
    </section>
  );
}
