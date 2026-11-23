/**
 * Self-marking: after sending, the reference answer and the must-haves of each
 * key point appear at once. The learner ticks what their answer covered, each
 * point shows the mark those ticks propose, and the learner may change it.
 *
 * It only presents. The ticks and chosen marks are the host's (`value`,
 * `onChange`); the proposed marks and the learner's grade come from the core
 * (`selfMarks`, `selfGrade`), so this draws no rule. `onDone` gives the grade
 * once every point has a mark.
 */
import { MARK_WORDS, selfGrade, selfMarks, type Grade, type KeyPointId, type Mark, type MustHaveId } from "../../core";
import { Button } from "../components/Button";
import { Segmented } from "../components/Controls";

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

export function SelfMark({ reference, points, value, onChange, onDone, rules }: { reference: string | null; points: readonly SelfMarkPoint[]; value: SelfMarkValue; onChange(value: SelfMarkValue): void; onDone(grade: Grade): void; rules: { selfMark: { mostly: number } } }) {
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
    <section data-testid="self-mark" aria-label="Mark your answer" className="flex flex-col gap-4">
      {reference && (
        <div>
          <p className="mb-1 text-eyebrow font-semibold uppercase tracking-wide text-faint">A good answer</p>
          <p className="text-body text-ink">{reference}</p>
        </div>
      )}
      <p className="text-small text-faint">Tick what your answer said.</p>
      {points.map((p, i) => {
        const m = marks[i]!;
        return (
          <fieldset key={p.id} className="flex flex-col gap-2" data-testid="self-mark-point">
            <legend className="mb-1 text-body font-medium text-ink">{p.text}</legend>
            {p.mustHaves.map((h, j) => (
              <label key={h.id} className="flex items-start gap-2 text-body text-soft">
                <input type="checkbox" autoFocus={i === 0 && j === 0} className="mt-1 accent-sage" checked={value.ticked.includes(h.id)} onChange={() => toggle(h.id)} />
                {h.text}
              </label>
            ))}
            <div className="flex items-center gap-2">
              <span className="text-small text-faint">{m.proposed && m.mark === m.proposed ? "Proposed" : "Your mark"}</span>
              <Segmented label={`Mark for ${p.text}`} value={m.mark ?? ("" as Mark)} choices={CHOICES} onChange={(mark) => onChange({ ...value, chosen: { ...value.chosen, [p.id]: mark } })} />
            </div>
          </fieldset>
        );
      })}
      <div>
        <Button variant="primary" disabled={!grade} onClick={() => grade && onDone(grade)}>Done marking</Button>
      </div>
    </section>
  );
}
