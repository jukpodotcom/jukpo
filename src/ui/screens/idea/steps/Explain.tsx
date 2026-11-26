/**
 * The lesson's wrap-up, on the idea page and in a sitting's lesson: Explain it (its prompt the core's, for the kind of
 * idea; the first guess pinned above it), one quick question on each key point the explanation missed (`Recall`), and
 * the lesson's end (`End`): where the idea stands, when it is worth checking, and the way on.
 */
import type { ReactNode } from "react";
import type { IdeaKind, IdeaSession, Study } from "../../../../core";
import { Button } from "../../../components/Button";
import { Chip } from "../../../components/Marks";
import { STANDING_COLOUR } from "../../../components/Standing";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { AskView } from "../../../learn/AskView";
import { EXPLAIN_HINT, LESSON_END, LEVEL_WORDS, WHERE } from "../../../app/words";
import { useWorkspace } from "../../../app/workspace";
import { PinnedGuess, type StepOf } from "./parts";

export function Explain({ step, kind, guess, rules, study, leave }: { step: StepOf<"explain">; kind: IdeaKind | null; guess: string; rules: IdeaSession["rules"]; study: Study; leave: ReactNode }) {
  return (
    <>
      <PinnedGuess guess={guess} />
      <StepCard label={WHERE.wrapUp} testId="explain">
        <AskView
          ask={step.ask}
          study={study}
          rules={rules}
          showTag={false}
          activity="explain"
          {...(kind ? { hint: EXPLAIN_HINT[kind] } : {})}
          next={<Button variant="primary" autoFocus onClick={() => void study.next()}>Next</Button>}
          leave={leave}
        />
      </StepCard>
    </>
  );
}

export function Recall({ step, rules, study, leave }: { step: StepOf<"recall">; rules: IdeaSession["rules"]; study: Study; leave: ReactNode }) {
  return (
    <StepCard label={WHERE.wrapUp} testId="recall">
      <AskView
        ask={step.ask}
        study={study}
        rules={rules}
        showTag
        activity="missed"
        {...(step.of > 1 ? { detail: `${step.n} of ${step.of}` } : {})}
        next={<Button variant="primary" autoFocus onClick={() => void study.next()}>{step.n < step.of ? "Next" : "Done"}</Button>}
        leave={leave}
      />
    </StepCard>
  );
}

/** The lesson's end. On the idea page the next idea is the way on; in a sitting (`sitting`), the sitting's Next. */
export function End({ step, session, title, study, sitting, leave }: { step: StepOf<"end">; session: IdeaSession; /** The idea's title. */ title: string; study: Study; sitting: boolean; leave: ReactNode }) {
  const ws = useWorkspace();
  const next = step.next;
  return (
    <StepCard label={WHERE.done} testId="lesson-end">
      <Part>
        <ActivityHeader kind="lessonCard" detail="done" />
        <p className="text-title font-semibold">{LESSON_END.title}</p>
        <p data-testid="lesson-end-level" className="flex flex-wrap items-center gap-1.5 text-body">
          {LESSON_END.standing(title)} <Chip colour={STANDING_COLOUR[step.level]}>{LEVEL_WORDS[step.level]}</Chip>.
        </p>
        <p className="text-body text-soft">{LESSON_END.when}</p>
      </Part>
      <Foot>
        {sitting || !next ? (
          <Button variant="primary" autoFocus onClick={() => void study.next()}>{sitting ? "Next" : LESSON_END.done}</Button>
        ) : (
          <>
            <Button variant="primary" autoFocus onClick={() => ws.go({ page: "idea", space: session.space, idea: next.idea })}>{LESSON_END.next(next.title)}</Button>
            <Button variant="quiet" onClick={() => void study.next()}>{LESSON_END.back}</Button>
          </>
        )}
        {sitting && leave}
      </Foot>
    </StepCard>
  );
}
