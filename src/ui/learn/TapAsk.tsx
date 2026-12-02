/**
 * A tap question as the parts of a step card, before and after the answer:
 * - the head: the activity's title, and once answered its verdict ("Right",
 *   "Not quite"), with the host's note (whether it counts) at the right;
 * - the question: the prompt and the options, which once answered carry their
 *   own marks (see `Option`), and the "Mostly guessing" tick while asking;
 * - a single choice that asks no reason is answered by the pick itself: no
 *   Submit; its tick comes before the options, so it can be set first, and the
 *   way on is in the foot from the start, not live until the pick (it never
 *   moves), and while an option is marked by the arrow keys and nothing is answered a line says Enter or Space
 *   sends it. Every other shape keeps its Submit;
 * - `after`: what the host adds under it ("That's what counts for today");
 * - the foot: Submit while asking, then the host's way on; the quiet "This
 *   wasn't taught · Report an error" at the right once answered.
 *
 * It only presents: the answer so far, the result and every handler are the
 * host's. Nothing about the answer is said twice: the verdict is in the head,
 * the right answer and the misconception are on the options.
 */
import { useEffect, useRef, type ReactNode } from "react";
import {
  answerOf,
  numberedDiagram,
  type DraftAnswer,
  type TapLayout,
  type TapQuestion,
  type TapResult,
} from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { TextInput } from "../components/Controls";
import { Verdict } from "../components/Marks";
import { Foot, Part } from "../components/StepCard";
import { ANSWERED, type ActivityKind } from "../app/words";
import { Objections } from "./Objections";
import { TapChoose } from "./TapChoose";
import { TapGuessing } from "./TapGuessing";
import { TapMatch } from "./TapMatch";
import { TapOrder } from "./TapOrder";
import { TapSort } from "./TapSort";
import { TapSpot } from "./TapSpot";
import { Prose } from "../content/prose/Prose";
import { fenced } from "../content/prose/fence";

/** The longest line of why a learner may give with a pick. */
const REASON_MAX = 200;

const SHAPES = { choose: TapChoose, spot: TapSpot, order: TapOrder, match: TapMatch, sort: TapSort, label: TapMatch };

export interface StepHead {
  /** Null: no title (a card's check, under the card). */
  kind: ActivityKind | null;
  /** After the title: "1 of 2". */
  detail?: string;
  /** The muted note at the head's right (the practice note). */
  note?: ReactNode;
  /** A line under the head, before the question (what was said before, "In a new form"). */
  context?: ReactNode;
}

/**
 * The quiet actions of an answered question, in one row: the two ways to say the question was wrong, and any the host
 * adds.
 */
export function QuietActions({
  onNotTaught,
  onReport,
  more,
}: {
  onNotTaught?(note: string): void;
  onReport?(note: string): void;
  more?: ReactNode;
}) {
  if (!onNotTaught && !onReport && !more) return null;
  return (
    <Objections
      objections={[
        ...(onNotTaught ? [{ what: "notTaught" as const, label: ANSWERED.notTaught, onSend: onNotTaught }] : []),
        ...(onReport ? [{ what: "error" as const, label: ANSWERED.report, onSend: onReport }] : []),
      ]}
      more={more}
    />
  );
}

export function TapAsk({
  question,
  layout,
  value,
  onChange,
  reason = "",
  onReason,
  result,
  guessing,
  onGuessing,
  onSubmit,
  head,
  after,
  next,
  leave,
  quiet,
  onNotTaught,
  onReport,
}: {
  question: TapQuestion;
  layout: TapLayout;
  value: DraftAnswer;
  onChange(value: DraftAnswer): void;
  /** For a choice that asks for a reason: the line so far, and where it goes. */
  reason?: string;
  onReason?(text: string): void;
  result: TapResult | null;
  guessing: boolean;
  onGuessing(guessing: boolean): void;
  /** Submit, or a pick that is the answer (`value` given: the pick itself). */
  onSubmit(value?: DraftAnswer): void;
  head: StepHead;
  /** Under the question once answered. */
  after?: ReactNode;
  /** The way on, once answered (the primary). */
  next?: ReactNode;
  /** The way out, always. */
  leave?: ReactNode;
  /** More quiet actions, always at the foot's right. */
  quiet?: ReactNode;
  onNotTaught?(note: string): void;
  onReport?(note: string): void;
}) {
  const Shape = SHAPES[question.shape];
  const asksReason = question.reason !== undefined;
  const ready = answerOf(value) !== null && (!asksReason || reason.trim() !== "");
  // A single choice with no reason asked: picking is answering.
  const picks = question.shape === "choose" && !asksReason;
  // Picked: the focus goes on to the way on, which was there all along but not live.
  const way = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (picks && result) way.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [picks, result]);
  return (
    <>
      <Part>
        <ActivityHeader
          kind={head.kind}
          detail={head.detail}
          note={head.note}
          status={
            result && (
              <Verdict tone={result.right ? "right" : "wrong"}>
                {result.right ? ANSWERED.right : ANSWERED.wrong}
              </Verdict>
            )
          }
        />
        {head.context}
        <div className="font-medium text-ink">
          <Prose text={question.prompt} />
        </div>
        {question.diagram && (
          <div data-testid="label-diagram">
            <Prose text={fenced(numberedDiagram(question.diagram), "mermaid")} />
            {/* The picture has no text of its own to a screen reader: its source, with the blanks numbered, says where
            each blank sits. */}
            <p className="sr-only">{ANSWERED.diagramSource(numberedDiagram(question.diagram))}</p>
          </div>
        )}
        {picks && !result && <TapGuessing checked={guessing} onChange={onGuessing} />}
        <Shape
          question={question}
          layout={layout}
          value={result ? result.given : value}
          onChange={onChange}
          result={result}
          {...(picks
            ? {
                onPick: (v: DraftAnswer) => {
                  onChange(v);
                  onSubmit(v);
                },
              }
            : {})}
        />
        {/* The arrow keys mark an option without answering it; there is no Submit to find, so say what sends it. */}
        {picks && !result && answerOf(value) !== null && (
          <p data-testid="pick-hint" className="text-small text-faint">
            {ANSWERED.pickHint}
          </p>
        )}
        {asksReason && !result && (
          <label className="flex flex-col gap-1.5">
            <span className="text-small text-faint">{ANSWERED.whyPrompt}</span>
            <TextInput
              aria-label={ANSWERED.whyLabel}
              maxLength={REASON_MAX}
              value={reason}
              onChange={(e) => onReason?.(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && ready) onSubmit();
              }}
            />
          </label>
        )}
        {!result && !picks && <TapGuessing checked={guessing} onChange={onGuessing} />}
      </Part>
      {result && after && <Part>{after}</Part>}
      <Foot quiet={result ? <QuietActions onNotTaught={onNotTaught} onReport={onReport} more={quiet} /> : quiet}>
        {!result && !picks && (
          <Button variant="primary" disabled={!ready} onClick={() => onSubmit()}>
            Submit answer
          </Button>
        )}
        {/* A pick's way on is there from the start, not live until the pick. */}
        {(result || picks) && next && (
          <fieldset ref={way} disabled={!result} className="contents">
            {next}
          </fieldset>
        )}
        {leave}
      </Foot>
    </>
  );
}
