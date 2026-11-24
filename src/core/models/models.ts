/**
 * The models/ folder owns every call to a language model that is not a prompt:
 * which model answers a task (models, tiers, tasks, task-settings), the
 * learner's settings for them and their words (customize, providers, usage,
 * model-work-settings), the one error a reply fails with (model-error) and the
 * feed of calls the status bar shows (activity). What a model is asked lives
 * with the work that asks it (drafting/, teaching/, grading/, tutor/).
 *
 * Models: what the rest of the core uses to get a reply from a language
 * model. It is given the task table (the core's entry assembles it from the
 * prompt folders' rows), so it names no task of its own. A section says what
 * it is doing (`task`, a row of the table), gives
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
 * Also the one place every call is seen, so it feeds the model work feed
 * (`activity`, activity.ts): each call's task, what it is for (`about`), the
 * model and tier chosen, its status and how it ended. No content goes there.
 *
 * A caller may rely on: `ask` never throws, it returns a reply whose `result`
 * rejects; `stop()` is safe at any moment, including before the reply has
 * started; a custom prompt goes nowhere but the provider that answers the
 * task; and no provider, key or address is visible here.
 */
import type { ModelRef } from "../types";
import type { ChatMessage, Completion, DeviceFiles, ModelChoice, ModelStatus, ModelsPort, ProviderId, ProviderPatch, ProviderStatus, ProviderUsage, Tier, Tiers } from "../port";
import { PROVIDER_IDS, TIERS, isModelId } from "../port";
import { DEVICE_FILES } from "../device/device-files";
import { ModelError, toModelError } from "./model-error";
import { createActivity, type Activity, type CallTrack } from "./activity";
import { assemble, type About, type CallWords, type SystemPrompt, type TaskId, type TaskTable } from "./tasks";
import { cleanInstructions, parseTaskSettings, serializeTaskSettings, withTask, type TaskModel, type TaskSetting, type TaskSettings } from "./task-settings";
import { DEFAULT_WORK_SETTINGS, isWorkSettings, parseWorkSettings, type WorkSettings } from "./model-work-settings";

export { ModelError, toModelError };

export interface AskOptions {
  /** Ask for one JSON value and nothing else. The text comes back as written; parsing it is the caller's. */
  readonly json?: boolean;
  /** Each piece of the reply as it is written. */
  readonly onText?: (text: string) => void;
  /** What the model is doing before and while it writes (thinking, writing, and the seconds so far); no content. */
  readonly onStatus?: (status: ModelStatus) => void;
  /** What the call is for, for the model work feed (a title, a count, the idea's ids): never prompt text. */
  readonly about?: About;
  /** Dynamic priority: zero is learner-requested, higher values are automatic. */
  readonly work?: { readonly rank: () => number };
  /** Called before restarting a suspended streaming call. */
  readonly onRestart?: () => void;
}

/**
 * An `onStatus` that tells `listener` only the thoughts, and only when they changed: for the callers that show a model's thinking
 * and nothing else about its status. What comes is the main process's to send (it sends none unless the learner allows it).
 */
export function onThoughts(listener: (thoughts: string) => void): (status: ModelStatus) => void {
  let last = "";
  return (status) => {
    if (status.thoughts === undefined || status.thoughts === last) return;
    last = status.thoughts;
    listener(last);
  };
}

/** A reply from a model on another provider than the one named, if any tier has one. */
export interface ElsewhereReply {
  readonly result: Promise<{ readonly text: string; readonly independent: boolean; readonly by: ModelRef }>;
  stop(): void;
}

