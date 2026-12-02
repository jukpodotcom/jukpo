/**
 * The "opener" step: a way into the lesson that asks for something, before the cards. A problem (the learner's first
 * guess, sent or skipped: either goes straight to the first card, where the guess stays pinned) or a viewpoint (their
 * take, kept and never graded). A hook or a worked example asks nothing and is no step: it tops the first card (one of
 * those still comes here only if the lesson being written opens otherwise than expected, and is read on at once). Its
 * buttons wait until the opener is whole.
 */
import type { IdeaSession } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { TextArea } from "../../../components/Controls";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { WorkMark } from "../../../components/WorkMark";
import { GUESS, OPENER_ACTIVITY, WAITING, WARM_UP, WHERE } from "../../../app/words";
import { Prose } from "../../../content/prose/Prose";
import { Hint, Leave, type StepOf } from "./parts";

/** `take` is the viewpoint being typed, held by the host, which saves it (`onSaveTake`); `guess` is the session's. */
export function Opener({
  step,
  hint,
  guess,
  take,
  onTake,
  onSaveTake,
}: {
  step: StepOf<"opener">;
  hint: IdeaSession["hint"];
  guess: string;
  take: string;
  onTake(text: string): void;
  onSaveTake(text: string): void;
}) {
  const { study } = useWorkspace();
  return (
    <StepCard label={WHERE.before} testId="opener">
      <Part>
        <ActivityHeader kind={OPENER_ACTIVITY[step.opener.kind]} />
        {step.opener.kind === "problem" && <p className="text-small text-soft">{WARM_UP.line}</p>}
        <Prose text={step.opener.text} />
        {!step.whole && (
          <p role="status" data-testid="opener-writing" className="flex items-center gap-2 text-small text-faint">
            <WorkMark /> {WAITING.writing.openerStill}
          </p>
        )}
        <Hint mode={hint} />
        {step.opener.kind === "take" ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-small text-faint">Your take (kept, never graded)</span>
            <TextArea aria-label="Your take" rows={3} value={take} onChange={(e) => onTake(e.target.value)} />
          </label>
        ) : null}
        {step.opener.kind === "problem" ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-small text-faint">What do you think?</span>
            <TextArea
              aria-label="What do you think?"
              rows={3}
              autoFocus
              value={guess}
              onChange={(e) => study.lesson.guess(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && guess.trim() && step.whole) {
                  e.preventDefault();
                  void study.lesson.submitGuess();
                }
              }}
            />
          </label>
        ) : null}
      </Part>
      <Foot>
        {step.opener.kind === "take" ? (
          <Button variant="primary" autoFocus disabled={!step.whole} onClick={() => onSaveTake(take)}>
            {take.trim() ? "Save and read" : "Skip and read"}
          </Button>
        ) : step.opener.kind === "problem" ? (
          <>
            <Button
              variant="primary"
              disabled={!guess.trim() || !step.whole}
              onClick={() => void study.lesson.submitGuess()}
            >
              {GUESS.send}
            </Button>
            <Button variant="quiet" disabled={!step.whole} onClick={() => void study.lesson.skipProblem()}>
              {GUESS.skip}
            </Button>
          </>
        ) : (
          <Button variant="primary" autoFocus disabled={!step.whole} onClick={() => void study.lesson.startCards()}>
            Read the lesson
          </Button>
        )}
        <Leave />
      </Foot>
    </StepCard>
  );
}
