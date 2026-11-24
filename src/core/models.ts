/**
 * Models: what the rest of the core uses to get a reply from a language
 * model. A section says what it is doing (`task`, a row of tasks.ts), gives
 * the task's system prompt and the conversation, and gets text back, whole or
 * piece by piece.
 *
 * Hides, in one place each:
 * - which model answers a task: the learner's choice for that task on this
 *   device if they made one (another tier, or a model of its own), else the
 *   task's tier; a tier with no model of its own uses Standard's;
 * - the system prompt sent: the learner's instructions for the task if they
 *   changed them, else the default, and then the task's contract, always last
 *   and never changed (tasks.ts `assemble`);
 * - the task settings file (task-settings.ts), read through the device files;
 * - that the reply may come from a CLI or a server, and the shape of a
 *   failure: every rejection is a `ModelError` with a code, whatever crossed
 *   the bridge (the port's errors name their code first: "SIGNED_OUT: ...").
 *
 * A caller may rely on: `ask` never throws, it returns a reply whose `result`
 * rejects; `stop()` is safe at any moment, including before the reply has
 * started; a custom prompt goes nowhere but the provider that answers the
 * task; and no provider, key or address is visible here.
 */
import type { ModelRef } from "./types";
import type { ChatMessage, Completion, DeviceFiles, ModelChoice, ModelStatus, ModelsPort, ProviderId, ProviderPatch, ProviderStatus, Tier, Tiers } from "./port";
import { PROVIDER_IDS, TIERS } from "./port";
import { DEVICE_FILES } from "./device-files";
import { ModelError, toModelError } from "./model-error";
import { assemble, isTaskId, taskInfo, type SystemPrompt, type TaskId } from "./tasks";
import { cleanInstructions, parseTaskSettings, serializeTaskSettings, withTask, type TaskModel, type TaskSettings } from "./task-settings";

export { ModelError, toModelError };

export interface AskOptions {
  /** Ask for one JSON value and nothing else. The text comes back as written; parsing it is the caller's. */
  readonly json?: boolean;
  /** Each piece of the reply as it is written. */
  readonly onText?: (text: string) => void;
  /** What the model is doing before and while it writes (thinking, writing, and the seconds so far); no content. */
  readonly onStatus?: (status: ModelStatus) => void;
}

/** A reply from a model on another provider than the one named, if any tier has one. */
export interface ElsewhereReply {
  readonly result: Promise<{ readonly text: string; readonly independent: boolean; readonly by: ModelRef }>;
  stop(): void;
}

export interface Models {
  /** One reply for `task`, from the model that answers it (`resolveTask`), with `system` sent as the task's prompt (`assemble`, with the learner's instructions if they changed them). */
  ask(task: TaskId, system: SystemPrompt, messages: readonly ChatMessage[], options?: AskOptions): Completion;
  /** The model that answers `task`, as the record names a model; null if none is chosen. */
  modelOf(task: TaskId): Promise<ModelRef | null>;
  /**
   * One reply for `task` from a model on a different provider than `notProvider`, so a check is not made by the one that wrote:
   * the task's own model first, then each tier's. If none is elsewhere, the task's own model answers and `independent` is false.
   */
  askElsewhere(task: TaskId, notProvider: ModelRef["provider"], system: SystemPrompt, messages: readonly ChatMessage[], options?: AskOptions): ElsewhereReply;
  /**
   * The error for a reply the task's checks refused (`why` is safe to show). If the learner changed the task's instructions it says
   * they may be why, and from the second refusal since they were changed, `onCustomFailing`'s listeners hear of it.
   */
  refused(task: TaskId, why: string): ModelError;
  /** Called with a task whose replies keep being refused since its instructions were changed. Returns the unsubscribe. */
  onCustomFailing(listener: (task: TaskId) => void): () => void;
  /** One reply from `tier`'s model with `system` as it is: for the diagnostics page, which is no task. */
  askTier(tier: Tier, system: string, messages: readonly ChatMessage[], options?: AskOptions): Completion;
  /** What the learner changed about each task on this device. */
  taskSettings(): Promise<TaskSettings>;
  /** Moves a task to another tier or a model of its own; null puts it back on its own tier. Rejects with INVALID for a task, tier or provider that does not exist. */
  setTaskModel(task: TaskId, model: TaskModel | null): Promise<void>;
  /** Replaces a task's instructions (kept as `cleanInstructions` says); null, blank or the default text puts the default back. */
  setTaskInstructions(task: TaskId, instructions: string | null): Promise<void>;
  /** Every task back to its tier and its default instructions. */
  resetTasks(): Promise<void>;
  providers(check?: boolean): Promise<ProviderStatus[]>;
  setProvider(id: ProviderId, patch: ProviderPatch): Promise<void>;
  signIn(id: Exclude<ProviderId, "openai">): Promise<void>;
  tiers(): Promise<Tiers>;
  setTier(tier: Tier, choice: ModelChoice | null): Promise<void>;
}

