/**
 * Start: one recommended way into a visit, said in a sentence, with quiet ways into one part of it. The primary
 * button is the whole offer (`both`) when there is something to learn or review, else Practice; the sentence above it
 * says exactly what it will do, naming the lesson, and beside it "Only the lesson" / "Only review" (or "Practice
 * instead")
 * are the single intents. What to say for each case is `startOffer` (beside this); what each way offers, which Space
 * it sits in and what is asked are the core's (`sittings.chosen`). A visit has no length: it runs until the learner
 * stops. It is on a Space's page only, never on Home, and shows nothing when the Space has nothing to do.
 */
import { useAsync } from "../../app/useAsync";
import type { Chosen, Intent, SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { startOffer } from "./startOffer";
import { useSnapshot, useWorkspace } from "../../app/workspace";

export function Start({ space }: { space: SpaceId }) {
  const ws = useWorkspace();
  const revision = useSnapshot().revision;
  // What Start offers in this Space (undefined until read), asked again when the record is read again.
  const [read] = useAsync(() => ws.sittings.chosen(space).then((chosen) => ({ chosen })), [ws, revision], {
    key: space,
  });
  const chosen: Chosen | null | undefined = read?.chosen;

  // The row keeps its place while what it offers is read, so the page under it (and a scroll being
  // restored) does not jump when it arrives; it goes only once the Space is known to have nothing to do.
  // It is the same three lines (eyebrow, sentence, buttons) as the real row, so it is the same height.
  if (chosen === undefined)
    return (
      <div aria-hidden data-testid="start-placeholder" className={`invisible ${ROW}`}>
        <p className="text-eyebrow">&nbsp;</p>
        <p className="text-body">&nbsp;</p>
        <div className="mt-3">
          <Button>&nbsp;</Button>
        </div>
      </div>
    );
  if (!chosen) return null;
  const start = (intent: Intent) => void ws.navigation.startSitting({ space: chosen.space, intent });
  const offer = startOffer(chosen);
  return (
    <section aria-label="Start" data-testid="start" className={ROW}>
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{offer.eyebrow}</p>
      <p className="text-body text-ink">{offer.sentence}</p>
      {/* The recommended action first, its single-part alternatives beside it: left to right is the
         order of preference. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2">
        <Button
          variant="primary"
          data-testid={TESTID[offer.primary.intent]}
          onClick={() => start(offer.primary.intent)}
        >
          {offer.primary.label}
        </Button>
        {offer.others.map((o) => (
          <Button key={o.intent} variant="quiet" data-testid={TESTID[o.intent]} onClick={() => start(o.intent)}>
            {o.label}
          </Button>
        ))}
      </div>
    </section>
  );
}

/** The row, and the placeholder that holds its place. */
const ROW = "rounded-panel border border-line bg-card px-4 py-3 shadow-card";
const TESTID: Record<Intent, string> = {
  both: "start-sitting",
  learn: "start-learn",
  review: "start-review",
  practice: "start-practise",
};
