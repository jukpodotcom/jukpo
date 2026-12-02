/**
 * The "reading" step: the lesson read through, the opener set apart as a quiet lead and each card a section of its
 * own. After reading, the way on is practice (when the lesson is done); going back to the idea is the quiet choice.
 */
import type { IdeaSession, IdeaView } from "../../../../core";
import { useWorkspace } from "../../../app/workspace";
import { ActivityHeader } from "../../../components/ActivityHeader";
import { Button } from "../../../components/Button";
import { Foot, Part, StepCard } from "../../../components/StepCard";
import { Objections } from "../../../learn/Objections";
import { Prose } from "../../../content/prose/Prose";
import { askable } from "../../../content/selection";
import { Highlightable } from "../Highlights";
import { Hint, marksOn, type StepOf } from "./parts";

export function Reading({
  step,
  hint,
  head,
  highlights,
}: {
  step: StepOf<"reading">;
  hint: IdeaSession["hint"];
  head: IdeaSession["head"];
  highlights: IdeaView["highlights"];
}) {
  const { study } = useWorkspace();
  return (
    <StepCard label="The lesson" testId="lesson-reading">
      <Part>
        <ActivityHeader kind="reading" />
        <Hint mode={hint} />
        {/* The opener is the way in, set apart as a quiet lead; each card is a section of its own,
           ruled off from the one before. */}
        <div data-testid="lesson-opener" {...askable()} className="max-w-[68ch] border-l-2 border-line pl-4">
          <Prose text={step.opener} lead />
        </div>
        {step.cards.map((c, i) => (
          <section
            key={c.id}
            aria-label={`Card ${i + 1} of ${step.cards.length}`}
            data-testid="lesson-section"
            className="mt-2 border-t border-line pt-5"
          >
            <Highlightable
              study={study}
              card={c.id}
              n={i + 1}
              text={c.text}
              highlights={marksOn(highlights, step.lesson, c.id)}
            />
          </section>
        ))}
      </Part>
      {/* After reading, the way on is practice (when the lesson is done); going back to the idea is the
         quiet choice. */}
      <Foot
        quiet={
          <Objections
            objections={[
              {
                what: "error",
                label: "Report an error in this lesson",
                onSend: (note) => void study.objections.report("error", "lesson", note),
              },
            ]}
          />
        }
      >
        {head?.practise ? (
          <>
            <Button variant="primary" autoFocus onClick={() => void study.practice.start()}>
              Practice
            </Button>
            <Button variant="quiet" onClick={() => void study.next()}>
              Back to this idea
            </Button>
          </>
        ) : (
          <Button variant="primary" autoFocus onClick={() => void study.next()}>
            Back to this idea
          </Button>
        )}
      </Foot>
    </StepCard>
  );
}
