/** The "explain" step, the lesson's end: Explain it, with the first guess beside it if there was one, then Done (and the next idea, quietly). */
import type { ReactNode } from "react";
import type { IdeaSession, Study } from "../../../../core";
import { Button } from "../../../components/Button";
import { Eyebrow, StepCard } from "../../../components/StepCard";
import { AskView } from "../../../learn/AskView";
import type { StepOf } from "./parts";

export function Explain({ step, guess, rules, study, upNext, leave }: { step: StepOf<"explain">; guess: string; rules: IdeaSession["rules"]; study: Study; upNext: ReactNode; leave: ReactNode }) {
  return (
    <StepCard label="Explain it" testId="explain">
      <AskView
        ask={step.ask}
        study={study}
        rules={rules}
        showTag={false}
        activity="explain"
        context={guess.trim() ? (
          <div data-testid="first-guess" className="flex flex-col gap-1 rounded-control bg-recessed px-3 py-2.5">
            <Eyebrow>Your first guess</Eyebrow>
            <p className="whitespace-pre-wrap text-small text-soft">{guess}</p>
          </div>
        ) : undefined}
        next={<><Button variant="primary" autoFocus onClick={() => void study.next()}>Done</Button>{upNext}</>}
        leave={leave}
      />
    </StepCard>
  );
}
