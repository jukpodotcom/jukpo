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
 */
import { MARK_WORDS, selfGrade, selfMarks, type Grade, type KeyPointId, type Mark, type MustHaveId } from "../../core";
import { useState } from "react";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { Segmented } from "../components/Controls";
import { ACTIVITIES, markResult, SELF_MARK } from "../words";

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

const MARKS: readonly Mark[] = ["gotIt", "mostly", "partly", "notYet"];
const CHOICES = MARKS.map((m) => ({ id: m, label: MARK_WORDS[m] }));

export function SelfMark({ answer, reference, points, value, onChange, onDone, rules }: { /** What the learner sent, shown beside the good answer. */ answer: string | null; reference: string | null; points: readonly SelfMarkPoint[]; value: SelfMarkValue; onChange(value: SelfMarkValue): void; onDone(grade: Grade): void; rules: { selfMark: { mostly: number } } }) {
  const [changing, setChanging] = useState<ReadonlySet<KeyPointId>>(new Set());
  const marks = selfMarks(points, value.ticked, value.chosen, rules);
  const grade = selfGrade(points, value.ticked, value.chosen, rules);
  const toggle = (id: MustHaveId) => {
    const point = points.find((p) => p.mustHaves.some((m) => m.id === id))!;
    const ticked = value.ticked.includes(id) ? value.ticked.filter((t) => t !== id) : [...value.ticked, id];
    // Ticking again takes back a choice made over the old proposal: the new ticks propose afresh.
    const chosen = { ...value.chosen };
    delete chosen[point.id];
    onChange({ ticked, chosen });
  };
  return (
    <section data-testid="self-mark" aria-label={ACTIVITIES.selfMark.title} className="flex flex-col gap-4">
      <div>
        <ActivityHeader kind="selfMark" />
        <p className="text-small text-soft">{SELF_MARK.instruction}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {answer !== null && (
          <div data-testid="self-mark-yours" className="rounded-panel border border-line bg-card p-3">
            <p className="mb-1 text-eyebrow font-semibold uppercase tracking-wide text-faint">{SELF_MARK.yours}</p>
            <p className="whitespace-pre-wrap text-body text-ink">{answer}</p>
          </div>
        )}
        {reference && (
          <div data-testid="self-mark-good" className="rounded-panel border border-line bg-card p-3">
            <p className="mb-1 text-eyebrow font-semibold uppercase tracking-wide text-faint">{SELF_MARK.good}</p>
            <p className="text-body text-ink">{reference}</p>
          </div>
        )}
      </div>
      {points.map((p, i) => {
        const m = marks[i]!;
        // A point with nothing to tick has no proposal: the learner chooses, so the choices are open.
        const open = changing.has(p.id) || m.mark === null;
        return (
          <fieldset key={p.id} className="flex flex-col gap-2" data-testid="self-mark-point">
            <legend className="mb-1 text-body font-medium text-ink">{p.text}</legend>
            {p.mustHaves.map((h, j) => (
              <label key={h.id} className="flex items-start gap-2 text-body text-soft">
                <input type="checkbox" autoFocus={i === 0 && j === 0} className="mt-1 accent-sage" checked={value.ticked.includes(h.id)} onChange={() => toggle(h.id)} />
                {h.text}
              </label>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              {m.mark && <span data-testid="self-mark-result" className="text-body font-medium text-ink">{markResult(MARK_WORDS[m.mark])}</span>}
              {!open && (
                <button type="button" className="text-small text-faint underline hover:text-ink" onClick={() => setChanging(new Set(changing).add(p.id))}>{SELF_MARK.change}</button>
              )}
              {open && <Segmented label={`Mark for ${p.text}`} value={m.mark ?? ("" as Mark)} choices={CHOICES} onChange={(mark) => onChange({ ...value, chosen: { ...value.chosen, [p.id]: mark } })} />}
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-col gap-2">
        <div>
          <Button variant="primary" disabled={!grade} onClick={() => grade && onDone(grade)}>{SELF_MARK.save}</Button>
        </div>
        <p className="text-small text-faint">{SELF_MARK.grader}</p>
      </div>
    </section>
  );
}
