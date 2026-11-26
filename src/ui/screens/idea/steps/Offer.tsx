/**
 * The "offer" step, after misses in a row in free study: the lesson offered again, never a stop. "Read the lesson" opens
 * the card that teaches the key point last missed; "Keep practising" goes on (the offer comes back only after as many
 * misses again); the way out is the host's.
 */
import type { ReactNode } from "react";
import type { Study } from "../../../../core";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { OFFER } from "../../../app/words";
import type { StepOf } from "./parts";

export function Offer({ step, study, leave }: { step: StepOf<"offer">; study: Study; leave: ReactNode }) {
  return (
    <StepCard label={OFFER.title} testId="lesson-offer" role="status">
      <Part>
        <p className="text-title font-semibold">{OFFER.title}</p>
        <p className="text-body text-soft">{OFFER.said}</p>
      </Part>
      <Foot>
        {step.missed !== null ? <Button variant="primary" autoFocus onClick={() => void study.lessonAtMissed()}>{OFFER.read}</Button> : <Button variant="primary" autoFocus onClick={() => void study.readLesson()}>{OFFER.read}</Button>}
        <Button variant="secondary" onClick={() => void study.next()}>{OFFER.keep}</Button>
        {leave}
      </Foot>
    </StepCard>
  );
}
