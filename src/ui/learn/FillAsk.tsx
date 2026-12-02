/**
 * A fill question as the parts of a step card, before and after the answer: the
 * head (the kind's title, and once answered its verdict), the prompt with a box
 * where each gap stands (a cloze) or boxes after it (a number, a short answer),
 * the "Mostly guessing" tick, and the foot with Submit then the host's way on.
 *
 * It only presents: the entries so far come in and go out through `onChange`,
 * and what was right comes from the core (`FillResult`). A box says what it
 * wants in its name ("Gap 1", "Your answer"); a number's unit is read after the
 * box. Once answered each box shows what was typed (from the result), marked, and a wrong one says
 * what was accepted, in words next to the box, so nothing rests on colour alone.
 * Enter in a box submits.
 */
import { useId, type ReactNode } from "react";
import { promptParts, unreadableGaps, type FillQuestion, type FillResult } from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { Verdict, ToneIcon } from "../components/Marks";
import { Foot, Part } from "../components/StepCard";
import { Line, Prose } from "../content/prose/Prose";
import { ANSWERED } from "../app/words";
import { QuietActions, type StepHead } from "./TapAsk";
import { TapGuessing } from "./TapGuessing";

export function FillAsk({
  question,
  value,
  onChange,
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
  question: FillQuestion;
  /** One entry per gap, "" until typed. */
  value: readonly string[];
  onChange(value: string[]): void;
  result: FillResult | null;
  guessing: boolean;
  onGuessing(guessing: boolean): void;
  onSubmit(): void;
  head: StepHead;
  after?: ReactNode;
  next?: ReactNode;
  leave?: ReactNode;
  quiet?: ReactNode;
  onNotTaught?(note: string): void;
  onReport?(note: string): void;
}) {
  const form = useId();
  const unreadable = unreadableGaps(question, value);
  const ready = question.gaps.every((_, i) => (value[i] ?? "").trim() !== "") && unreadable.length === 0;
  const ids = useId();
  const parts = promptParts(question.prompt, question.gaps.length);
  const inline = parts.some((p) => typeof p !== "string");
  const set = (i: number, text: string) => onChange(question.gaps.map((_, j) => (j === i ? text : (value[j] ?? ""))));
  const box = (i: number) => {
    const gap = question.gaps[i];
    if (gap === undefined) return null;
    const mark = result?.gaps[i];
    const name = question.gaps.length === 1 ? "Your answer" : `Gap ${i + 1} of ${question.gaps.length}`;
    const noteId = `${ids}-note-${i}`;
    const unread = !mark && unreadable.includes(i);
    // Once graded a box shows what was entered, from the result: a question shown back has no entries of its own.
    const shown = mark ? mark.given : (value[i] ?? "");
    return (
      <span key={`gap-${i}`} className="mx-1 inline-flex flex-wrap items-center gap-x-2 align-middle">
        <input
          type="text"
          inputMode={gap.kind === "number" ? "decimal" : "text"}
          aria-label={name}
          aria-invalid={mark ? !mark.right : unread || undefined}
          aria-describedby={mark || unread ? noteId : undefined}
          autoComplete="off"
          spellCheck={false}
          value={shown}
          readOnly={!!result}
          maxLength={80}
          size={Math.max(8, Math.min(24, shown.length + 2))}
          onChange={(e) => set(i, e.target.value)}
          className={cx(
            "h-8 min-w-24 rounded-control border bg-input px-2.5 text-body text-ink outline-none focus:border-ring",
            !mark && "border-edge",
            mark?.right && "border-sage-ink",
            mark && !mark.right && "border-danger",
          )}
        />
        {gap.kind === "number" && gap.unit && (
          <span data-testid="fill-unit" className="text-body text-soft">
            {gap.unit}
          </span>
        )}
        {unread && gap.kind === "number" && (
          <span id={noteId} data-testid="fill-unreadable" className="text-small text-soft">
            {ANSWERED.fillUnreadable(gap.unit)}
          </span>
        )}
        {mark && (
          <span
            id={noteId}
            data-testid="fill-mark"
            className="inline-flex items-center gap-1 text-small"
            style={{ color: mark.right ? "var(--sage-ink)" : "var(--danger)" }}
          >
            <ToneIcon tone={mark.right ? "right" : "wrong"} className="size-3.5" />
            {mark.right ? ANSWERED.fillRight : ANSWERED.fillExpected(mark.expected)}
            <span className="sr-only">{mark.right ? ANSWERED.saidRight : ANSWERED.saidWrong}</span>
          </span>
        )}
      </span>
    );
  };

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
        <form
          id={form}
          data-testid="fill"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !result) onSubmit();
          }}
        >
          {inline ? (
            <p className="font-medium leading-10 text-ink">
              {parts.map((p, i) => (typeof p === "string" ? <Line key={i} text={p} /> : box(p.gap)))}
            </p>
          ) : (
            <>
              <div className="font-medium text-ink">
                <Prose text={question.prompt} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">{question.gaps.map((_, i) => box(i))}</div>
            </>
          )}
        </form>
        {!result && <TapGuessing checked={guessing} onChange={onGuessing} />}
      </Part>
      {result && after && <Part>{after}</Part>}
      <Foot quiet={result ? <QuietActions onNotTaught={onNotTaught} onReport={onReport} more={quiet} /> : quiet}>
        {!result && (
          <Button type="submit" form={form} variant="primary" disabled={!ready}>
            Submit answer
          </Button>
        )}
        {result && next}
        {leave}
      </Foot>
    </>
  );
}
