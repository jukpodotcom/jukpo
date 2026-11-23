/**
 * One question on the idea page: its tag, the question as the tap or typed
 * components draw it, the self-marking, and what the answer earned. It keeps
 * only what no one else needs (the tap in progress, the ticks); every rule is
 * the study session's, which hands in the stage and the feedback.
 */
import { useState } from "react";
import { answerOf, startingAnswer, type Ask, type DraftAnswer, type IdeaSession, type Study } from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { SelfMark, type SelfMarkValue } from "../learn/SelfMark";
import { TapChoose } from "../learn/TapChoose";
import { TapFeedback } from "../learn/TapFeedback";
import { TapGuessing } from "../learn/TapGuessing";
import { TapMatch } from "../learn/TapMatch";
import { TapOrder } from "../learn/TapOrder";
import { TapSpot } from "../learn/TapSpot";
import { TypedFeedback } from "../learn/TypedFeedback";
import { TypedQuestion } from "../learn/TypedQuestion";
import { practiceTag } from "./tag";
import type { ActivityKind } from "../words";

const SHAPES = { choose: TapChoose, spot: TapSpot, order: TapOrder, match: TapMatch };

export function AskView({ ask, study, rules, showTag, activity }: { ask: Ask; study: Study; rules: IdeaSession["rules"]; showTag: boolean; /** The header over the question, or `null` when the step has already drawn one. Self-marking and feedback draw their own. */ activity: ActivityKind | null }) {
  // Keyed by question: the next question starts fresh.
  return <Body key={ask.question.id} ask={ask} study={study} rules={rules} showTag={showTag} activity={activity} />;
}

function Body({ ask, study, rules, showTag, activity }: { ask: Ask; study: Study; rules: IdeaSession["rules"]; showTag: boolean; activity: ActivityKind | null }) {
  const q = ask.question;
  const [value, setValue] = useState<DraftAnswer>(() => (ask.layout ? startingAnswer(ask.layout) : []));
  const [guessing, setGuessing] = useState(false);
  const [marks, setMarks] = useState<SelfMarkValue>({ ticked: [], chosen: {} });
  const tag = showTag && ask.stage !== "answered" ? practiceTag(ask.tag) : null;
  const afterTag = showTag && ask.stage === "answered" && ask.counted && !ask.counted.counts ? practiceTag({ ...ask.tag, counts: false, why: ask.counted.why }) : null;

  return (
    <section aria-label="Question" data-testid="ask" className="flex flex-col gap-4">
      {activity && (q.form === "tap" || ask.stage === "asking") && <ActivityHeader kind={activity} />}
      {(tag ?? afterTag) && <p data-testid="practice-tag" className="text-small text-faint">{tag ?? afterTag}</p>}

      {q.form === "tap" && ask.layout && (() => {
        const Shape = SHAPES[q.shape];
        return (
          <div className="flex flex-col gap-3">
            <p className="text-body text-ink">{q.prompt}</p>
            <Shape question={q} layout={ask.layout} value={value} onChange={setValue} disabled={ask.stage !== "asking"} />
            {ask.stage === "asking" && (
              <div className="flex items-center justify-between gap-3">
                <TapGuessing checked={guessing} onChange={setGuessing} />
                <Button variant="primary" disabled={answerOf(value) === null} onClick={() => void study.answerTap(answerOf(value) ?? [], guessing)}>Submit answer</Button>
              </div>
            )}
            {ask.tap && <TapFeedback question={q} result={ask.tap} onNotTaught={() => void study.report("notTaught", "question")} onReport={() => void study.report("error", "question")} />}
          </div>
        );
      })()}

      {q.form === "typed" && ask.stage === "asking" && (
        <TypedQuestion prompt={q.prompt} maxLength={rules.answerMaxChars} value={ask.draft} onChange={(t) => study.draft(t)} onSubmit={(a) => void study.sendTyped(a.text, a.guessing)} />
      )}
      {q.form === "typed" && ask.stage === "marking" && (
        <SelfMark answer={ask.sent} reference={q.reference} points={ask.markPoints} value={marks} onChange={setMarks} onDone={(g) => void study.marked(g)} rules={rules} />
      )}
      {q.form === "typed" && ask.stage === "answered" && ask.typed && (
        <TypedFeedback points={ask.typed} summary={ask.summary} reading={ask.reading} onDispute={(k) => void study.dispute(k)} onNotTaught={() => void study.report("notTaught", "question")} onReport={() => void study.report("error", "question")} />
      )}

      {ask.stage === "answered" && showTag && ask.counted && !ask.counted.counts && <p data-testid="practice-note" className="text-small text-faint">Practice: this one doesn't change the idea's level.</p>}
      {ask.stage === "answered" && ask.thatsToday && <p data-testid="thats-today" className="text-body text-soft">That's what counts for today. More is practice.</p>}
    </section>
  );
}
