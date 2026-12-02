/**
 * The "practice" step: a question of the round (which never runs out: it goes round the bank again), or, with no
 * question to ask at all, the lesson to read instead.
 */
import type { ReactNode } from "react";
import type { IdeaSession } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView, reportsOf } from "../../../learn/AskView";
import { WAITING } from "../../../app/words";
import { Leave, type StepOf } from "./parts";

export function Practice({
  step,
  rules,
  upNext,
  moreComing,
}: {
  step: StepOf<"practice">;
  rules: IdeaSession["rules"];
  upNext: ReactNode;
  /** More questions are being written (the round has asked all there are). */ moreComing: boolean;
}) {
  const { study } = useWorkspace();
  return (
    <StepCard label="Practice">
      {step.ask ? (
        // The live region stays mounted (and empty) so the line is announced when it comes; it is the foot's quiet
        // words, so the foot stays last.
        <AskView
          ask={step.ask}
          rules={rules}
          head={{ activity: "practice", tag: true }}
          actions={{
            reports: reportsOf(study),
            next: (
              <Button variant="primary" autoFocus onClick={() => void study.next()}>
                Next question
              </Button>
            ),
            leave: <Leave />,
            quiet: (
              <span role="status" data-testid="more-coming" className="inline-flex text-small text-faint empty:hidden">
                {moreComing ? WAITING.moreComing : null}
              </span>
            ),
          }}
        />
      ) : (
        <>
          <Part>
            <ActivityHeader kind="practice" />
            <p data-testid="no-question" className="text-body text-soft">
              {WAITING.noQuestion}
            </p>
          </Part>
          <Foot>
            <Button variant="primary" autoFocus onClick={() => void study.lesson.read()}>
              Read the lesson
            </Button>
            {upNext}
            <Leave />
          </Foot>
        </>
      )}
    </StepCard>
  );
}
