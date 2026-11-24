/**
 * The "compare" step, after the last card: the guess, and a few words from the tutor on it beside the lesson,
 * streamed. If there is no model or it fails, the guess and the problem it was about stay, with no error: Continue
 * never waits for the comment.
 */
import { useEffect, type ReactNode } from "react";
import type { IdeaSession, Study } from "../../../../core";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { ThinkingNotes } from "../../../components/ThinkingNotes";
import { ACTIVITIES, GUESS, WAITING } from "../../../app/words";
import { useTutor, useWorkspace } from "../../../app/workspace";
import { Prose } from "../../../content/prose/Prose";
import { GuessText, Waiting, type StepOf } from "./parts";

export function Compare({ step, space, idea, guess, problem, study, leave }: { step: StepOf<"compare">; space: IdeaSession["space"]; idea: IdeaSession["idea"]; guess: string; problem: string | null; study: Study; leave: ReactNode }) {
  const { tutor } = useWorkspace();
  const reply = useTutor();
  const mine = reply && reply.idea === idea && reply.kind === "compare" ? reply : null;
  useEffect(() => {
    void tutor.compare(space, idea, guess);
    return () => tutor.clear();
  }, [tutor, space, idea, guess]);
  const streaming = !mine || mine.status === "streaming";
  return (
    <StepCard label={ACTIVITIES.guessCompare.title} testId="compare">
      <Part><ActivityHeader kind="guessCompare" /></Part>
      <GuessText guess={guess} problem={problem ?? step.opener} label={GUESS.label} testId="compare-guess" />
      {(mine?.text || streaming) && (
        <Part>
          {mine && mine.text !== "" && <div data-testid="compare-comment" aria-live="polite"><Prose text={mine.text} /></div>}
          {streaming && <Waiting what={GUESS.comparing} hint={WAITING.compare} />}
          {streaming && <ThinkingNotes thoughts={mine?.thoughts} />}
        </Part>
      )}
      <Foot>
        <Button variant="primary" autoFocus onClick={() => void study.next()}>{GUESS.next}</Button>
        {leave}
      </Foot>
    </StepCard>
  );
}
