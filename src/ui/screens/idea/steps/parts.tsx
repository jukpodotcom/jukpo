/**
 * The small pieces more than one step draws: the practice hint, the first guess
 * kept above the lesson but folded away once feedback takes over, a wait said
 * in full, which highlights belong to a card, and the ways out of a step, which
 * the session's host decides (the idea page, or a sitting's lesson).
 */
import { cx } from "../../../components/cx";
import { Clock } from "lucide-react";
import type { IdeaSession, IdeaView } from "../../../../core";
import { Button } from "../../../components/Button";
import { useStudy, useWorkspace } from "../../../app/workspace";
import { Elapsed } from "../../../components/Marks";
import { Shimmer, WorkMark } from "../../../components/WorkMark";
import { GUESS } from "../../../app/words";

/** One kind of step of the study session, narrowed from the union. */
export type StepOf<K extends IdeaSession["step"]["kind"]> = Extract<IdeaSession["step"], { kind: K }>;

/** Reading the lesson makes answers on the idea practice for a while: the line the first three times, then a clock. */
export function Hint({ mode }: { mode: IdeaSession["hint"] }) {
  const text = useWorkspace().notes.readsHint();
  if (!mode) return null;
  return mode === "line" ? (
    <p data-testid="reads-hint" className="text-small text-faint">
      {text}
    </p>
  ) : (
    <span data-testid="reads-hint" title={text} className="inline-flex w-fit items-center gap-1 text-small text-faint">
      <Clock className="size-3.5" aria-label={text} />
    </span>
  );
}

/** The highlights made on one card of one lesson. */
export const marksOn = (all: IdeaView["highlights"], lesson: string, card: string) =>
  all.filter((h) => h.lesson === lesson && h.card === card);

/**
 * The first guess, pinned above the cards and Explain it; folded once feedback takes over so it remains context, not a
 * competing answer.
 */
export function PinnedGuess({ guess, folded = false }: { guess: string; folded?: boolean }) {
  if (!guess.trim()) return null;
  if (folded)
    return (
      <details
        data-testid="guess-pin"
        className="rounded-control border border-line bg-card px-3.5 py-1.5 text-small text-soft"
      >
        <summary className="cursor-pointer select-none text-faint">{GUESS.folded}</summary>
        <p className="pt-2">{guess}</p>
      </details>
    );
  return (
    <p
      data-testid="guess-pin"
      title={guess}
      className={cx(
        "flex items-baseline gap-2 truncate rounded-control border border-line",
        "bg-card px-3.5 py-1.5 text-small text-soft",
      )}
    >
      <span className="shrink-0 text-eyebrow font-semibold uppercase tracking-wide text-faint">{GUESS.label}</span>
      <span className="truncate">{guess}</span>
    </p>
  );
}

/**
 * A wait, said in full: the work mark and what (shimmering: the one wait line the learner reads) is happening (with its
 * one clock, if `clock`), then (muted) how long and what to do meanwhile.
 */
export function Waiting({ what, hint, clock }: { what: string; hint?: string; clock?: boolean }) {
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="flex items-center gap-2 text-body font-medium text-ink">
        <WorkMark />{" "}
        <span data-testid="wait-what">
          <Shimmer>{what}</Shimmer>
          {clock && <Elapsed />}
        </span>
      </p>
      {hint && <p className="pl-5.5 text-small text-faint">{hint}</p>}
    </div>
  );
}

/**
 * Where a step's ways out go, by the session's host: on the idea page, to the idea's head and to its Space; in a
 * sitting's lesson
 * (`IdeaSession.sitting`), both stop the sitting for now, with its close.
 */
export function useWaysOut(): { readonly inSitting: boolean; toHead(): void; toSpace(): void } {
  const ws = useWorkspace();
  const session = useStudy();
  if (session?.sitting) {
    const stop = () => void ws.sittings.stop();
    return { inSitting: true, toHead: stop, toSpace: stop };
  }
  return {
    inSitting: false,
    toHead: () => void ws.study.toHead(),
    toSpace: () => {
      if (session) ws.navigation.go({ page: "space", space: session.space });
    },
  };
}

/** The way out at a step's foot: back to the idea's head, or, in a sitting, stopping it for now. */
export function Leave() {
  const out = useWaysOut();
  return (
    <Button variant="quiet" onClick={out.toHead}>
      {out.inSitting ? "Stop for now" : "Back to this idea"}
    </Button>
  );
}
