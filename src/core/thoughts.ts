/**
 * Which tasks' thoughts may be shown to the learner: the main process sends
 * thought text for these and for nothing else. Kept apart from the task table
 * so the main process reads this short list without loading every prompt.
 *
 * What must stay true: a thought about a question holds the question and its
 * answer, so the question tasks (the bank, a refill, a whole-idea question)
 * are never here, nor bridges; a task is added only after reading what its
 * thoughts would hold. The ids are checked against `TaskId` by the compiler.
 */
import type { TaskId } from "./models/tasks";

export const THINKING_TASKS: readonly TaskId[] = ["idea.lesson", "idea.explain", "idea.ask", "idea.compare", "space.create", "area.open", "area.redraft", "space.overview", "idea.splitPlan", "area.splitPlan", "space.splitPlan", "answer.grade", "idea.check"];

/** Whether the thoughts of a reply for `task` (as a request names it, so any text) may be shown. */
export const mayShowThoughts = (task: string): boolean => (THINKING_TASKS as readonly string[]).includes(task);
