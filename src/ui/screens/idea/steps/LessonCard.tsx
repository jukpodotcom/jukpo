/**
 * The "card" step: one card of the lesson, with its quick check if it has one, the first guess tucked above it, and
 * Next. A card of a lesson still being written shows its text plainly (no highlights, no reports: it has no id yet);
 * a card read while it was written, with no check then, comes back as the check it owes, the card folded away if it
 * reads as it did. Where Next goes is the core's (`then`): the next card, a check owed, or the end.
 */
import type { ReactNode } from "react";
import type { IdeaSession, IdeaView, Study } from "../../../../core";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { AskView } from "../../../learn/AskView";
import { Objections } from "../../../learn/Objections";
import { GUESS, WAITING } from "../../../app/words";
import { Prose } from "../../../content/prose/Prose";
import { Highlightable } from "../Highlights";
import { GuessText, Hint, marksOn, type StepOf } from "./parts";

export function LessonCard({ step, guess, problem, hint, rules, highlights, study, leave }: { step: StepOf<"card">; guess: string; problem: string | null; hint: IdeaSession["hint"]; rules: IdeaSession["rules"]; highlights: IdeaView["highlights"]; study: Study; leave: ReactNode }) {
  const nextWords = step.then === "card" ? "Next card" : step.then === "check" ? WAITING.writing.toChecks(step.owed !== null) : step.draft ? WAITING.writing.doneReading : "Explain it";
  const nextCard = <Button variant="primary" autoFocus onClick={() => void study.next()}>{nextWords}</Button>;
  const reportCard = step.draft ? undefined : <Objections objections={[{ what: "error", label: "Report an error in this card", onSend: (note) => void study.report("error", "card", note) }]} />;
  const of = step.about ? `about ${step.of}` : `${step.of}`;
  const text = step.id && step.file ? <Highlightable study={study} card={step.id} text={step.text} highlights={marksOn(highlights, step.file, step.id)} /> : <Prose text={step.text} />;
  return (
    <>
    {guess.trim() && (
      <details data-testid="guess-strip" className="rounded-control border border-line bg-card px-3 py-2 text-small">
        <summary className="cursor-pointer select-none text-faint">{GUESS.label}</summary>
        <div className="mt-1.5 overflow-hidden rounded-control border border-line"><GuessText guess={guess} problem={problem} label={GUESS.label} testId="guess-strip-text" /></div>
      </details>
    )}
    <StepCard label={step.owed ? `Card ${step.index + 1} of ${of} · quick check` : `Card ${step.index + 1} of ${of}`} testId="lesson-card" state={step.draft ? "draft" : step.owed ? "owed" : undefined}>
      <Part>
        {step.owed ? (
          <>
            {/* Read while it was written, with no check then: the check now, the card tucked away if it reads as it did. */}
            <ActivityHeader kind="lessonCard" detail={`card ${step.index + 1} of ${step.of}`} />
            {step.owed === "folded" ? (
              <details data-testid="owed-card" className="text-small">
                <summary className="cursor-pointer select-none text-soft">{WAITING.writing.owedCard(step.index + 1)}</summary>
                <div className="mt-3 text-body">{text}</div>
              </details>
            ) : (
              text
            )}
          </>
        ) : (
          <>
            <ActivityHeader kind="lessonCard" detail={`card ${step.index + 1} of ${of}`} />
            {text}
            <Hint mode={hint} />
          </>
        )}
      </Part>
      {step.ask ? (
        <AskView ask={step.ask} study={study} rules={rules} showTag={false} activity="quickCheck" next={nextCard} leave={leave} quiet={reportCard} />
      ) : (
        <Foot quiet={reportCard}>{nextCard}{leave}</Foot>
      )}
    </StepCard>
    </>
  );
}
