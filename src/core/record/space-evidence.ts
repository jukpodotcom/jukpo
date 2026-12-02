/**
 * What the learner did in a Space: answers and their grades, disputes, reports, checks of a lesson, and highlights
 * with what is written beside them. Each is appended as a fact; one that names an attempt, highlight, idea or key point
 * of another Space throws `not-found`.
 */
import { RecordError } from "./context";
import type { Event } from "./events";
import { nth } from "./nth";
import type { EventId, KeyPointId } from "../ids";
import type { AttemptInput, CheckInput, Grade, HighlightInput, ReportInput } from "../types";
import type { SpaceAccess } from "./space-access";

/** The learner's acts in a Space, each written as it happens. */
export interface SpaceEvidence {
  recordAttempt(attempt: AttemptInput): Promise<EventId>;
  addGrade(attempt: EventId, grade: Grade): Promise<void>;
  dispute(attempt: EventId, keyPoint?: KeyPointId): Promise<void>;
  report(report: ReportInput): Promise<void>;
  /**
   * Says the independent check of the idea's lesson came out so; a failed one (`ok: false`) freezes the idea until a
   * new lesson.
   */
  recordCheck(check: CheckInput): Promise<void>;
  highlight(highlight: HighlightInput): Promise<EventId>;
  unhighlight(highlight: EventId): Promise<void>;
  /**
   * Sets what is written beside a highlight of this Space (`""`: nothing). Words the same as those beside it now write
   * nothing, decided in the same step as the write, so two saves racing cannot lose an edit. Refuses (`not-found`) a
   * highlight taken off.
   */
  margin(highlight: EventId, note: string): Promise<void>;
}

export function openEvidence(s: SpaceAccess): SpaceEvidence {
  const { change, need, needEvent } = s;
  return {
    unhighlight: (highlight) =>
      change((_state, fold) => {
        needEvent(fold, highlight, "highlight");
        return { drafts: [{ kind: "unhighlight", highlight }], result: undefined };
      }),
    margin: (highlight, note) =>
      change((_state, fold) => {
        needEvent(fold, highlight, "highlight");
        if (fold.unhighlighted.has(highlight)) throw new RecordError("not-found", `${highlight} was taken off`);
        const now = fold.margins.get(highlight)?.note ?? fold.highlights.get(highlight)?.note ?? "";
        return { drafts: now === note ? [] : [{ kind: "margin", highlight, note }], result: undefined };
      }),
    recordAttempt: (attempt) =>
      change((_state, fold) => {
        need(fold, attempt.idea, ...attempt.keyPoints);
        return { drafts: [{ kind: "attempt", ...attempt }], result: (events: Event[]) => nth(events, 0).id };
      }),
    addGrade: (attempt, grade) =>
      change((_state, fold) => {
        needEvent(fold, attempt, "attempt");
        return { drafts: [{ kind: "grade", attempt, grade }], result: undefined };
      }),
    dispute: (attempt, keyPoint) =>
      change((_state, fold) => {
        needEvent(fold, attempt, "attempt");
        return { drafts: [{ kind: "dispute", attempt, ...(keyPoint ? { keyPoint } : {}) }], result: undefined };
      }),
    report: (report) =>
      change((_state, fold) => {
        // A report on an attempt of this Space is about the idea the attempt recorded, wherever that idea is now.
        if (report.attempt) needEvent(fold, report.attempt, "attempt");
        else need(fold, report.idea);
        return { drafts: [{ kind: "report", ...report }], result: undefined };
      }),
    recordCheck: (check) =>
      change((_state, fold) => {
        need(fold, check.idea);
        return { drafts: [{ kind: "checked", ...check }], result: undefined };
      }),
    highlight: (highlight) =>
      change((_state, fold) => {
        need(fold, highlight.idea);
        return { drafts: [{ kind: "highlight", ...highlight }], result: (events: Event[]) => nth(events, 0).id };
      }),
  };
}
