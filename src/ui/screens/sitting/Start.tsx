/**
 * Start: one recommended way into a visit, said in a sentence, with quiet ways into one part of it. The primary
 * button is the whole offer (`both`) when there is something to learn or review, else Practice; the sentence beside it
 * says exactly what it will do, naming the lesson, and "Only the lesson" / "Only review" (or "Practice instead")
 * are the single intents. What to say for each case is `startOffer` (words.ts); what each way offers, which Space
 * it sits in and what is asked are the core's (`sittings.chosen`). A visit has no length: it runs until the learner
 * stops. It is on a Space's page only, never on Home, and shows nothing when the Space has nothing to do.
 */
import { useEffect, useState } from "react";
import type { Chosen, Intent, SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { startOffer } from "../../app/words";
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
  if (chosen === undefined) return <div aria-hidden data-testid="start-placeholder" className={`invisible ${ROW}`}><Button>&nbsp;</Button></div>;
  if (!chosen) return null;
  const start = (intent: Intent) => void ws.startSitting({ space: chosen.space, intent });
  const offer = startOffer({ learn: chosen.learn, review: chosen.review, practice: chosen.practice, both: chosen.both });
  return (
    <section aria-label="Start" data-testid="start" className={ROW}>
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{offer.eyebrow}</p>
        <p className="text-body text-ink">{offer.sentence}</p>
        {offer.others.length > 0 && (
          <div className="-ml-2.5 mt-1 flex flex-wrap items-center">
            {offer.others.map((o, i) => (
              <span key={o.intent} className="flex items-center">
                {i > 0 && <span aria-hidden className="text-faint">·</span>}
                <Button variant="quiet" data-testid={TESTID[o.intent]} onClick={() => start(o.intent)}>{o.label}</Button>
              </span>
            ))}
          </div>
        )}
      </div>
      <Button variant="primary" data-testid={TESTID[offer.primary.intent]} onClick={() => start(offer.primary.intent)}>{offer.primary.label}</Button>
    </section>
  );
}

/** The row, and the placeholder that holds its place: the same box, so the page does not move when the offer arrives. */
const ROW = "flex min-h-[5.75rem] flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-panel border border-line bg-card px-4 py-3 shadow-card";
const TESTID: Record<Intent, string> = { both: "start-sitting", learn: "start-learn", review: "start-review", practice: "start-practise" };
