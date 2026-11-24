/**
 * The "guessed" step: the warm-up's guess, sent, shown back with the problem it answers and held until the lesson
 * has been read; then the cards.
 */
import type { ReactNode } from "react";
import type { Study } from "../../../../core";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { GUESS } from "../../../app/words";
import { GuessText, type StepOf } from "./parts";

export function Guessed({ step, guess, problem, study, leave }: { step: StepOf<"guessed">; guess: string; problem: string | null; study: Study; leave: ReactNode }) {
  return (
    <StepCard label={GUESS.label} testId="guess-back">
      <Part><ActivityHeader kind="warmUp" /></Part>
      <GuessText guess={guess} problem={problem ?? step.opener} label={GUESS.label} testId="guess-back-text" />
      <Part><p role="status" className="text-body">{GUESS.held}</p></Part>
      <Foot>
        <Button variant="primary" autoFocus onClick={() => void study.startCards()}>{GUESS.start}</Button>
        {leave}
      </Foot>
    </StepCard>
  );
}
