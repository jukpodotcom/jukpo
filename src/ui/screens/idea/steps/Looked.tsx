/**
 * A past step looked at again from the plan rail (`session.look`), drawn in place of the step the learner is at,
 * which waits underneath as it was: the warm-up or a card to read again, or a question answered, shown with the
 * answer given and its feedback, read only, and "Try again", which asks it once more as practice. "Back to where
 * you were" is always the way on.
 */
import { useState } from "react";
import type { IdeaSession, IdeaView, Look } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Eyebrow, Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView, reportsOf } from "../../../learn/AskView";
import { OPENER_ACTIVITY, PLAN, WHERE } from "../../../app/words";
import { Prose } from "../../../content/prose/Prose";
import { Highlightable } from "../Highlights";
import { marksOn } from "./parts";

export function Looked({
  look,
  rules,
  highlights,
}: {
  look: Look;
  rules: IdeaSession["rules"];
  highlights: IdeaView["highlights"];
}) {
  const { study } = useWorkspace();
  // Each Try again is a showing of its own: the question starts fresh.
  const [tries, setTries] = useState(0);
  const back = (
    <Button variant="primary" autoFocus onClick={() => study.look.back()}>
      {PLAN.back}
    </Button>
  );
  const eyebrow = (
    <p data-testid="looking" className="text-small text-faint">
      {PLAN.looking}
    </p>
  );
  switch (look.kind) {
    case "opener":
      return (
        <StepCard label={PLAN.groups.warmUp} testId="looked-opener" state="looked">
          <Part>
            {eyebrow}
            <ActivityHeader kind={OPENER_ACTIVITY[look.opener.kind]} />
            <Prose text={look.opener.text} />
          </Part>
          <Foot>{back}</Foot>
        </StepCard>
      );
    case "card": {
      // The card's place is the step card's label, said once; the card starts with its own text, as on the page.
      return (
        <StepCard label={WHERE.card(look.index + 1, look.of, look.about)} testId="looked-card" state="looked">
          <Part>
            {eyebrow}
            {look.id && look.lesson ? (
              <Highlightable
                study={study}
                card={look.id}
                n={look.index + 1}
                text={look.text}
                highlights={marksOn(highlights, look.lesson, look.id)}
              />
            ) : (
              <Prose text={look.text} />
            )}
          </Part>
          <Foot>{back}</Foot>
        </StepCard>
      );
    }
    case "question": {
      const answered = look.answered;
      const again = look.again;
      const tryAgain = (
        <Button
          variant="secondary"
          onClick={() => {
            setTries((n) => n + 1);
            void study.look.again();
          }}
        >
          {PLAN.again}
        </Button>
      );
      const canAgain = again === null || again.stage === "answered";
      const typedWords =
        answered.question.form === "typed" && answered.sent ? (
          <Part recessed testId="looked-words">
            <Eyebrow>{again ? PLAN.firstAnswer : PLAN.yourAnswer}</Eyebrow>
            <p className="whitespace-pre-wrap text-small text-soft">{answered.sent}</p>
          </Part>
        ) : null;
      return (
        <StepCard label={PLAN.question(look.n, null)} testId="looked-question" state="looked">
          <Part>{eyebrow}</Part>
          {again ? (
            <>
              <details data-testid="looked-first" className="px-5 py-3 text-small">
                <summary className="cursor-pointer select-none text-faint">{PLAN.firstAnswer}</summary>
                <div className="mt-2 overflow-hidden rounded-control border border-line">
                  {typedWords}
                  {/* The first answer is a past one: the session reports on the question asked again
                     below it, so it carries no reports. */}
                  <AskView ask={answered} rules={rules} head={{ activity: "practice", tag: true }} />
                </div>
              </details>
              <Part>
                <p data-testid="again-note" className="text-small text-faint">
                  {PLAN.againNote}
                </p>
              </Part>
              <AskView
                key={tries}
                ask={again}
                rules={rules}
                head={{ activity: "practice", tag: true }}
                actions={{
                  reports: reportsOf(study),
                  next: back,
                  leave: canAgain ? (
                    tryAgain
                  ) : (
                    <Button variant="quiet" onClick={() => study.look.back()}>
                      {PLAN.back}
                    </Button>
                  ),
                }}
              />
            </>
          ) : (
            <>
              {typedWords}
              <AskView
                ask={answered}
                rules={rules}
                head={{ activity: "practice", tag: true }}
                actions={{ reports: reportsOf(study), next: back, leave: tryAgain }}
              />
            </>
          )}
        </StepCard>
      );
    }
  }
}
