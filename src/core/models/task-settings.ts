/**
 * What a learner changed about a task on this device: the model it runs on
 * and its instructions. Pure: the text of the device folder's `tasks.json`.
 *
 * Per device, not in the record, for the same reasons as the tiers: the
 * providers and models a task can be moved to are this computer's (another
 * device may have none of them), and a learner's own prompt is private
 * working text, not learning data; nothing in it should sync to another
 * device or reach anywhere but the provider that answers.
 *
 * Hides the file's format and its repair. What is read is checked entry by
 * entry, so a hand-edited, older or newer file keeps what is right and drops
 * the rest: an unknown task, a tier or provider that does not exist, a model
 * with no name, instructions that are blank, too long or not plain text.
 * Reading never fails.
 */
import { PROVIDER_IDS, TIERS, isModelId, type ModelChoice, type Tier } from "../port";
import type { TaskId, TaskTable } from "./tasks";
import { isObject } from "../record/schema";

/** The most a task's instructions may hold, in characters. */
export const MAX_INSTRUCTIONS = 8000;

/** Where a task runs instead of its own tier: another tier, or one provider's model. */
export type TaskModel = Tier | ModelChoice;

export interface TaskSetting {
  readonly model?: TaskModel;
  readonly instructions?: string;
}

export type TaskSettings = Readonly<Partial<Record<TaskId, TaskSetting>>>;

// Control characters are what plain text may not hold (a tab and a line break may).
// eslint-disable-next-line no-control-regex -- the pattern names them on purpose
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/**
 * Instructions as they are kept: line breaks made "\n", control characters taken out, cut to the cap; null if nothing
 * is left.
 */
export function cleanInstructions(text: string): string | null {
  const plain = text.replace(/\r\n?/g, "\n").replace(CONTROL, "").slice(0, MAX_INSTRUCTIONS);
  return plain.trim() === "" ? null : plain;
}

function modelOf(x: unknown): TaskModel | null {
  if (typeof x === "string") return TIERS.find((t) => t === x) ?? null;
  if (!isObject(x)) return null;
  const provider = PROVIDER_IDS.find((p) => p === x["provider"]);
  const model = typeof x["model"] === "string" ? x["model"].trim() : "";
  return provider && isModelId(model) ? { provider, model } : null;
}

/**
 * Kept only if it is already what `cleanInstructions` would keep: a file is not repaired into something the learner did
 * not write.
 */
function instructionsOf(x: unknown): string | null {
  return typeof x === "string" && cleanInstructions(x) === x ? x : null;
}

/** The settings `text` holds, for the tasks of `tasks`. */
export function parseTaskSettings(tasks: TaskTable, text: string | null): TaskSettings {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse changes nothing
  }
  const saved = isObject(raw) && isObject(raw["tasks"]) ? raw["tasks"] : {};
  const out: Partial<Record<TaskId, TaskSetting>> = {};
  for (const [id, value] of Object.entries(saved)) {
    if (!tasks.has(id) || !isObject(value)) continue;
    const model = modelOf(value["model"]);
    // Instructions that are the default, or for a task that follows another's, change nothing.
    const own = instructionsOf(value["instructions"]);
    const instructions =
      own !== null && own !== tasks.info(id).prompt.instructions && tasks.info(id).follows === undefined ? own : null;
    const setting: TaskSetting = {
      ...(model !== null ? { model } : {}),
      ...(instructions !== null ? { instructions } : {}),
    };
    if (setting.model !== undefined || setting.instructions !== undefined) out[id] = setting;
  }
  return out;
}

export const serializeTaskSettings = (settings: TaskSettings): string =>
  `${JSON.stringify({ format: 1, tasks: settings }, null, 2)}\n`;

/** `settings` with one task's setting changed; a task with nothing left is dropped. */
export function withTask(
  settings: TaskSettings,
  task: TaskId,
  change: { readonly model?: TaskModel | null; readonly instructions?: string | null },
): TaskSettings {
  const before = settings[task] ?? {};
  const model = change.model === undefined ? before.model : (change.model ?? undefined);
  const instructions = change.instructions === undefined ? before.instructions : (change.instructions ?? undefined);
  const rest: Partial<Record<TaskId, TaskSetting>> = Object.fromEntries(
    Object.entries(settings).filter(([id]) => id !== task),
  );
  if (model === undefined && instructions === undefined) return rest;
  return {
    ...rest,
    [task]: { ...(model !== undefined ? { model } : {}), ...(instructions !== undefined ? { instructions } : {}) },
  };
}
