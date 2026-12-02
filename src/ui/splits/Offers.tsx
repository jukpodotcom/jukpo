/**
 * The splits/ folder is the split and merge offer: the card (this module) and the
 * dialog that shows a plan and asks yes (ProposalDialog), both drawing the core's
 * splits store (`useStore`). When to offer, and the plan, are the core's.
 *
 * The offer card: what a Space is offered from the learner's evidence (an idea that
 * may be two, or one that could join its neighbour), one row each, with "Look at it" (which asks for the plan; nothing
 * changes until the learner says yes in the dialog) and "Not now" (not offered
 * again on this device for 30 days). Nothing is shown when there is nothing to offer.
 *
 * Where it is mounted: the Space page, under its head (every offer), and the idea page (`only`: the
 * offers about that one idea).
 *
 * The words are the learning design's: Space, area, idea, key point. Titles come
 * from the Space as it is; no number from the rules is said in them (a learner may change
 * the numbers), and the card draws no level and computes nothing.
 */
import { Scissors } from "lucide-react";
import { ideaIn, type IdeaId, type Offer, type SpaceId, type SpaceView } from "../../core";
import { Button } from "../components/Button";
import { useStore, useWorkspace } from "../app/workspace";
import { ProposalDialog } from "./ProposalDialog";

type View = Pick<SpaceView, "state" | "offers">;

const ideaTitle = (view: View, id: IdeaId) => ideaIn(view.state, id)?.title ?? "";

/** One sentence for an offer. */
export function offerSentence(view: View, offer: Offer): string {
  switch (offer.kind) {
    case "splitIdea": {
      const title = ideaTitle(view, offer.idea);
      if (offer.why === "asked") return `You said “${title}” is too big.`;
      return offer.why === "points"
        ? `“${title}” has many key points. It may be two ideas.`
        : `You keep getting parts of “${title}” partly right. It may be two ideas.`;
    }
    case "mergeIdea":
      return (
        `“${ideaTitle(view, offer.idea)}” is one key point you know well. ` +
        `It could join “${ideaTitle(view, offer.into)}”.`
      );
  }
}

export function Offers({
  space,
  view,
  only,
}: {
  space: SpaceId;
  view: View;
  /** Only the offers about this idea (the idea page). */ only?: IdeaId;
}) {
  const { splits } = useWorkspace();
  const { notice } = useStore(splits);
  const list = view.offers.filter(
    (o) => only === undefined || ((o.kind === "splitIdea" || o.kind === "mergeIdea") && o.idea === only),
  );
  const said = notice && (
    <div
      role="status"
      data-testid="splits-notice"
      className="flex items-start gap-3 rounded-panel border border-line bg-card p-3 text-body shadow-card"
    >
      <p className="flex-1 text-soft">{notice}</p>
      <button type="button" className="text-faint hover:text-ink" onClick={() => splits.dismissNotice()}>
        Dismiss
      </button>
    </div>
  );
  if (list.length === 0)
    return (
      <>
        {said}
        <ProposalDialog space={space} />
      </>
    );
  return (
    <>
      {said}
      <section
        aria-label="Offers"
        data-testid="offers"
        className="flex flex-col divide-y divide-line rounded-panel border border-line bg-card shadow-card"
      >
        {list.map((offer) => (
          <div key={JSON.stringify(offer)} data-testid="offer" className="flex items-center gap-3 px-4 py-3">
            <Scissors aria-hidden className="size-3.5 shrink-0 text-faint" />
            <p className="min-w-0 flex-1 text-body text-soft">{offerSentence(view, offer)}</p>
            <Button variant="secondary" onClick={() => void splits.propose(space, offer)}>
              Look at it
            </Button>
            <Button variant="quiet" onClick={() => void splits.dismiss(offer)}>
              Not now
            </Button>
          </div>
        ))}
      </section>
      <ProposalDialog space={space} />
    </>
  );
}
