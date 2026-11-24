/**
 * Start: one button, with "Revisits only". A sitting has no length: it runs
 * until the learner stops. It calls `startSitting`; which Space it sits in, and what is
 * asked, are the core's. With no Space given (Home) it says which Space Start
 * will use, and shows nothing when no Space has anything to do.
 */
import { useEffect, useState } from "react";
import type { SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { Switch } from "../../components/Controls";
import { useSnapshot, useWorkspace } from "../../app/workspace";

export function Start({ space }: { space?: SpaceId }) {
  const ws = useWorkspace();
  const revision = useSnapshot().revision;
  // On a Space's page the switch is how that Space was left; on Home it is this visit's.
  const [revisits, setRevisits] = useState(() => (space ? ws.spaceViews.get(space).revisitsOnly : false));
  const choose = (on: boolean) => {
    setRevisits(on);
    if (space) ws.spaceViews.set(space, { revisitsOnly: on });
  };
  const [chosen, setChosen] = useState<{ space: SpaceId; title: string } | null | undefined>(undefined);

  // Home: the Space with the most at risk, asked again when the record is read again.
  useEffect(() => {
    if (space) return;
    let stale = false;
    void ws.sittings.chosen().then((c) => !stale && setChosen(c));
    return () => {
      stale = true;
    };
  }, [ws, space, revision]);

  if (!space && !chosen) return null;
  const target = space ?? chosen!.space;
  return (
    <section aria-label="Start" data-testid="start" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-panel border border-line bg-card px-4 py-3 shadow-card">
      <label className="flex items-center gap-2 text-small text-soft">
        <Switch checked={revisits} onCheckedChange={choose} label="Revisits only" />
        Revisits only
      </label>
      <span className="flex-1" />
      {!space && chosen && <span className="truncate text-small text-faint">in {chosen.title}</span>}
      <Button variant="primary" data-testid="start-sitting" onClick={() => void ws.startSitting({ space: target, revisitsOnly: revisits })}>
        Start
      </Button>
    </section>
  );
}
