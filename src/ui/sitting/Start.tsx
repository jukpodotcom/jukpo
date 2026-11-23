/**
 * Start: one button and a length. It offers the four lengths, "Revisits only",
 * and Start, and calls `startSitting`; which Space it sits in, and what is
 * asked, are the core's. With no Space given (Home) it says which Space Start
 * will use, and shows nothing when no Space has anything to do.
 */
import { useEffect, useState } from "react";
import { LENGTHS, type Length, type SpaceId } from "../../core";
import { Button } from "../components/Button";
import { Segmented, Switch } from "../components/Controls";
import { useSnapshot, useWorkspace } from "../workspace";

export function Start({ space }: { space?: SpaceId }) {
  const ws = useWorkspace();
  const revision = useSnapshot().revision;
  const [length, setLength] = useState<Length>(5);
  const [revisits, setRevisits] = useState(false);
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
      <Segmented<string> label="How long" value={String(length)} onChange={(v) => setLength(Number(v) as Length)} choices={LENGTHS.map((n) => ({ id: String(n), label: `${n} min` }))} />
      <label className="flex items-center gap-2 text-small text-soft">
        <Switch checked={revisits} onCheckedChange={setRevisits} label="Revisits only" />
        Revisits only
      </label>
      <span className="flex-1" />
      {!space && chosen && <span className="truncate text-small text-faint">in {chosen.title}</span>}
      <Button variant="primary" data-testid="start-sitting" onClick={() => void ws.startSitting({ space: target, length, revisitsOnly: revisits })}>
        Start
      </Button>
    </section>
  );
}
