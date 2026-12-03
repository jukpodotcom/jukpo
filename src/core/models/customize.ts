/**
 * Customize by task: what Settings > Model shows for each task, and the choices its model menu offers. Pure. Hides how
 * a saved model is named and that a task moved to a tier is shown as that tier, not as today's model. Which model
 * really answers is `resolveTask`'s (models.ts), used here so the list cannot say what the app does not do.
 */
import type { ModelChoice, ProviderStatus, Tier, Tiers } from "../port";
import { providerName } from "./providers";
import { resolveElsewhere, resolveTask } from "./models";
import { MAX_INSTRUCTIONS, type TaskModel, type TaskSettings } from "./task-settings";
import { TASK_GROUPS, fixedPart, type TaskGroup, type TaskId, type TaskInfo, type TaskTable } from "./tasks";
import { NO_TIERS, TIER_INFO, keptName, tierMenu } from "./tiers";

const tierLabel = (tier: Tier): string => TIER_INFO.find((t) => t.id === tier)?.label ?? tier;

/** A model as a person reads it: "Opus 5.5 · Claude"; its id with a capital if the provider does not list it now. */
const modelName = (statuses: readonly ProviderStatus[] | null, choice: ModelChoice): string =>
  `${keptName(statuses, choice)} · ${providerName(choice.provider)}`;

export interface TaskRow {
  readonly task: TaskInfo;
  /** The fixed part its prompt is sent with, which the instructions editor shows read-only. */
  readonly fixed: string;
  /** "Standard · Sonnet 5.5 · Claude", "Moved to Deep · …", "Its own model · …"; "… · no model yet" if none answers. */
  readonly runsOn: string;
  /** What the closed menu says: "Default (Standard)", "Deep", or the model's name. */
  readonly choice: string;
  readonly modelChanged: boolean;
  /** Whether the instructions it is sent with were changed (for a task that follows another's, that task's). */
  readonly instructionsChanged: boolean;
  /** The task whose instructions it follows, if it has none of its own. */
  readonly follows: TaskInfo | null;
  /** Sentences for a row that needs them (its own model cannot be reached; the check shares the writer's provider). */
  readonly warning: string | null;
  /** Its model menu: its own tier first, the other tiers, then each available provider's models. */
  readonly menu: TaskMenu;
  /** The key of the menu's choice now. */
  readonly chosen: string;
}

/** One group of the task list. */
export interface TaskGroupRows {
  readonly group: TaskGroup;
  readonly label: string;
  readonly rows: readonly TaskRow[];
}

/** The task list, by group, in the table's order. `tiers` is null until read, and reads as no model chosen. */
export function taskRows(
  tasks: TaskTable,
  statuses: readonly ProviderStatus[] | null,
  tiers: Tiers | null,
  settings: TaskSettings,
): TaskGroupRows[] {
  const known = tiers ?? NO_TIERS;
  return TASK_GROUPS.map((g) => ({
    group: g.id,
    label: g.label,
    rows: tasks.rows
      .filter((t) => t.group === g.id)
      .map((task): TaskRow => {
        const chosen = settings[task.id]?.model;
        const answers = resolveTask(tasks, known, settings, task.id)?.model;
        const model = answers ? modelName(statuses, answers) : "no model yet";
        const runsOn =
          chosen === undefined
            ? `${tierLabel(task.tier)} · ${model}`
            : typeof chosen === "string"
              ? `Moved to ${tierLabel(chosen)} · ${model}`
              : `Its own model · ${model}`;
        return {
          task,
          fixed: fixedPart(task.prompt),
          runsOn,
          choice:
            chosen === undefined
              ? `Default (${tierLabel(task.tier)})`
              : typeof chosen === "string"
                ? tierLabel(chosen)
                : modelName(statuses, chosen),
          modelChanged: chosen !== undefined,
          instructionsChanged: settings[task.follows ?? task.id]?.instructions !== undefined,
          follows: task.follows ? tasks.info(task.follows) : null,
          warning:
            [
              typeof chosen === "object" ? unreachable(statuses, chosen) : null,
              checkWarning(tasks, statuses, known, settings, task.id),
            ]
              .filter((w) => w !== null)
              .join(" ") || null,
          menu: taskModelMenu(tasks, statuses, known, task.id),
          chosen: chosenKey(settings, task.id),
        };
      }),
  }));
}

