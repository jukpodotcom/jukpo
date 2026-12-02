/**
 * The "know" step, "I already know this": its questions one by one, then what they showed: Holding, not all of it
 * yet (the lesson opens at the first point missed), or the answers still being read.
 */
import type { IdeaSession } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Verdict } from "../../../components/Marks";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView, reportsOf } from "../../../learn/AskView";
import { WAITING } from "../../../app/words";
import { Leave, Waiting, type StepOf } from "./parts";

export function Know({ step, rules }: { step: StepOf<"know">; rules: IdeaSession["rules"] }) {
  const { study } = useWorkspace();
  return (
    <StepCard label="I already know this" testId="know">
      {step.result === null && step.ask && (
        <AskView
          ask={step.ask}
          rules={rules}
          head={{ activity: "prove", tag: false, detail: `${step.index + 1} of ${step.of}` }}
          actions={{
            reports: reportsOf(study),
            next: (
              <Button variant="primary" autoFocus onClick={() => void study.next()}>
                {step.index + 1 < step.of ? "Next question" : "Finish"}
              </Button>
            ),
            leave: <Leave />,
          }}
        />
      )}
      {step.result !== null && (
        <>
          <Part>
            <ActivityHeader
              kind="prove"
              status={
                step.result === "passed" ? (
                  <Verdict tone="right">Holding</Verdict>
                ) : step.result === "missed" ? (
                  <Verdict tone="partly">Not all of it yet</Verdict>
                ) : undefined
              }
            />
            {step.result === "reading" && <Waiting what="Reading your answers…" hint={WAITING.knowReading} />}
            {step.result === "passed" && (
              <p data-testid="know-passed" role="status" className="text-body">
                You already know this. It now counts as Holding.
              </p>
            )}
            {step.result === "missed" && (
              <p data-testid="know-missed" role="status" className="text-body">
                Not all of it yet. Your answers count as usual. The lesson opens at the first point you missed.
              </p>
            )}
          </Part>
          <Foot>
            {step.result === "reading" && (
              <Button variant="primary" autoFocus onClick={() => void study.toHead()}>
                Continue without waiting
              </Button>
            )}
            {step.result === "passed" && (
              <Button variant="primary" autoFocus onClick={() => void study.toHead()}>
                Back to this idea
              </Button>
            )}
            {step.result === "missed" && (
              <Button variant="primary" autoFocus onClick={() => void study.lesson.atMissed()}>
                Open the lesson at that point
              </Button>
            )}
            {step.result === "missed" && (
              <Button variant="quiet" onClick={() => void study.toHead()}>
                Back to this idea
              </Button>
            )}
          </Foot>
        </>
      )}
    </StepCard>
  );
}