const guard = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    throw toModelError(e);
  }
};

/** How the record names a provider (the port's `claude` is the record's `claude-code`). */
export const refOf = (choice: ModelChoice): ModelRef => ({ provider: choice.provider === "claude" ? "claude-code" : choice.provider, model: choice.model });

const tierChoice = (tiers: Tiers, tier: Tier): ModelChoice | null => tiers[tier] ?? tiers.standard;

/** The model that answers `task`: the learner's choice for it if any (a tier, or a model), else its own tier; a tier with none uses Standard's. Null if there is none. */
export function resolveTask(tiers: Tiers, settings: TaskSettings, task: TaskId): ModelChoice | null {
  const chosen = settings[task]?.model;
  if (chosen === undefined) return tierChoice(tiers, taskInfo(task).tier);
  return typeof chosen === "string" ? tierChoice(tiers, chosen) : chosen;
}

/** The models `askElsewhere` tries, in order: the task's own, then each tier's. */
export const checkCandidates = (tiers: Tiers, settings: TaskSettings, task: TaskId): ModelChoice[] =>
  [resolveTask(tiers, settings, task), ...TIERS.map((t) => tiers[t])].filter((c): c is ModelChoice => c !== null);

const NO_MODEL = "No model is chosen yet: pick one for the Standard tier.";
const MAY_BE_WHY = "This task's instructions were changed in Settings › Model › Customize by task, which may be why.";

/** A reply that waits for `start` and can be stopped before it has begun. */
function deferred<T>(start: (isStopped: () => boolean, began: (inner: { stop(): void }) => void) => Promise<T>): { result: Promise<T>; stop(): void } {
  let stopped = false;
  let inner: { stop(): void } | null = null;
  const result = guard(() => start(() => stopped, (i) => (inner = i)));
  // A reply nobody awaits (stopped, then forgotten) must not be an unhandled rejection.
  result.catch(() => undefined);
  return {
    result,
    stop() {
      stopped = true;
      inner?.stop();
    },
  };
}