/**
 * The check should be made on another provider than the one that wrote the lesson. When the learner's changes put both
 * on one provider, say what the check will do (`resolveElsewhere`). Null for a task that checks no other's work.
 */
export function checkWarning(
  tasks: TaskTable,
  statuses: readonly ProviderStatus[] | null,
  tiers: Tiers,
  settings: TaskSettings,
  task: TaskId,
): string | null {
  const checked = tasks.info(task).independentOf;
  if (checked === undefined || (settings[task]?.model === undefined && settings[checked]?.model === undefined))
    return null;
  const check = resolveTask(tasks, tiers, settings, task)?.model;
  const writer = resolveTask(tasks, tiers, settings, checked)?.model;
  if (!check || !writer || check.provider !== writer.provider) return null;
  const name = providerName(check.provider);
  return resolveElsewhere(tasks, tiers, settings, statuses, task, writer.provider)?.independent
    ? `This is ${name}, which also writes the lessons. ` +
        `A check is made on another provider, so a tier's model on another provider will check instead.`
    : `This is ${name}, which also writes the lessons, and no tier is on another provider that is on: ` +
        `lessons will be checked by the provider that wrote them, and marked as not independently checked.`;
}

/**
 * Why a model chosen for a task cannot answer now (its provider is off, not ready, or no longer offers it), else null.
 */
function unreachable(statuses: readonly ProviderStatus[] | null, choice: ModelChoice): string | null {
  const status = statuses?.find((s) => s.id === choice.provider);
  if (!status || status.state === "checking") return null;
  if (!status.enabled)
    return (
      `${status.name} is turned off, so this task cannot be answered until it is on ` +
      `or the task goes back to its tier.`
    );
  if (status.state !== "available")
    return (
      `${status.name} is not ready, so this task cannot be answered ` + `until it is or the task goes back to its tier.`
    );
  if (!status.models.some((m) => m.id === choice.model))
    return `${status.name} no longer offers this model: choose another, or put the task back on its tier.`;
  return null;
}

/**
 * One choice in a task's model menu: a stable key, its words, and what choosing it saves (null: the task's own tier).
 */
interface TaskChoice {
  readonly key: string;
  readonly label: string;
  readonly value: TaskModel | null;
}

interface TaskMenu {
  readonly tiers: readonly TaskChoice[];
  readonly providers: readonly {
    readonly id: string;
    readonly name: string;
    readonly maker: string | null;
    readonly choices: readonly TaskChoice[];
  }[];
}

function taskModelMenu(
  tasks: TaskTable,
  statuses: readonly ProviderStatus[] | null,
  tiers: Tiers,
  task: TaskId,
): TaskMenu {
  const own = tasks.info(task).tier;
  const menu = tierMenu(statuses, tiers, "standard");
  return {
    tiers: [
      { key: "default", label: `Default (${tierLabel(own)})`, value: null },
      ...TIER_INFO.filter((t) => t.id !== own).map((t) => ({ key: `tier:${t.id}`, label: t.label, value: t.id })),
    ],
    providers: menu.providers.map((p) => ({
      id: p.id,
      name: p.name,
      maker: p.maker,
      choices: p.entries.flatMap((e) =>
        e.levels.length === 0
          ? [{ key: choiceKey(e.usual), label: e.label, value: e.usual }]
          : e.levels.map((l) => ({ key: choiceKey(l.choice), label: `${e.label} (${l.label})`, value: l.choice })),
      ),
    })),
  };
}

const choiceKey = (choice: ModelChoice): string => `${choice.provider}/${choice.model}`;

const chosenKey = (settings: TaskSettings, task: TaskId): string => {
  const chosen = settings[task]?.model;
  return chosen === undefined ? "default" : typeof chosen === "string" ? `tier:${chosen}` : choiceKey(chosen);
};

/** The editor's count: "1,204 / 8,000". */
export const countLine = (text: string): string =>
  `${text.length.toLocaleString("en-GB")} / ${MAX_INSTRUCTIONS.toLocaleString("en-GB")}`;
