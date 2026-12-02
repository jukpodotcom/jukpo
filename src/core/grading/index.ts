/**
 * The public face of grading: the model's grading of a typed answer (grade), what a learner can report against a
 * question (objections), and the unsent draft of an answer or first guess (draft).
 *
 * Callers may rely on: grading never writes the record (study/grader.ts does, after the reply passed its checks); a
 * draft never fails a caller.
 */
export { GRADE_ROWS, GRADE_MARKER, gradeAnswers } from "./grade";
export type { GradeAsk, Graded } from "./grade";
export { report } from "./objections";
export type { Objection } from "./objections";
export { readDraft, writeDraft, clearDraft, readGuess, writeGuess, forgetSpaceDrafts } from "./draft";