export interface Models {
  /** Every call made through this object, as it happens (activity.ts). */
  readonly activity: Activity;
  workSettings(): Promise<WorkSettings>;
  setWorkSettings(settings: WorkSettings): Promise<void>;
  onWorkSettings(listener: (settings: WorkSettings) => void): () => void;
  /** Re-evaluate dynamic work priorities after the learner changes focus. */
  refreshWork(): void;
  /** Keep a multi-call job's priority between calls, without taking a model slot. */
  reserveWork(work: NonNullable<AskOptions["work"]>): () => void;
  queuedWork(): number;
  onWorkQueue(listener: () => void): () => void;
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
   * What the task's checks made of a reply: `outcome` is the value read from it, or why it was refused (a sentence safe to show).
   * A value is returned (and the task's run of refusals ends); a refusal is thrown as INVALID. If the learner changed the task, the
   * error says that may be why, and from the second refusal in a row `onCustomFailing`'s listeners hear of it.
   */
  checked<T>(task: TaskId, outcome: T | string): T;
  /** Called with a changed task whose replies keep being refused. Returns the unsubscribe. */
  onCustomFailing(listener: (task: TaskId) => void): () => void;
  /** One reply from `tier`'s model with `system` as it is: for the diagnostics page, which is no task. */
  askTier(tier: Tier, system: string, messages: readonly ChatMessage[], options?: AskOptions): Completion;
  /** What the learner changed about each task on this device. */
  taskSettings(): Promise<TaskSettings>;
  /** Moves a task to another tier or a model of its own; null puts it back on its own tier. Rejects with INVALID for a task, tier or provider that does not exist. */
  setTaskModel(task: TaskId, model: TaskModel | null): Promise<void>;
  /** Replaces a task's instructions (kept as `cleanInstructions` says); null, blank or the default text puts the default back. A task that follows another's instructions has none of its own: INVALID. */
  setTaskInstructions(task: TaskId, instructions: string | null): Promise<void>;
  /** Every task back to its tier and its default instructions. */
  resetTasks(): Promise<void>;
  providers(check?: boolean): Promise<ProviderStatus[]>;
  setProvider(id: ProviderId, patch: ProviderPatch): Promise<void>;
  signIn(id: Exclude<ProviderId, "openai">): Promise<void>;
  tiers(): Promise<Tiers>;
  setTier(tier: Tier, choice: ModelChoice | null): Promise<void>;
  /** Whether a reply's thoughts may be shown to the learner (per device; on unless turned off). */
  showThinking(): Promise<boolean>;
  setShowThinking(on: boolean): Promise<void>;
  /** What each provider in use reports about its plan's usage (never estimated; the port reads it without a prompt); `refresh` is read again now. */
  usage(refresh?: ProviderId): Promise<ProviderUsage[]>;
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
export function resolveTask(tasks: TaskTable, tiers: Tiers, settings: TaskSettings, task: TaskId): ModelChoice | null {
  const chosen = settings[task]?.model;
  if (chosen === undefined) return tierChoice(tiers, tasks.info(task).tier);
  return typeof chosen === "string" ? tierChoice(tiers, chosen) : chosen;
}

/** The tier whose model answers `task`, or null when the task has a model of its own. A tier with none falls back to Standard, as `resolveTask` does. */
export function resolveTier(tasks: TaskTable, tiers: Tiers, settings: TaskSettings, task: TaskId): Tier | null {
  const chosen = settings[task]?.model;
  if (typeof chosen === "object") return null;
  const tier = chosen ?? tasks.info(task).tier;
  return tiers[tier] ? tier : "standard";
}

/** The providers some tier or task points at, in the providers' order: the ones whose usage the learner cares about. */
export function providersInUse(tiers: Tiers, settings: TaskSettings): ProviderId[] {
  const used = new Set<ProviderId>([...TIERS.map((t) => tiers[t]?.provider), ...Object.values(settings).map((s) => (typeof s?.model === "object" ? s.model.provider : undefined))].filter((p): p is ProviderId => p !== undefined));
  return PROVIDER_IDS.filter((p) => used.has(p));
}

/** The models `askElsewhere` tries, in order: the task's own, then each tier's. */
export const checkCandidates = (tasks: TaskTable, tiers: Tiers, settings: TaskSettings, task: TaskId): ModelChoice[] =>
  [resolveTask(tasks, tiers, settings, task), ...TIERS.map((t) => tiers[t])].filter((c): c is ModelChoice => c !== null);

const NO_MODEL = "No model is chosen yet: pick one for the Standard tier.";
const WHERE = "Settings › Model › Customize by task";
/** Why a changed task's reply may have been refused: what was changed. */
const mayBeWhy = (setting: TaskSetting): string =>
  setting.instructions !== undefined && setting.model !== undefined
    ? `This task's instructions and model were changed in ${WHERE}, which may be why.`
    : setting.instructions !== undefined
      ? `This task's instructions were changed in ${WHERE}, which may be why.`
      : `This task was moved to another model in ${WHERE}, which may be why.`;
/** Failures that mean the model itself cannot be reached, which a task's own model choice may explain. */
const UNREACHABLE: readonly string[] = ["OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP", "INVALID"];

/** What was changed about `task` as it is sent (its model, and the instructions it is sent with), or null if nothing was. */
function changed(tasks: TaskTable, s: TaskSettings, task: TaskId): TaskSetting | null {
  const model = s[task]?.model;
  const instructions = s[tasks.instructionsTask(task)]?.instructions;
  return model === undefined && instructions === undefined ? null : { ...(model !== undefined ? { model } : {}), ...(instructions !== undefined ? { instructions } : {}) };
}

/** A reply that waits for `start` and can be stopped before it has begun; `track` hears how it ended. */
function deferred<T>(track: CallTrack, start: (isStopped: () => boolean, began: (inner: { stop(): void }) => void) => Promise<T>): { result: Promise<T>; stop(): void } {
  let stopped = false;
  let inner: { stop(): void } | null = null;
  const result = guard(() => start(() => stopped, (i) => {
    inner = i;
    if (stopped) i.stop();
  }));
  result.then(
    () => track.end({ kind: "done" }),
    (e: unknown) => {
      const error = toModelError(e);
      track.end(error.code === "STOPPED" ? { kind: "stopped" } : { kind: "failed", code: error.code, reason: error.message });
    },
  );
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

/** What the feed says of the diagnostics page's calls, which are no task's. */
const DIAGNOSTICS: CallWords = { doing: () => "Trying a model", done: "Answered", asked: true };

/**
 * `tasks` is the task table (the core's entry assembles it from the prompt folders). `files` is the device folder, where
 * `tasks.json` is kept; without it (tests), task settings live only as long as this object. `activity` is the feed the calls are
 * told to (a fresh one, on a clock that stands still, if none is given).
 */
export function createModels(port: ModelsPort, tasks: TaskTable, files: DeviceFiles | null = null, activity: Activity = createActivity({ now: () => 0 })): Models {
  let held: TaskSettings = {};
  let writing: Promise<unknown> = Promise.resolve();
  const refusals = new Map<TaskId, number>();
  const listeners = new Set<(task: TaskId) => void>();
  let workSettings: WorkSettings = DEFAULT_WORK_SETTINGS;
  let workWriting: Promise<unknown> = Promise.resolve();
  const workListeners = new Set<(settings: WorkSettings) => void>();
  const workLoaded = (async () => {
    if (files) workSettings = parseWorkSettings(await files.readText(DEVICE_FILES.rules));
  })();
  const queueListeners = new Set<() => void>();
  const queueChanged = () => { for (const listener of [...queueListeners]) listener(); };
  const queuedWork = () => pending.filter((call) => workSettings.background || rank(call) === 0).length;
  const onWorkQueue = (listener: () => void) => {
    queueListeners.add(listener);
    return () => void queueListeners.delete(listener);
  };
  const tracking = (task: TaskId | "diagnostics", about?: About): CallTrack & { pause(): void } => {
    let current: CallTrack | null = null;
    const words = task === "diagnostics" ? DIAGNOSTICS : tasks.info(task).activity;
    return {
      chose(choice, tier) {
        current ??= activity.begin(task, words, about);
        current.chose(choice, tier);
      },
      status(status) { current?.status(status); },
      end(outcome) {
        if (!current && outcome.kind === "failed") current = activity.begin(task, words, about);
        current?.end(outcome);
        current = null;
      },
      pause() { current?.end({ kind: "stopped" }); current = null; },
    };
  };
  type Scheduled = {
    choice: ModelChoice;
    options: AskOptions;
    start(): Completion;
    pause(): void;
    resolve(value: string): void;
    reject(error: unknown): void;
    inner: Completion | null;
    stopped: boolean;
    suspended: boolean;
    started: boolean;
    order: number;
  };
  const pending: Scheduled[] = [];
  const active = new Set<Scheduled>();
  let workOrder = 0;
  const reservations = new Map<NonNullable<AskOptions["work"]>, number>();
  const rank = (call: Scheduled) => call.options.work?.rank() ?? 0;
  const pumpWork = () => {
    for (const call of active) {
      if (!workSettings.background && rank(call) > 0 && !call.suspended) {
        call.suspended = true;
        call.pause();
        call.inner?.stop();
      }
    }
    pending.sort((a, b) => rank(a) - rank(b) || a.order - b.order);
    for (const call of [...pending]) {
      if (active.size >= workSettings.callsAtOnce) break;
      // Do not start another Space's work while the Space on screen has relevant work,
      // even if there is spare capacity: that work can have another call immediately after this one.
      if (rank(call) >= 4 && (
        [...reservations.keys()].some((work) => work.rank() <= 3) ||
        [...active, ...pending].some((other) => other !== call && other.options.work && rank(other) <= 3)
      )) continue;
      const ahead = [...reservations].filter(([work, order]) => {
        if (work === call.options.work || [...active].some((running) => running.options.work === work) || pending.some((waiting) => waiting.options.work === work)) return false;
        const priority = work.rank();
        return priority < rank(call) || (priority === rank(call) && order < call.order);
      });
      if (active.size + ahead.length >= workSettings.callsAtOnce) continue;
      if (rank(call) > 0 && [...active].filter((running) => rank(running) > 0).length + ahead.filter(([work]) => work.rank() > 0).length >= workSettings.callsAtOnce - 1) continue;
      if (rank(call) > 0 && (!workSettings.background || [...active].filter((c) => rank(c) > 0).length >= workSettings.callsAtOnce - 1)) continue;
      if ([...active].filter((c) => c.choice.provider === call.choice.provider).length >= 3) continue;
      pending.splice(pending.indexOf(call), 1);
      active.add(call);
      call.suspended = false;
      try {
        if (call.started) call.options.onRestart?.();
        call.started = true;
        call.inner = call.start();
        call.inner.result.then(
          (value) => finish(call, null, value),
          (error: unknown) => finish(call, error),
        );
      } catch (error) {
        finish(call, error);
      }
    }
    const first = pending.find((call) => rank(call) <= 2);
    if (first && workSettings.background) {
      const other = [...active].find((call) => !call.suspended && ((rank(first) === 0 && rank(call) > 0 && call.choice.provider === first.choice.provider && [...active].filter((c) => c.choice.provider === first.choice.provider).length >= 3) || (rank(call) >= 4 && (active.size >= workSettings.callsAtOnce || (rank(first) > 0 && [...active].filter((c) => rank(c) > 0).length >= workSettings.callsAtOnce - 1) || ([...active].filter((c) => c.choice.provider === first.choice.provider).length >= 3 && call.choice.provider === first.choice.provider)))));
      if (other) {
        other.suspended = true;
        other.pause();
        other.inner?.stop();
      }
    }
    queueChanged();
  };
  const finish = (call: Scheduled, error: unknown, value?: string) => {
    active.delete(call);
    call.inner = null;
    if (call.stopped) call.reject(new ModelError("STOPPED", "Stopped."));
    else if (call.suspended) pending.push(call);
    else if (error !== null) call.reject(error);
    else call.resolve(value!);
    pumpWork();
  };
  const schedule = (choice: ModelChoice, options: AskOptions, start: () => Completion, pause: () => void): Completion => {
    let call: Scheduled;
    const result = new Promise<string>((resolve, reject) => {
      call = { choice, options, start, pause, resolve, reject, inner: null, stopped: false, suspended: false, started: false, order: (options.work && reservations.get(options.work)) ?? ++workOrder };
      pending.push(call);
      pumpWork();
    });
    return {
      result,
      stop() {
        if (call.stopped) return;
        call.stopped = true;
        if (call.inner) call.inner.stop();
        else {
          const at = pending.indexOf(call);
          if (at >= 0) pending.splice(at, 1);
          call.reject(new ModelError("STOPPED", "Stopped."));
          pumpWork();
        }
      },
    };
  };
  activity.watchQueue(queuedWork, onWorkQueue);

  const settings = async (): Promise<TaskSettings> => {
    await writing;
    if (files) held = parseTaskSettings(tasks, await files.readText(DEVICE_FILES.tasks));
    return held;
  };
  /** Changes the settings one at a time, as the file says now. */
  const change = (f: (s: TaskSettings) => TaskSettings): Promise<void> => {
    const run = writing.then(async () => {
      const before = files ? parseTaskSettings(tasks, await files.readText(DEVICE_FILES.tasks)) : held;
      held = f(before);
      if (files) await files.writeText(DEVICE_FILES.tasks, serializeTaskSettings(held));
    });
    writing = run.catch(() => undefined);
    return guard(() => run);
  };
  const known = (task: unknown): TaskId => {
    if (!tasks.has(task)) throw new ModelError("INVALID", "There is no such task.");
    return task;
  };

  /** One reply from `choice`. A model chosen for the task itself that cannot be reached says so, so the learner knows where to look. */
  const send = async (track: CallTrack & { pause(): void }, tier: Tier | null, choice: ModelChoice, task: string, system: string, messages: readonly ChatMessage[], options: AskOptions, began: (inner: Completion) => void, own = false): Promise<string> => {
    await workLoaded;
    const inner = schedule(choice, options, () => {
      track.chose(choice, tier);
      return port.complete({ model: choice, system, messages, task, ...(options.json ? { json: true } : {}) }, (text) => options.onText?.(text), (status: ModelStatus) => {
        track.status(status);
        options.onStatus?.(status);
      });
    }, () => track.pause());
    began(inner);
    try {
      return await inner.result;
    } catch (e) {
      const error = toModelError(e);
      if (!own || !UNREACHABLE.includes(error.code)) throw error;
      throw new ModelError(error.code, `${error.message} This task is set to run on its own model in ${WHERE}.`);
    }
  };
  /** The prompt sent for `task`: its instructions (or those of the task it follows), then the fixed part. */
  const promptOf = (s: TaskSettings, task: TaskId, system: SystemPrompt) => assemble(system, s[tasks.instructionsTask(task)]?.instructions ?? null);
  const ownModel = (s: TaskSettings, task: TaskId) => typeof s[task]?.model === "object";

  const ask: Models["ask"] = (task, system, messages, options = {}) => {
    const track = tracking(task, options.about);
    return deferred(track, async (stopped, began) => {
      const [tiers, s] = await Promise.all([port.tiers(), settings()]);
      const choice = resolveTask(tasks, tiers, s, task);
      if (!choice) throw new ModelError("NO_MODEL", NO_MODEL);
      if (stopped()) throw new ModelError("STOPPED", "Stopped.");
      return send(track, resolveTier(tasks, tiers, s, task), choice, task, promptOf(s, task, system), messages, options, began, ownModel(s, task));
    });
  };

  return {
    activity,
    queuedWork,
    onWorkQueue,
    reserveWork(work) {
      reservations.set(work, ++workOrder);
      pumpWork();
      return () => {
        reservations.delete(work);
        pumpWork();
      };
    },
    workSettings: () => guard(async () => {
      await workLoaded;
      await workWriting;
      return { ...workSettings };
    }),
    setWorkSettings: (value) => guard(async () => {
      if (!isWorkSettings(value)) throw new ModelError("INVALID", "Model work settings are invalid.");
      const next = { ...value };
      const run = workWriting.then(async () => {
        await workLoaded;
        if (files) {
          const text = await files.readText(DEVICE_FILES.rules);
          let existing: unknown;
          try { existing = JSON.parse(text ?? "{}"); } catch { existing = {}; }
          const object = typeof existing === "object" && existing !== null && !Array.isArray(existing) ? existing : {};
          await files.writeText(DEVICE_FILES.rules, `${JSON.stringify({ ...object, ...next }, null, 2)}\n`);
        }
        workSettings = next;
        pumpWork();
        for (const listener of [...workListeners]) listener({ ...next });
      });
      workWriting = run.catch(() => undefined);
      await run;
    }),
    onWorkSettings(listener) {
      workListeners.add(listener);
      return () => void workListeners.delete(listener);
    },
    refreshWork: pumpWork,
    ask,
    askElsewhere(task, notProvider, system, messages, options = {}) {
      const track = tracking(task, options.about);
      return deferred(track, async (stopped, began) => {
        const [tiers, s] = await Promise.all([port.tiers(), settings()]);
        const own = resolveTask(tasks, tiers, s, task);
        const elsewhere = checkCandidates(tasks, tiers, s, task).find((c) => refOf(c).provider !== notProvider);
        const use = elsewhere ?? own;
        if (!use) throw new ModelError("NO_MODEL", NO_MODEL);
        if (stopped()) throw new ModelError("STOPPED", "Stopped.");
        const mine = s[task]?.model;
        const text = await send(track, own && use.provider === own.provider && use.model === own.model ? resolveTier(tasks, tiers, s, task) : null, use, task, promptOf(s, task, system), messages, options, began, typeof mine === "object" && mine.provider === use.provider && mine.model === use.model);
        return { text, independent: elsewhere !== undefined, by: refOf(use) };
      });
    },
    checked<T>(task: TaskId, outcome: T | string): T {
      if (typeof outcome !== "string") {
        refusals.delete(task);
        return outcome;
      }
      const setting = changed(tasks, held, task);
      if (!setting) throw new ModelError("INVALID", outcome);
      const count = (refusals.get(task) ?? 0) + 1;
      refusals.set(task, count);
      if (count >= 2) for (const listener of [...listeners]) listener(task);
      throw new ModelError("INVALID", `${outcome} ${mayBeWhy(setting)}`);
    },
    onCustomFailing(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    askTier(tier, system, messages, options = {}) {
      const track = tracking("diagnostics", options.about);
      return deferred(track, async (stopped, began) => {
        const tiers = await port.tiers();
        const choice = tierChoice(tiers, tier);
        if (!choice) throw new ModelError("NO_MODEL", NO_MODEL);
        if (stopped()) throw new ModelError("STOPPED", "Stopped.");
        return send(track, tiers[tier] ? tier : "standard", choice, "diagnostics", system, messages, options, began);
      });
    },
    modelOf: (task) =>
      guard(async () => {
        const choice = resolveTask(tasks, await port.tiers(), await settings(), task);
        return choice ? refOf(choice) : null;
      }),
    taskSettings: () => guard(settings),
    setTaskModel: (task, model) =>
      guard(async () => {
        const id = known(task);
        const valid = model === null || (typeof model === "string" ? TIERS.includes(model) : PROVIDER_IDS.includes(model.provider) && isModelId(model.model.trim()));
        if (!valid) throw new ModelError("INVALID", "A task runs on a tier, or on a provider's model.");
        const kept = model === null || typeof model === "string" ? model : { provider: model.provider, model: model.model.trim() };
        refusals.clear();
        await change((s) => withTask(s, id, { model: kept }));
      }),
    setTaskInstructions: (task, instructions) =>
      guard(async () => {
        const id = known(task);
        const follows = tasks.info(id).follows;
        if (follows) throw new ModelError("INVALID", `This task follows the instructions of “${tasks.info(follows).name}”.`);
        const clean = instructions === null ? null : cleanInstructions(instructions);
        const kept = clean === null || clean === tasks.info(id).prompt.instructions ? null : clean;
        refusals.clear();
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
    showThinking: () => guard(() => port.showThinking()),
    setShowThinking: (on) => guard(() => port.setShowThinking(on)),
    usage: (refresh) =>
      guard(async () => {
        // Only the providers something points at are read: one installed and never used costs nothing.
        const inUse = providersInUse(await port.tiers(), await settings());
        return refresh === undefined ? port.usage(inUse) : port.usage(inUse, refresh);
      }),
  };
}
