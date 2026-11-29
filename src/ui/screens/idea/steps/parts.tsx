/**
 * The small pieces more than one step draws: the practice hint, the first guess
 * kept above the lesson but folded away once feedback takes over, a wait said
 * in full, and which highlights belong to a card.
 */
import { Clock } from "lucide-react";
import type { IdeaSession, IdeaView } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { Elapsed } from "../../../components/Marks";
import { Shimmer, WorkMark } from "../../../components/WorkMark";
import { GUESS } from "../../../app/words";

/** One kind of step of the study session, narrowed from the union. */
export type StepOf<K extends IdeaSession["step"]["kind"]> = Extract<IdeaSession["step"], { kind: K }>;

/** Reading the lesson makes answers on the idea practice for a while: the line the first three times, then a clock. */
export function Hint({ mode }: { mode: IdeaSession["hint"] }) {
  const text = useWorkspace().readsHint();
  if (!mode) return null;
  return mode === "line" ? (
    <p data-testid="reads-hint" className="text-small text-faint">{text}</p>
  ) : (
    <span data-testid="reads-hint" title={text} className="inline-flex w-fit items-center gap-1 text-small text-faint"><Clock className="size-3.5" aria-label={text} /></span>
  );
}

/** The highlights made on one card of one lesson. */
export const marksOn = (all: IdeaView["highlights"], lesson: string, card: string) => all.filter((h) => h.lesson === lesson && h.card === card);

/** The first guess, pinned above the cards and Explain it; folded once feedback takes over so it remains context, not a competing answer. */
export function PinnedGuess({ guess, folded = false }: { guess: string; folded?: boolean }) {
  if (!guess.trim()) return null;
  if (folded)
    return (
      <details data-testid="guess-pin" className="rounded-control border border-line bg-card px-3.5 py-1.5 text-small text-soft">
        <summary className="cursor-pointer select-none text-faint">{GUESS.folded}</summary>
        <p className="pt-2">{guess}</p>
      </details>
    );
  return (
    <p data-testid="guess-pin" title={guess} className="flex items-baseline gap-2 truncate rounded-control border border-line bg-card px-3.5 py-1.5 text-small text-soft">
      <span className="shrink-0 text-eyebrow font-semibold uppercase tracking-wide text-faint">{GUESS.label}</span>
      <span className="truncate">{guess}</span>
    </p>
  );
}

/** A wait, said in full: the work mark and what (shimmering: the one wait line the learner reads) is happening (with its one clock, if `clock`), then (muted) how long and what to do meanwhile. */
export function Waiting({ what, hint, clock }: { what: string; hint?: string; clock?: boolean }) {
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="flex items-center gap-2 text-body font-medium text-ink"><WorkMark /> <span data-testid="wait-what"><Shimmer>{what}</Shimmer>{clock && <Elapsed />}</span></p>
      {hint && <p className="pl-5.5 text-small text-faint">{hint}</p>}
    </div>
  );
}
