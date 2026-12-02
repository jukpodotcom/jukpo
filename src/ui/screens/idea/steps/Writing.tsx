/**
 * The "writing" step: the end of what is written, while the learner reads the lesson as it comes. Before the opening
 * (the two stages, what the model is doing), the next card (in the card's own place, said calmly; it appears on its
 * own), or, past the last card, the questions. Or the lesson could not be written: why, Try again, and what was read
 * kept on screen.
 */
import type { IdeaSession } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import * as Marks from "../../../components/Marks";
import { Eyebrow, Foot, Part, StepCard } from "../../../components/StepCard";
import { ThinkingNotes } from "../../../components/ThinkingNotes";
import { WAITING } from "../../../app/words";
import { Prose } from "../../../content/prose/Prose";
import { Leave, useWaysOut, Waiting, type StepOf } from "./parts";

/** What the learner has read of a lesson still being written, tucked away, to look back at while they wait. */
function ReadSoFar({ read }: { read: readonly string[] }) {
  if (read.length === 0) return null;
  return (
    <Part>
      <details data-testid="read-so-far" className="text-small">
        <summary className="cursor-pointer select-none text-soft">{WAITING.writing.readSoFar}</summary>
        <div className="mt-3 flex flex-col gap-4 text-body">
          {read.map((t, i) => (
            <Prose key={i} text={t} />
          ))}
        </div>
      </details>
    </Part>
  );
}

/** `of`: about how many cards the lesson will have, once known. */
export function Writing({
  step,
  lesson: l,
  of,
}: {
  step: StepOf<"writing">;
  lesson: IdeaSession["lesson"];
  of: number | undefined;
}) {
  const { study } = useWorkspace();
  const onBack = useWaysOut().toSpace;
  if (l?.phase === "failed")
    return (
      <StepCard label="The lesson could not be written" testId="lesson-error" role="alert">
        <Part>
          <Eyebrow>Something went wrong</Eyebrow>
          <p className="text-body text-danger">{l.error?.message}</p>
        </Part>
        <ReadSoFar read={step.read} />
        <Foot>
          <Button onClick={() => void study.lesson.continue()}>Try again</Button>
          <Button variant="quiet" onClick={onBack}>
            Back to Space
          </Button>
        </Foot>
      </StepCard>
    );
  const w = step.waiting;
  if (w.for === "card") {
    return (
      <StepCard label={WAITING.writing.nextCard(w.index + 1)} testId="lesson-next" state="draft">
        <Part>
          <ActivityHeader
            kind="lessonCard"
            detail={of ? `card ${w.index + 1} of about ${of}` : `card ${w.index + 1}`}
          />
          {/* The thinking status joins the wait here, where the learner is looking. */}
          <Waiting
            key={w.index}
            what={WAITING.writing.nextCard(w.index + 1, WAITING.writing.modelDoing(l?.status ?? null))}
            hint={WAITING.writing.nextCardHint}
            clock
          />
          <ThinkingNotes thoughts={l?.status?.thoughts} />
        </Part>
        <ReadSoFar read={step.read} />
        <Foot>
          <Button variant="secondary" onClick={onBack}>
            Back to Space
          </Button>
          <Leave />
        </Foot>
      </StepCard>
    );
  }
  if (w.for === "questions")
    return (
      <StepCard label={WAITING.writing.questionsWait} testId="questions-waiting">
        <Part>
          <ActivityHeader kind="explain" />
          <Waiting
            what={[WAITING.writing.questionsWait, WAITING.writing.modelDoing(l?.status ?? null)]
              .filter(Boolean)
              .join(" · ")}
            hint={WAITING.writing.questionsHint}
            clock
          />
        </Part>
        <ReadSoFar read={step.read} />
        <Foot>
          <Button variant="secondary" onClick={onBack}>
            Back to Space
          </Button>
          <Leave />
        </Foot>
      </StepCard>
    );
  // Before the opening: what the model is doing, then how many cards have come.
  const stage = !l || l.step === "lesson" ? 0 : 1;
  const doing = WAITING.writing.modelDoing(l?.status ?? null);
  const noteText = stage === 0 ? (doing ?? WAITING.writing.cardsSoFar(0, 0)) : doing;
  return (
    <StepCard label={WAITING.writing.title} testId="lesson-writing">
      <Part>
        <h2 className="text-heading font-semibold text-ink">{WAITING.writing.title}</h2>
        <Marks.Steps
          labels={WAITING.writing.steps}
          step={stage}
          note={noteText === null ? undefined : { at: stage, text: noteText }}
          className="text-body"
        />
        <div role="status" className="flex flex-col gap-1 text-small text-soft">
          <p>{stage === 0 ? WAITING.writing.lesson : WAITING.writing.questions}</p>
          <p className="text-faint">{WAITING.writing.meanwhile}</p>
        </div>
        <ThinkingNotes thoughts={l?.status?.thoughts} />
      </Part>
      <Foot>
        <Button variant="secondary" onClick={onBack}>
          Back to Space
        </Button>
      </Foot>
    </StepCard>
  );
}
