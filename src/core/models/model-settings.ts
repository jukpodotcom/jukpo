/**
 * Model settings: the learner's choices of which model answers what, as the core reads and changes them. The tiers'
 * models are the port's (read here, changed there with the other provider settings); what the learner changed about
 * each task on this device (another tier, a model of its own, instructions of their own) is kept here, in the device
 * folder's task settings file (task-settings.ts). Settings › Model reads and changes them, the status bar reads what
 * they point at, and asking a model (models.ts) sends each call as they say.
 *
 * Owns: the task settings file and the one change to it at a time; the rules a change must keep (a task, tier or
 * provider that exists; instructions kept as `cleanInstructions` says; a task that follows another's instructions has
 * none of its own); which providers are in use, so only theirs is read for usage; and a changed task's run of refused
 * replies: a refusal of a task the learner changed says what was changed may be why, and from the second in a row
 * `onCustomFailing`'s listeners hear of it.
 *
 * Hides: that the file is read again for every call and every change (another window may have changed it), that a
 * change of any task's settings starts every run of refusals afresh, and the words that point at the setting.
 *
 * A caller may rely on: every operation rejects only with a `ModelError` (INVALID for a change the rules refuse);
 * changes are applied in the order they were asked for, each to the file as it is then.
 */
import type { DeviceFiles, ModelsPort, ProviderId, ProviderUsage, Tiers } from "../port";
import { PROVIDER_IDS, TIERS, isModelId } from "../port";
import { DEVICE_FILES } from "../device/device-files";
import { ModelError, Refusal, guard } from "./model-error";
import type { TaskId, TaskTable } from "./tasks";
import {
  cleanInstructions,
  parseTaskSettings,
  serializeTaskSettings,
  withTask,
  type TaskModel,
  type TaskSetting,
  type TaskSettings,
} from "./task-settings";

export interface ModelSettings {
  /**
   * The tiers' models, as the port keeps them (the core reads them: whether a model is chosen at all, the providers in
   * use). The other model settings are the port's, read and changed there.
   */
  tiers(): Promise<Tiers>;
  /** What the learner changed about each task on this device. */
  taskSettings(): Promise<TaskSettings>;
  /**
   * Moves a task to another tier or a model of its own; null puts it back on its own tier. Rejects with INVALID for a
   * task, tier or provider that does not exist.
   */
  setTaskModel(task: TaskId, model: TaskModel | null): Promise<void>;
  /**
   * Replaces a task's instructions (kept as `cleanInstructions` says); null, blank or the default text puts the default
   * back. A task that follows another's instructions has none of its own: INVALID.
   */
  setTaskInstructions(task: TaskId, instructions: string | null): Promise<void>;
  /**
   * One task back to its tier and its default instructions, in one write, so it is never half reset (a task that
   * follows another's instructions keeps that task's). INVALID for a task that does not exist.
   */
  resetTask(task: TaskId): Promise<void>;
  /** Every task back to its tier and its default instructions. */
  resetTasks(): Promise<void>;
  /** Called with a changed task whose replies keep being refused. Returns the unsubscribe. */
  onCustomFailing(listener: (task: TaskId) => void): () => void;
  /**
   * What each provider in use reports about its plan's usage (never estimated; the port reads it without a prompt);
   * `refresh` is read again now.
   */
  usage(refresh?: ProviderId): Promise<ProviderUsage[]>;
}

/**
 * `ModelSettings`, and the one thing asking a model needs of them: a reply judged against the task as it was sent. Only
 * models.ts holds this.
 */
export interface JudgingSettings extends ModelSettings {
  /**
   * What the task's checks made of a reply (`AskOptions.read`), judged by the task settings `sent` it was sent with: a
   * value is returned (and the task's run of refusals ends); a `Refusal` is thrown as INVALID with its reason, saying
   * what was changed about the task may be why if the learner changed it.
   */
  judge<T>(task: TaskId, sent: TaskSettings, outcome: T | Refusal): T;
}

/** Where the learner changes a task's settings: what a message about a changed task points at. */
export const CUSTOMIZE_BY_TASK = "Settings › Model › Customize by task";

/** Why a changed task's reply may have been refused: what was changed. */
const mayBeWhy = (setting: TaskSetting): string =>
  setting.instructions !== undefined && setting.model !== undefined
    ? `This task's instructions and model were changed in ${CUSTOMIZE_BY_TASK}, which may be why.`
    : setting.instructions !== undefined
      ? `This task's instructions were changed in ${CUSTOMIZE_BY_TASK}, which may be why.`
      : `This task was moved to another model in ${CUSTOMIZE_BY_TASK}, which may be why.`;

