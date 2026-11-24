/** The "stopped" step, the kind stop: enough on this idea for now; the next idea, the Space or this idea's head. */
import type { IdeaSession, Study } from "../../../../core";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { useWorkspace } from "../../../app/workspace";
import type { StepOf } from "./parts";

export function Stopped({ step, space, study, onBack }: { step: StepOf<"stopped">; space: IdeaSession["space"]; study: Study; onBack(): void }) {
  const ws = useWorkspace();
  return (
    <StepCard label="Stopped for now" testId="stopped" role="status">
      <Part>
        <p className="text-body text-soft">That is enough on this one for now. It will come back in a later sitting, when it has had time to settle.</p>
      </Part>
      <Foot>
        {step.next ? <Button variant="primary" autoFocus onClick={() => ws.go({ page: "idea", space, idea: step.next!.idea })}>Next: {step.next.title}</Button> : null}
        <Button variant={step.next ? "secondary" : "primary"} autoFocus={!step.next} onClick={onBack}>Back to Space</Button>
        <Button variant="quiet" onClick={() => void study.toHead()}>This idea</Button>
      </Foot>
    </StepCard>
  );
}
