/**
 * The "card" step: one card of the lesson, topped (the first card) by a hook or worked example the lesson opens with,
 * then its checks, none to two, asked in order under it (each answered one stays above the next), the first guess
 * pinned above the card (the check being asked says whether it counts, once; an answered check carries no reports: the
 * session reports on the check being asked, so only that one does), and Next, always in the foot: live once the check
 * on screen is answered, at once with none.
 * The card starts with its own text (its heading is its title): "Lesson · 1 of 3" is said once, by the idea's head
 * line.
 * A card of a lesson still being written shows its text plainly (no highlights, no reports: it has no id yet); while
 * only its opener is written, the opener alone, the card's text said to be coming. A card read while it was written,
 * with no check then, comes back as the check it owes, the card folded away if it reads as it did. Where Next goes is
 * the core's (`more`, then `then`): the card's next check, the next card, a check owed, or the end.
 */
import type { IdeaSession, IdeaView } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView, reportsOf } from "../../../learn/AskView";
import { Objections } from "../../../learn/Objections";
import { OPENER_ACTIVITY, WAITING, WHERE } from "../../../app/words";
import { Prose } from "../../../content/prose/Prose";
import { Highlightable } from "../Highlights";
import { Hint, Leave, marksOn, PinnedGuess, Waiting, type StepOf } from "./parts";

export function LessonCard({
  step,
  guess,
  hint,
  rules,
  highlights,
}: {
  step: StepOf<"card">;
  guess: string;
  hint: IdeaSession["hint"];
  rules: IdeaSession["rules"];
  highlights: IdeaView["highlights"];
}) {
  const { study } = useWorkspace();
  const checking = step.ask !== null && step.ask.stage === "answered" && step.more > 0;
  const nextWords = checking
    ? "Next question"
    : step.then === "card"
      ? "Next card"
      : step.then === "check"
        ? WAITING.writing.toChecks(step.owed !== null)
        : step.draft
          ? WAITING.writing.doneReading
          : "Explain it";
  const ready = !step.coming && (step.ask === null || step.ask.stage === "answered");
  const nextCard = (
    <Button variant="primary" autoFocus={ready} disabled={!ready} onClick={() => void study.next()}>
      {nextWords}
    </Button>
  );
  const reportCard = step.draft ? undefined : (
    <Objections
      objections={[
        {
          what: "error",
          label: "Report an error in this card",
          onSend: (note) => void study.objections.report("error", "card", note),
        },
      ]}
    />
  );
  const where = WHERE.card(step.index + 1, step.of, step.about);
  const text = step.coming ? null : step.id && step.lesson ? (
    <Highlightable
      study={study}
      card={step.id}
      n={step.index + 1}
      text={step.text}
      highlights={marksOn(highlights, step.lesson, step.id)}
    />
  ) : (
    <Prose text={step.text} />
  );
  return (
    <>
      <PinnedGuess guess={guess} />
      <StepCard
        label={step.owed ? `${where} · check` : where}
        testId="lesson-card"
        state={step.draft ? "draft" : step.owed ? "owed" : undefined}
      >
        <Part>
          {step.owed ? (
            <>
              {/* Read while it was written, with no check then: the check now, the card tucked away if
                 it reads as it did. */}
              {step.owed === "folded" ? (
                <details data-testid="owed-card" className="text-small">
                  <summary className="cursor-pointer select-none text-soft">
                    {WAITING.writing.owedCard(step.index + 1)}
                  </summary>
                  <div className="mt-3 text-body">{text}</div>
                </details>
              ) : (
                text
              )}
            </>
          ) : (
            <>
              {step.opener ? (
                <div data-testid="card-opener" className="flex flex-col gap-2">
                  <ActivityHeader kind={OPENER_ACTIVITY[step.opener.kind]} />
                  <Prose text={step.opener.text} />
                </div>
              ) : null}
              {step.coming ? <Waiting what={WAITING.writing.nextCard(1)} hint={WAITING.writing.nextCardHint} /> : text}
              <Hint mode={hint} />
            </>
          )}
        </Part>
        {step.answered.map((a) => (
          <AskView key={a.question.id} ask={a} rules={rules} head={{ activity: null, tag: false }} />
        ))}
        {step.ask ? (
          <AskView
            ask={step.ask}
            rules={rules}
            head={{ activity: null, tag: true }}
            actions={{ reports: reportsOf(study), next: nextCard, leave: <Leave />, quiet: reportCard }}
          />
        ) : (
          <Foot quiet={reportCard}>
            {nextCard}
            <Leave />
          </Foot>
        )}
      </StepCard>
    </>
  );
}
