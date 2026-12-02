/**
 * Self-marking: after sending, the learner's own answer and a good one sit
 * side by side, and under them each key point with the must-haves the answer
 * should have included. Nothing is ticked at the start: the learner compares
 * and decides. Each point says in words the mark its ticks work out to; a
 * "Change" link opens the four marks for that point alone.
 *
 * It only presents. The ticks and chosen marks are the host's (`value`,
 * `onChange`); the marks and the learner's grade come from the core
 * (`selfMarks`, `selfGrade`), so this draws no rule. `onDone` gives the grade
 * once every point has a mark (always, when each point has something to tick).
 *
 * It draws the parts of a step card: the head with what to do, the two answers
 * side by side (ruled down the middle), one ruled row per point, and the foot
 * with Save and the host's way out.
 */
import {
  MARK_WORDS,
  MARKS,
  selfGrade,
  selfMarks,
  type Grade,
  type KeyPointId,
  type Mark,
  type MustHaveId,
} from "../../core";
import { useState, type ReactNode } from "react";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { Segmented } from "../components/Controls";
import { Eyebrow, Foot, Part } from "../components/StepCard";
import { Prose } from "../content/prose/Prose";
import { fenced } from "../content/prose/fence";
import { ACTIVITIES, markResult, SELF_MARK } from "../app/words";

export interface SelfMarkPoint {
  id: KeyPointId;
  text: string;
  mustHaves: { id: MustHaveId; text: string }[];
}
export interface SelfMarkValue {
  ticked: MustHaveId[];
  /** Marks the learner chose over the proposals. */
  chosen: Partial<Record<KeyPointId, Mark>>;
}

const CHOICES = MARKS.map((m) => ({ id: m, label: MARK_WORDS[m] }));

export function SelfMark({
  answer,
  reference,
  language,
  points,
  value,
  onChange,
  onDone,
  rules,
  note,
  leave,
  quiet,
}: {
  /** What the learner sent, shown beside the good answer. */ answer: string | null;
  reference: string | null;
  /** Set when the answer is code: both answers are drawn as highlighted code. */ language?: string;
  points: readonly SelfMarkPoint[];
  value: SelfMarkValue;
  onChange(value: SelfMarkValue): void;
  onDone(grade: Grade): void;
  rules: { selfMark: { mostly: number } };
  /** The head's note (the practice note). */ note?: ReactNode;
  /** The way out, at the foot. */ leave?: ReactNode;
  /**
   * More quiet words at the foot's right, before the grader's (a line that more questions are being written).
   */
  quiet?: ReactNode;
}) {
  const [changing, setChanging] = useState<ReadonlySet<KeyPointId>>(new Set());
  const marks = selfMarks(points, value.ticked, value.chosen, rules);
  const grade = selfGrade(points, value.ticked, value.chosen, rules);
  const toggle = (id: MustHaveId) => {
    const point = points.find((p) => p.mustHaves.some((m) => m.id === id));
    if (!point) return;
    const ticked = value.ticked.includes(id) ? value.ticked.filter((t) => t !== id) : [...value.ticked, id];
    // Ticking again takes back a choice made over the old proposal: the new ticks propose afresh.
    const chosen = { ...value.chosen };
    delete chosen[point.id];
    onChange({ ticked, chosen });
  };
  return (
    <section data-testid="self-mark" aria-label={ACTIVITIES.selfMark.title} className="divide-y divide-line">
      <Part>
        <ActivityHeader kind="selfMark" note={note} />
        <p className="text-small text-soft">{SELF_MARK.instruction}</p>
      </Part>
      {(answer !== null || reference) && (
        <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
          {answer !== null && (
            <div data-testid="self-mark-yours" className="flex flex-col gap-1.5 bg-recessed px-5 py-4">
              <Eyebrow>{SELF_MARK.yours}</Eyebrow>
              {language !== undefined ? (
                <Prose text={fenced(answer, language)} />
              ) : (
                <p className="whitespace-pre-wrap text-body text-ink">{answer}</p>
              )}
            </div>
          )}
          {reference && (
            <div data-testid="self-mark-good" className="flex flex-col gap-1.5 px-5 py-4">
              <Eyebrow>{SELF_MARK.good}</Eyebrow>
              {language !== undefined ? (
                <Prose text={fenced(reference, language)} />
              ) : (
                <p className="text-body text-ink">{reference}</p>
              )}
            </div>
          )}
        </div>
      )}
      {points.map((p, i) => {
        const m = marks[i];
        if (!m) return null;
        // A point with nothing to tick has no proposal: the learner chooses, so the choices are open.
        const open = changing.has(p.id) || m.mark === null;
        return (
          <fieldset
            key={p.id}
            aria-labelledby={`point-${p.id}`}
            className="flex flex-col gap-2 px-5 py-4"
            data-testid="self-mark-point"
          >
            <div className="flex flex-wrap items-center gap-2">
              <p id={`point-${p.id}`} className="text-body font-medium text-ink">
                {p.text}
              </p>
              <span className="ml-auto flex items-center gap-2">
                {m.mark && (
                  <span data-testid="self-mark-result" className="text-small font-medium text-ink">
                    {markResult(MARK_WORDS[m.mark])}
                  </span>
                )}
                {!open && (
                  <button
                    type="button"
                    className="rounded-chip px-1 text-small text-faint underline hover:text-ink"
                    onClick={() => setChanging(new Set(changing).add(p.id))}
                  >
                    {SELF_MARK.change}
                  </button>
                )}
              </span>
            </div>
            {p.mustHaves.map((h, j) => (
              <label key={h.id} className="flex cursor-pointer items-start gap-2 text-body text-soft">
                <input
                  type="checkbox"
                  autoFocus={i === 0 && j === 0}
                  className="mt-1 accent-sage"
                  checked={value.ticked.includes(h.id)}
                  onChange={() => toggle(h.id)}
                />
                {h.text}
              </label>
            ))}
            {open && (
              <div>
                <Segmented
                  label={`Mark for ${p.text}`}
                  value={m.mark}
                  choices={CHOICES}
                  onChange={(mark) => onChange({ ...value, chosen: { ...value.chosen, [p.id]: mark } })}
                />
              </div>
            )}
          </fieldset>
        );
      })}
      <Foot
        quiet={
          <>
            {quiet}
            <span className="max-w-80 text-right text-small text-faint">{SELF_MARK.grader}</span>
          </>
        }
      >
        <Button variant="primary" disabled={!grade} onClick={() => grade && onDone(grade)}>
          {SELF_MARK.save}
        </Button>
        {leave}
      </Foot>
    </section>
  );
}
