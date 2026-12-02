/**
 * The lesson's wrap-up, on the idea page and in a sitting's lesson: Explain it (its prompt the core's, for the kind of
 * idea; the first guess pinned above it), one quick question on each key point the explanation missed (`Recall`), and
 * the lesson's end (`End`): where the idea stands, a line on practising now or coming back, and the way on (the next
 * idea, Practice this, Read it again).
 */
import type { IdeaKind, IdeaSession } from "../../../../core";
import { Button } from "../../../components/Button";
import { Chip } from "../../../components/Marks";
import { STANDING_COLOUR } from "../../../components/Standing";
import { Eyebrow, Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView, reportsOf } from "../../../learn/AskView";
import { EXPLAIN_HINT, LESSON_END, LEVEL_WORDS, WHERE } from "../../../app/words";
import { useWorkspace } from "../../../app/workspace";
import { Leave, PinnedGuess, useWaysOut, type StepOf } from "./parts";

export function Explain({
  step,
  kind,
  guess,
  rules,
}: {
  step: StepOf<"explain">;
  kind: IdeaKind | null;
  guess: string;
  rules: IdeaSession["rules"];
}) {
  const { study } = useWorkspace();
  return (
    <>
      <PinnedGuess guess={guess} folded={step.ask.stage !== "asking"} />
      <StepCard label={WHERE.wrapUp} testId="explain">
        <AskView
          ask={step.ask}
          rules={rules}
          head={{ activity: "explain", tag: true, ...(kind ? { hint: EXPLAIN_HINT[kind] } : {}) }}
          actions={{
            reports: reportsOf(study),
            next: (
              <Button variant="primary" autoFocus onClick={() => void study.next()}>
                Next
              </Button>
            ),
            leave: <Leave />,
          }}
        />
      </StepCard>
    </>
  );
}

export function Recall({ step, rules }: { step: StepOf<"recall">; rules: IdeaSession["rules"] }) {
  const { study } = useWorkspace();
  return (
    <StepCard label={WHERE.wrapUp} testId="recall">
      <AskView
        ask={step.ask}
        rules={rules}
        head={{ activity: "missed", tag: true, ...(step.of > 1 ? { detail: `${step.n} of ${step.of}` } : {}) }}
        actions={{
          reports: reportsOf(study),
          next: (
            <Button variant="primary" autoFocus onClick={() => void study.next()}>
              {step.n < step.of ? "Next" : "Done"}
            </Button>
          ),
          leave: <Leave />,
        }}
      />
    </StepCard>
  );
}

/**
 * The lesson's completion card. The result and next idea are information; Continue/Done is primary, practice is
 * secondary, and review/back are quiet ways away.
 */
export function End({
  step,
  session,
  title,
}: {
  step: StepOf<"end">;
  session: IdeaSession;
  /** The idea's title. */ title: string;
}) {
  const ws = useWorkspace();
  const study = ws.study;
  // In a sitting, the way on is the sitting's: no next idea, and its Stop beside Next.
  const sitting = useWaysOut().inSitting;
  const next = step.next;
  const quiet = !sitting && (
    <>
      {step.readAgain && (
        <Button variant="quiet" onClick={() => void study.lesson.read()}>
          {LESSON_END.readAgain}
        </Button>
      )}
      {next && (
        <Button variant="quiet" onClick={() => void study.next()}>
          {LESSON_END.back}
        </Button>
      )}
    </>
  );
  return (
    <StepCard label={WHERE.done} testId="lesson-end">
      <Part>
        <h2 className="text-title font-semibold">{LESSON_END.title}</h2>
        <div data-testid="lesson-end-level" className="flex flex-wrap items-center gap-2 text-body">
          <span className="font-medium text-ink">{title}</span>
          <Chip colour={STANDING_COLOUR[step.level]}>{LEVEL_WORDS[step.level]}</Chip>
        </div>
        <p className="text-body text-soft">{LESSON_END.when}</p>
        {!sitting && next && (
          <div data-testid="lesson-end-next" className="flex flex-col gap-1 rounded-control bg-recessed px-3.5 py-3">
            <Eyebrow>{LESSON_END.upNext}</Eyebrow>
            <p className="text-body font-medium text-ink">{next.title}</p>
          </div>
        )}
      </Part>
      <Foot quiet={quiet}>
        {sitting || !next ? (
          <Button variant="primary" autoFocus onClick={() => void study.next()}>
            {sitting ? "Next" : LESSON_END.done}
          </Button>
        ) : (
          <Button
            variant="primary"
            autoFocus
            onClick={() => ws.navigation.go({ page: "idea", space: session.space, idea: next.idea })}
          >
            {LESSON_END.continue}
          </Button>
        )}
        {step.practise && (
          <Button variant="secondary" onClick={() => void study.practice.start()}>
            {LESSON_END.practise}
          </Button>
        )}
        {sitting && <Leave />}
      </Foot>
    </StepCard>
  );
}