/**
 * What was changed about `task` as it is sent (its model, and the instructions it is sent with), or null if nothing
 * was.
 */
function changed(tasks: TaskTable, s: TaskSettings, task: TaskId): TaskSetting | null {
  const model = s[task]?.model;
  const instructions = s[tasks.instructionsTask(task)]?.instructions;
  return model === undefined && instructions === undefined
    ? null
    : { ...(model !== undefined ? { model } : {}), ...(instructions !== undefined ? { instructions } : {}) };
}

/** The providers some tier or task points at, in the providers' order: the ones whose usage the learner cares about. */
export function providersInUse(tiers: Tiers, settings: TaskSettings): ProviderId[] {
  const used = new Set<ProviderId>(
    [
      ...TIERS.map((t) => tiers[t]?.provider),
      ...Object.values(settings).map((s) => (typeof s?.model === "object" ? s.model.provider : undefined)),
    ].filter((p): p is ProviderId => p !== undefined),
  );
  return PROVIDER_IDS.filter((p) => used.has(p));
}

/**
 * `tasks` is the task table. `files` is the device folder, where `tasks.json` is kept; without it (tests), the task
 * settings live only as long as this object.
 */
export function createModelSettings(port: ModelsPort, tasks: TaskTable, files: DeviceFiles | null): JudgingSettings {
  let held: TaskSettings = {};
  let writing: Promise<unknown> = Promise.resolve();
  const refusals = new Map<TaskId, number>();
  const listeners = new Set<(task: TaskId) => void>();

  const read = async (): Promise<TaskSettings> => {
    await writing;
    if (files) held = parseTaskSettings(tasks, await files.readText(DEVICE_FILES.tasks));
    return held;
  };
  /** Changes the settings one at a time, as the file says now; every run of refusals starts afresh. */
  const change = (f: (s: TaskSettings) => TaskSettings): Promise<void> => {
    refusals.clear();
    const run = writing.then(async () => {
      const before = files ? parseTaskSettings(tasks, await files.readText(DEVICE_FILES.tasks)) : held;
      held = f(before);
      if (files) await files.writeText(DEVICE_FILES.tasks, serializeTaskSettings(held));
    });
    writing = run.catch(() => undefined);
    return run;
  };
  const known = (task: unknown): TaskId => {
    if (!tasks.has(task)) throw new ModelError("INVALID", "There is no such task.");
    return task;
  };

  return {
    tiers: () => guard(() => port.tiers()),
    taskSettings: () => guard(read),
    setTaskModel: (task, model) =>
      guard(async () => {
        const id = known(task);
        const valid =
          model === null ||
          (typeof model === "string"
            ? TIERS.includes(model)
            : PROVIDER_IDS.includes(model.provider) && isModelId(model.model.trim()));
        if (!valid) throw new ModelError("INVALID", "A task runs on a tier, or on a provider's model.");
        const kept =
          model === null || typeof model === "string" ? model : { provider: model.provider, model: model.model.trim() };
        await change((s) => withTask(s, id, { model: kept }));
      }),
    setTaskInstructions: (task, instructions) =>
      guard(async () => {
        const id = known(task);
        const follows = tasks.info(id).follows;
        if (follows)
          throw new ModelError("INVALID", `This task follows the instructions of “${tasks.info(follows).name}”.`);
        const clean = instructions === null ? null : cleanInstructions(instructions);
        const kept = clean === null || clean === tasks.info(id).prompt.instructions ? null : clean;
        await change((s) => withTask(s, id, { instructions: kept }));
      }),
    resetTask: (task) =>
      guard(async () => {
        const id = known(task);
        await change((s) => withTask(s, id, { model: null, instructions: null }));
      }),
    resetTasks: () => guard(() => change(() => ({}))),
    onCustomFailing(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    usage: (refresh) =>
      guard(async () => {
        // Only the providers something points at are read: one installed and never used costs nothing.
        const inUse = providersInUse(await port.tiers(), await read());
        return refresh === undefined ? port.usage(inUse) : port.usage(inUse, refresh);
      }),
    judge(task, sent, outcome) {
      if (!(outcome instanceof Refusal)) {
        refusals.delete(task);
        return outcome;
      }
      const setting = changed(tasks, sent, task);
      if (!setting) throw new ModelError("INVALID", outcome.why, outcome.reason);
      const count = (refusals.get(task) ?? 0) + 1;
      refusals.set(task, count);
      if (count >= 2) for (const listener of [...listeners]) listener(task);
      throw new ModelError("INVALID", `${outcome.why} ${mayBeWhy(setting)}`, outcome.reason);
    },
  };
}
