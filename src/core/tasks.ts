/**
 * The task table, assembled from every prompt folder's rows in the order Settings lists them. The one place the
 * folders that ask models and models/ meet, so neither imports the other. Every `TaskId` has exactly one row, and the
 * table is fixed for the app's life.
 */
import { DRAFTING_ROWS } from "./drafting";
import { GRADE_ROWS } from "./grading";
import { taskTable } from "./models/tasks";
import { TEACHING_ROWS } from "./teaching";
import { TUTOR_ROWS } from "./tutor";

export const TASKS = taskTable([...DRAFTING_ROWS, ...TEACHING_ROWS, ...GRADE_ROWS, ...TUTOR_ROWS]);
