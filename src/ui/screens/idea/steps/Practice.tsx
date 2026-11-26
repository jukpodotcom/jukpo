/**
 * The "practice" step: a question of the round (which never runs out: it goes round the bank again), or, with no
 * question to ask at all, the lesson to read instead.
 */
import type { ReactNode } from "react";
import type { IdeaSession, Study } from "../../../../core";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView } from "../../../learn/AskView";
import { WAITING } from "../../../app/words";
import type { StepOf } from "./parts";

export function Practice({ step, rules, study, upNext, leave }: { step: StepOf<"practice">; rules: IdeaSession["rules"]; study: Study; upNext: ReactNode; leave: ReactNode }) {
  return (
    <StepCard label="Practice">
      {step.ask ? (
        <AskView ask={step.ask} study={study} rules={rules} showTag activity="practice" next={<Button variant="primary" autoFocus onClick={() => void study.next()}>Next question</Button>} leave={leave} />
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
