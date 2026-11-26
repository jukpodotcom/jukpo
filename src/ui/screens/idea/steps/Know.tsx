/**
 * The "know" step, "I already know this": its questions one by one, then what they showed: Holding, not all of it
 * yet (the lesson opens at the first point missed), or the answers still being read.
 */
import type { ReactNode } from "react";
import type { IdeaSession, Study } from "../../../../core";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Verdict } from "../../../components/Marks";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView, reportsOf } from "../../../learn/AskView";
import { WAITING } from "../../../app/words";
import { Waiting, type StepOf } from "./parts";

export function Know({ step, rules, study, leave }: { step: StepOf<"know">; rules: IdeaSession["rules"]; study: Study; leave: ReactNode }) {
  return (
    <StepCard label="I already know this" testId="know">
      {step.result === null && step.ask && (
        <AskView
          ask={step.ask}
          study={study}
          rules={rules}
          showTag={false}
          activity="prove"
          reports={reportsOf(study)}
          detail={`${step.index + 1} of ${step.of}`}
          next={<Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next question" : "Finish"}</Button>}
          leave={leave}
        />
      )}
      {step.result !== null && (
        <>
          <Part>
            <ActivityHeader kind="prove" status={step.result === "passed" ? <Verdict tone="right">Holding</Verdict> : step.result === "missed" ? <Verdict tone="partly">Not all of it yet</Verdict> : undefined} />
            {step.result === "reading" && <Waiting what="Reading your answers…" hint={WAITING.knowReading} />}
            {step.result === "passed" && <p data-testid="know-passed" role="status" className="text-body">You already know this. It now counts as Holding.</p>}
            {step.result === "missed" && <p data-testid="know-missed" role="status" className="text-body">Not all of it yet. Your answers count as usual. The lesson opens at the first point you missed.</p>}
          </Part>
          <Foot>
            {step.result === "reading" && <Button variant="primary" autoFocus onClick={() => void study.toHead()}>Continue without waiting</Button>}
            {step.result === "passed" && <Button variant="primary" autoFocus onClick={() => void study.toHead()}>Back to this idea</Button>}
            {step.result === "missed" && <Button variant="primary" autoFocus onClick={() => void study.lessonAtMissed()}>Open the lesson at that point</Button>}
            {step.result === "missed" && <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>}
          </Foot>
        </>
      )}
    </StepCard>
  );
}
