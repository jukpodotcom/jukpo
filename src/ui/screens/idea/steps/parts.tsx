/**
 * The small pieces more than one step draws: the practice hint, the first guess
 * shown back, a wait said in full, and which highlights belong to a card.
 */
import { Clock, Loader2 } from "lucide-react";
import type { IdeaSession, IdeaView } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { Elapsed } from "../../../components/Marks";
import { Eyebrow, Part } from "../../../components/StepCard";
import { GUESS } from "../../../app/words";
import { Prose } from "../../../content/prose/Prose";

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
export const marksOn = (all: IdeaView["highlights"], file: string, card: string) => all.filter((h) => h.lesson === file && h.card === card);

/** The learner's first guess, shown back with the problem it answers, so the question is never lost: a recessed part of the step's card. */
export function GuessText({ guess, problem, label, testId }: { guess: string; problem: string | null; label: string; testId: string }) {
  return (
    <Part recessed testId={testId}>
      {problem && (
        <div data-testid={`${testId}-problem`} className="flex flex-col gap-1">
          <Eyebrow>{GUESS.problem}</Eyebrow>
          <div className="text-small text-soft"><Prose text={problem} /></div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Eyebrow>{label}</Eyebrow>
        <p className="whitespace-pre-wrap text-small text-soft">{guess}</p>
      </div>
    </Part>
  );
}

/** A wait, said in full: a spinner and what is happening (with its one clock, if `clock`), then (muted) how long and what to do meanwhile. */
export function Waiting({ what, hint, clock }: { what: string; hint?: string; clock?: boolean }) {
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="flex items-center gap-2 text-body font-medium text-ink"><Loader2 className="size-3.5 animate-spin" aria-hidden /> <span data-testid="wait-what">{what}{clock && <Elapsed />}</span></p>
      {hint && <p className="pl-5.5 text-small text-faint">{hint}</p>}
    </div>
  );
}