/** `files` is the device folder, where `tasks.json` is kept; without it (tests), task settings live only as long as this object. */
export function createModels(port: ModelsPort, files: DeviceFiles | null = null): Models {
  let held: TaskSettings = {};
  let writing: Promise<unknown> = Promise.resolve();
  const refusals = new Map<TaskId, number>();
  const listeners = new Set<(task: TaskId) => void>();

  const settings = async (): Promise<TaskSettings> => {
    await writing;
    if (files) held = parseTaskSettings(await files.readText(DEVICE_FILES.tasks));
    return held;
  };
  /** Changes the settings one at a time, as the file says now. */
  const change = (f: (s: TaskSettings) => TaskSettings): Promise<void> => {
    const run = writing.then(async () => {
      const before = files ? parseTaskSettings(await files.readText(DEVICE_FILES.tasks)) : held;
      held = f(before);
      if (files) await files.writeText(DEVICE_FILES.tasks, serializeTaskSettings(held));
    });
    writing = run.catch(() => undefined);
    return guard(() => run);
  };
  const known = (task: unknown): TaskId => {
    if (!isTaskId(task)) throw new ModelError("INVALID", "There is no such task.");
    return task;
  };

  const send = (choice: ModelChoice, task: string, system: string, messages: readonly ChatMessage[], options: AskOptions, began: (inner: Completion) => void): Promise<string> => {
    const inner = port.complete({ model: choice, system, messages, task, ...(options.json ? { json: true } : {}) }, (text) => options.onText?.(text), (status: ModelStatus) => options.onStatus?.(status));
    began(inner);
    return inner.result;
  };

  const ask: Models["ask"] = (task, system, messages, options = {}) =>
    deferred(async (stopped, began) => {
      const [tiers, s] = await Promise.all([port.tiers(), settings()]);
      const choice = resolveTask(tiers, s, task);
      if (!choice) throw new ModelError("NO_MODEL", NO_MODEL);
      if (stopped()) throw new ModelError("STOPPED", "Stopped.");
      return send(choice, task, assemble(system, s[task]?.instructions ?? null), messages, options, began);
    });

  return {
    ask,
    askElsewhere(task, notProvider, system, messages, options = {}) {
      return deferred(async (stopped, began) => {
        const [tiers, s] = await Promise.all([port.tiers(), settings()]);
        const own = resolveTask(tiers, s, task);
        const elsewhere = checkCandidates(tiers, s, task).find((c) => refOf(c).provider !== notProvider);
        const use = elsewhere ?? own;
        if (!use) throw new ModelError("NO_MODEL", NO_MODEL);
        if (stopped()) throw new ModelError("STOPPED", "Stopped.");
        const text = await send(use, task, assemble(system, s[task]?.instructions ?? null), messages, options, began);
        return { text, independent: elsewhere !== undefined, by: refOf(use) };
      });
    },
    refused(task, why) {
      if (held[task]?.instructions === undefined) return new ModelError("INVALID", why);
      const count = (refusals.get(task) ?? 0) + 1;
      refusals.set(task, count);
      if (count >= 2) for (const listener of [...listeners]) listener(task);
      return new ModelError("INVALID", `${why} ${MAY_BE_WHY}`);
    },
    onCustomFailing(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    askTier(tier, system, messages, options = {}) {
      return deferred(async (stopped, began) => {
        const choice = tierChoice(await port.tiers(), tier);
        if (!choice) throw new ModelError("NO_MODEL", NO_MODEL);
        if (stopped()) throw new ModelError("STOPPED", "Stopped.");
        return send(choice, "diagnostics", system, messages, options, began);
      });
    },
    modelOf: (task) =>
      guard(async () => {
        const choice = resolveTask(await port.tiers(), await settings(), task);
        return choice ? refOf(choice) : null;
      }),
    taskSettings: () => guard(settings),
    setTaskModel: (task, model) =>
      guard(async () => {
        const id = known(task);
        const valid =
          model === null ||
          (typeof model === "string" ? TIERS.includes(model) : PROVIDER_IDS.includes(model.provider) && typeof model.model === "string" && model.model.trim() !== "");
        if (!valid) throw new ModelError("INVALID", "A task runs on a tier, or on a provider's model.");
        const kept = model === null || typeof model === "string" ? model : { provider: model.provider, model: model.model.trim() };
        await change((s) => withTask(s, id, { model: kept }));
      }),
    setTaskInstructions: (task, instructions) =>
      guard(async () => {
        const id = known(task);
        const clean = instructions === null ? null : cleanInstructions(instructions);
        const kept = clean === null || clean === taskInfo(id).prompt.instructions ? null : clean;
        refusals.delete(id);
        await change((s) => withTask(s, id, { instructions: kept }));
      }),
    resetTasks: () =>
      guard(async () => {
        refusals.clear();
        await change(() => ({}));
      }),
    providers: (check) => guard(() => port.providers(check)),
    setProvider: (id, patch) => guard(() => port.setProvider(id, patch)),
    signIn: (id) => guard(() => port.signIn(id)),
    tiers: () => guard(() => port.tiers()),
    setTier: (tier, choice) => guard(() => port.setTier(tier, choice)),
  };
}
