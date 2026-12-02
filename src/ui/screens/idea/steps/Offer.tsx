/**
 * The "offer" step, after misses in a row in free study: the lesson offered again, never a stop. "Read the lesson"
 * opens
 * the card that teaches the key point last missed; "Keep practising" goes on (the offer comes back only after as many
 * misses again); the way out is the host's.
 */
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { OFFER } from "../../../app/words";
import { useWorkspace } from "../../../app/workspace";
import { Leave, type StepOf } from "./parts";

export function Offer({ step }: { step: StepOf<"offer"> }) {
  const { study } = useWorkspace();
  return (
    <StepCard label={OFFER.title} testId="lesson-offer" role="status">
      <Part>
        <p className="text-title font-semibold">{OFFER.title}</p>
        <p className="text-body text-soft">{OFFER.said}</p>
      </Part>
      <Foot>
        {step.missed !== null ? (
          <Button variant="primary" autoFocus onClick={() => void study.lesson.atMissed()}>
            {OFFER.read}
          </Button>
        ) : (
          <Button variant="primary" autoFocus onClick={() => void study.lesson.read()}>
            {OFFER.read}
          </Button>
        )}
        <Button variant="secondary" onClick={() => void study.next()}>
          {OFFER.keep}
        </Button>
        <Leave />
      </Foot>
    </StepCard>
  );
}
