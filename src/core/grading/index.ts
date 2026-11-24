/**
 * The grading/ folder owns what is asked and kept about a typed answer once it is
 * sent or being written: the model's grading of it (grade), what a learner can say
 * against a question (objections: disputes and reports) and the unsent draft of an
 * answer and of a first guess (draft). This module is the folder's public face.
 *
 * Hides: the grading prompt and its labels, the reply's shape and checks, what a
 * dispute or a report writes, and the draft files' names and shape.
 *
 * What a caller may rely on: grading never writes the record (study/grader.ts does,
 * after the reply passed its checks); an objection writes only what it says; a draft
 * never fails a caller (a missing or foreign draft reads as empty).
 */
export { GRADE_ROWS as GRADING_TASKS, GRADE_TASK, GRADE_MARKER, GRADE_PROMPT, gradeAnswers, gradeMessage, readGrades } from "./grade";
export type { GradeAsk, Graded, GradedPoints } from "./grade";
export { dispute, report } from "./objections";
export type { Objection } from "./objections";
export { readDraft, writeDraft, clearDraft, readGuess, writeGuess, draftsOf } from "./draft";
