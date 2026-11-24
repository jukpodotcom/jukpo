/**
 * The "practice" step: a question of the round, the round's end (what it did, the one way on, "Keep practising" once
 * the bank has more, and the lesson again), or, with no question to ask, the lesson to read instead.
 */
import type { ReactNode } from "react";
import type { IdeaSession, RoundEnd, Study } from "../../../../core";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Chip } from "../../../components/Marks";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView } from "../../../learn/AskView";
import { ROUND_END, WAITING } from "../../../app/words";
import { useWorkspace } from "../../../app/workspace";
import type { StepOf } from "./parts";

/** The end of a practice round: what it did, the one way on, "Keep practising" once the bank has more, and the lesson again. */
function RoundEndCard({ done, space, study, onBack, leave }: { done: RoundEnd; space: IdeaSession["space"]; study: Study; onBack(): void; leave: ReactNode }) {
  const ws = useWorkspace();
  const more = done.fresh > 0;
  return (
    <>
      <Part testId="round-end">
        <ActivityHeader kind="practice" detail={ROUND_END.title} status={<Chip colour="var(--sage-ink)">{ROUND_END.tally(done.answered, done.right)}</Chip>} />
        <p className="text-body text-soft">{ROUND_END.said}</p>
        <p data-testid="round-more" role="status" aria-live="polite" className="text-small text-faint">{more ? ROUND_END.ready(done.fresh) : ROUND_END.writing}</p>
      </Part>
      <Foot>
        {done.next ? (
          <Button variant="primary" autoFocus onClick={() => ws.go({ page: "idea", space, idea: done.next!.idea })}>{ROUND_END.nextIdea(done.next.title)}</Button>
        ) : (
          <Button variant="primary" autoFocus onClick={onBack}>{ROUND_END.backToSpace}</Button>
        )}
        <Button variant="secondary" disabled={!more} onClick={() => void study.next()}>{ROUND_END.keep}</Button>
        <Button variant="quiet" onClick={() => void study.readLesson()}>{ROUND_END.readAgain}</Button>
        {leave}
      </Foot>
    </>
  );
}

export function Practice({ step, space, rules, study, upNext, onBack, leave }: { step: StepOf<"practice">; space: IdeaSession["space"]; rules: IdeaSession["rules"]; study: Study; upNext: ReactNode; onBack(): void; leave: ReactNode }) {
  return (
    <StepCard label="Practice">
      {step.ask ? (
        <AskView ask={step.ask} study={study} rules={rules} showTag activity="practice" next={<Button variant="primary" autoFocus onClick={() => void study.next()}>Next question</Button>} leave={leave} />
      ) : step.done ? (
        <RoundEndCard done={step.done} space={space} study={study} onBack={onBack} leave={leave} />
      ) : (
        <>
          <Part>
            <ActivityHeader kind="practice" />
            <p data-testid="no-question" className="text-body text-soft">{WAITING.noQuestion}</p>
          </Part>
          <Foot>
            <Button variant="primary" autoFocus onClick={() => void study.readLesson()}>Read the lesson</Button>
            {upNext}
            {leave}
          </Foot>
        </>
      )}
    </StepCard>
  );
}
