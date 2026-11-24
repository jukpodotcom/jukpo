/**
 * The task table, assembled: every prompt folder's rows, in the order
 * Settings lists them (by group, then as a learner meets them). The one place
 * the folders that ask models (drafting/, teaching/, grading/, tutor/) and the
 * folder that answers them (models/) meet, so neither imports the other's
 * side: a prompt folder owns its rows beside its prompts, and models/ is given
 * the table (`createModels`) and names no task.
 *
 * What a caller may rely on: every `TaskId` has exactly one row here
 * (`tasks.test.ts` holds a record keyed by every `TaskId` and checks it
 * against the rows); the table is fixed for the app's life.
 */
import { DRAFTING_ROWS } from "./drafting";
import { GRADE_ROWS } from "./grading";
import { taskTable } from "./models/tasks";
import { TEACHING_ROWS } from "./teaching";
import { TUTOR_ROWS } from "./tutor";

export const TASKS = taskTable([...DRAFTING_ROWS, ...TEACHING_ROWS, ...GRADE_ROWS, ...TUTOR_ROWS]);
