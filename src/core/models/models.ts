/**
 * The models/ folder owns every call to a language model that is not a prompt:
 * which model answers a task (models, tiers, tasks, task-settings), the
 * learner's settings for them and their words (customize, providers, usage,
 * model-work-settings), the one error a reply fails with (model-error), the
 * feed of calls the status bar shows (activity), when each call runs
 * (scheduler) and a streamed reply as the work that asks uses it (streamed).
 * What a model is asked lives with the work that asks it (drafting/,
 * teaching/, grading/, tutor/).
 *
 * Models: what the rest of the core uses to get a reply from a language
 * model. It is given the task table (the core's entry assembles it from the
 * prompt folders' rows), so it names no task of its own. A section says what
 * it is doing (`task`, a row of the table), gives the task's system prompt
 * and the conversation, and gets text back, whole or piece by piece.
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
 * Every call, once its model is chosen, waits for its turn at the scheduler
 * (scheduler.ts: how many at once, per provider, and in what order); once it
 * starts it runs to its end unless its caller stops it.
 *
 * Also the one place every call is seen, so it feeds the model work feed
 * (`activity`, activity.ts): each call's task, what it is for (`about`),
 * whether it was asked for or prepared ahead, the model and tier chosen, its
 * status and how it ended. No content goes there.
 *
 * A caller may rely on: `ask` never throws, it returns a reply whose `result`
 * rejects; `stop()` is safe at any moment, including before the reply has
 * started; a custom prompt goes nowhere but the provider that answers the
 * task; and no provider, key or address is visible here.
 */
import { RECORD_PROVIDER, type ModelRef } from "../types";
import type { ChatMessage, Completion, DeviceFiles, ModelChoice, ModelErrorCode, ModelStatus, ModelsPort, ProviderId, ProviderStatus, ProviderUsage, Tier, Tiers } from "../port";
import { PROVIDER_IDS, TIERS, isModelId } from "../port";
import { DEVICE_FILES } from "../device/device-files";
import { createCallLog, summarize, type TaskCalls } from "./call-log";
import { ModelError, Refusal, toModelError } from "./model-error";
import { createActivity, type Activity, type CallProgress, type CallTrack, type Waiting } from "./activity";
import { assemble, type About, type CallWords, type SystemPrompt, type TaskId, type TaskTable } from "./tasks";
import { cleanInstructions, parseTaskSettings, serializeTaskSettings, withTask, type TaskModel, type TaskSetting, type TaskSettings } from "./task-settings";
import { DEFAULT_WORK_SETTINGS, isWorkSettings, mergeWorkSettings, parseWorkSettings, type WorkSettings } from "./model-work-settings";
import { createScheduler, NEAR, nearSpace, type CallRequest, type Work } from "./scheduler";

export { ModelError, Refusal, toModelError, NEAR, nearSpace };
export type { Work };

export interface AskOptions<T = string> {
  /** Each piece of the reply as it is written. */
  readonly onText?: (text: string) => void;
  /** How far the reply is, as its caller reads what it has had so far: asked after each piece has gone to `onText`, for the model work feed. */
  readonly progress?: () => CallProgress | null;
  /** What the model is doing before and while it writes (thinking, writing, and the seconds so far); no content. */
  readonly onStatus?: (status: ModelStatus) => void;
  /** What the call is for, for the model work feed (a title, a count, the idea's ids): never prompt text. */
  readonly about?: About;
  /** The work it belongs to: who asked for it and how near it is (scheduler.ts). None: the learner asked for it, on what is on screen. */
  readonly work?: Work;
  /**
   * The task's checks: the value read from the whole reply (`by` answered it), or why it was refused: a sentence safe to show, or a
   * `Refusal` when the caller recovers from it. A value is the reply's (and the task's run of refusals ends); a refusal rejects it as
   * INVALID, with a `Refusal`'s reason. If the learner changed the task as it was sent, the error's message says that may be why
   * (the reason stays as it was), and from the second refusal in a row `onCustomFailing`'s listeners hear of it. A refusal is the
   * task's, not the call's: the model work feed says the call was answered. None: the value is the text as written.
   */
  readonly read?: (text: string, by: ModelRef) => T | string | Refusal;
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

/** One reply under way for a task: the value read from it, and the model that answered it, as resolved for this very call. */
interface Reply<T> {
  readonly result: Promise<{ readonly value: T; readonly by: ModelRef }>;
  stop(): void;
}

/** A reply from a model on another provider than the one named, if any tier has one. */
interface ElsewhereReply<T> {
  readonly result: Promise<{ readonly value: T; readonly independent: boolean; readonly by: ModelRef }>;
  stop(): void;
}

export interface Models {
  /** Every call made through this object, as it happens (activity.ts). */
  readonly activity: Activity;
  /** This device's work settings; rejects while their file cannot be read (calls run on the defaults meanwhile), and reads it again when next asked. */
  workSettings(): Promise<WorkSettings>;
  setWorkSettings(settings: WorkSettings): Promise<void>;
  onWorkSettings(listener: (settings: WorkSettings) => void): () => void;
  /** Order the waiting line again: the learner moved, or work turned from prepared ahead to asked for. */
  refreshWork(): void;
  /** Keep a multi-call job's place in the waiting line between its calls, without taking a model slot. */
  reserveWork(work: Work): () => void;
  /**
   * One reply for `task`, from the model that answers it (`resolveTask`), with `system` sent as the task's prompt (`assemble`, with the learner's instructions if they changed them).
   * `by` is the model that was asked, chosen once for this call, so a record of who answered cannot differ from who did even if the learner changes the task meanwhile.
   */
  ask<T = string>(task: TaskId, system: SystemPrompt, messages: readonly ChatMessage[], options?: AskOptions<T>): Reply<T>;
  /**
   * One reply for `task` from a model on a different provider than `notProvider`, so a check is not made by the one that wrote,
   * chosen by `resolveElsewhere` with the providers as they are now; `independent` is false when none on another provider is on.
   */
  askElsewhere<T = string>(task: TaskId, notProvider: ProviderId, system: SystemPrompt, messages: readonly ChatMessage[], options?: AskOptions<T>): ElsewhereReply<T>;
  /** Called with a changed task whose replies keep being refused. Returns the unsubscribe. */
  onCustomFailing(listener: (task: TaskId) => void): () => void;
  /** One reply from `tier`'s model with `system` as it is: for the diagnostics page, which is no task. */
  askTier(tier: Tier, system: string, messages: readonly ChatMessage[], options?: Omit<AskOptions, "read">): Completion;
  /** What the learner changed about each task on this device. */
  taskSettings(): Promise<TaskSettings>;
  /** Moves a task to another tier or a model of its own; null puts it back on its own tier. Rejects with INVALID for a task, tier or provider that does not exist. */
  setTaskModel(task: TaskId, model: TaskModel | null): Promise<void>;
  /** Replaces a task's instructions (kept as `cleanInstructions` says); null, blank or the default text puts the default back. A task that follows another's instructions has none of its own: INVALID. */
  setTaskInstructions(task: TaskId, instructions: string | null): Promise<void>;
  /** One task back to its tier and its default instructions, in one write, so it is never half reset (a task that follows another's instructions keeps that task's). INVALID for a task that does not exist. */
  resetTask(task: TaskId): Promise<void>;
  /** Every task back to its tier and its default instructions. */
  resetTasks(): Promise<void>;
  /** The tiers' models, as the port keeps them (the core reads them: whether a model is chosen at all, the providers in use). The other model settings are the port's, read and changed there. */
  tiers(): Promise<Tiers>;
  /** What each provider in use reports about its plan's usage (never estimated; the port reads it without a prompt); `refresh` is read again now. */
  usage(refresh?: ProviderId): Promise<ProviderUsage[]>;
  /** The device's call log summed up per task (call-log.ts): for the diagnostics page, never the learner's. Empty without a device folder. */
  calls(): Promise<TaskCalls[]>;
}

const guard = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    throw toModelError(e);
  }
};

/** A model as the record names it (the port's `claude` is the record's `claude-code`): for a value written to the record. */
export const refOf = (choice: ModelChoice): ModelRef => ({ provider: RECORD_PROVIDER[choice.provider], model: choice.model });

/** The provider a model the record names is on, as the port names it: for a value read from the record. */
export const providerOf = (ref: ModelRef): ProviderId => PROVIDER_IDS.find((id) => RECORD_PROVIDER[id] === ref.provider)!;

/** Who answers a call: the model, and the label the call log and the feed get (the tier whose model it is, "own" for a task's own model, null for another tier's model checking elsewhere). */
interface Answerer {
  readonly model: ModelChoice;
  readonly label: Tier | "own" | null;
}

/** `tier`'s model, and the tier it is: a tier with no model of its own uses Standard's (the one place that rule is). Null if neither has one. */
function tierAnswerer(tiers: Tiers, tier: Tier): Answerer | null {
  const label = tiers[tier] ? tier : "standard";
  const model = tiers[label];
  return model ? { model, label } : null;
}

/** Who answers `task`: the learner's choice for it if any (a tier, or a model of its own), else its own tier (`tierAnswerer`). Null if no model is chosen. */
export function resolveTask(tasks: TaskTable, tiers: Tiers, settings: TaskSettings, task: TaskId): Answerer | null {
  const chosen = settings[task]?.model;
  return typeof chosen === "object" ? { model: chosen, label: "own" } : tierAnswerer(tiers, chosen ?? tasks.info(task).tier);
}

/**
 * Who checks `task`'s work on another provider than `notProvider`, so the check is not made by the one that wrote: the task's
 * own model first, then each tier's, passing over a provider `statuses` says is turned off (it would only refuse; null, not yet
 * known, passes over none). If none is elsewhere, the first on a provider that is on answers (the task's own model if every one
 * is off) and `independent` is false. The task's own answerer keeps its label; another tier's model checking elsewhere has none.
 * The one rule for both the check and Settings' warning about it (customize.ts). Null if no model is chosen.
 */
export function resolveElsewhere(tasks: TaskTable, tiers: Tiers, settings: TaskSettings, statuses: readonly ProviderStatus[] | null, task: TaskId, notProvider: ProviderId): (Answerer & { readonly independent: boolean }) | null {
  const own = resolveTask(tasks, tiers, settings, task);
  const off = new Set((statuses ?? []).filter((p) => !p.enabled).map((p) => p.id));
  const on = [own?.model ?? null, ...TIERS.map((t) => tiers[t])].filter((c): c is ModelChoice => c !== null && !off.has(c.provider));
  const elsewhere = on.find((c) => c.provider !== notProvider);
  const use = elsewhere ?? on[0] ?? own?.model;
  if (!use) return null;
  const label = own && use.provider === own.model.provider && use.model === own.model.model ? own.label : null;
  return { model: use, label, independent: elsewhere !== undefined };
}

/** The providers some tier or task points at, in the providers' order: the ones whose usage the learner cares about. */
export function providersInUse(tiers: Tiers, settings: TaskSettings): ProviderId[] {
  const used = new Set<ProviderId>([...TIERS.map((t) => tiers[t]?.provider), ...Object.values(settings).map((s) => (typeof s?.model === "object" ? s.model.provider : undefined))].filter((p): p is ProviderId => p !== undefined));
  return PROVIDER_IDS.filter((p) => used.has(p));
}

/** Why a call fails as NO_MODEL (Settings' menu for Standard then says tiers.ts's `CHOOSE_A_MODEL`). */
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
const UNREACHABLE: readonly ModelErrorCode[] = ["OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP", "INVALID"];

/** What was changed about `task` as it is sent (its model, and the instructions it is sent with), or null if nothing was. */
function changed(tasks: TaskTable, s: TaskSettings, task: TaskId): TaskSetting | null {
  const model = s[task]?.model;
  const instructions = s[tasks.instructionsTask(task)]?.instructions;
  return model === undefined && instructions === undefined ? null : { ...(model !== undefined ? { model } : {}), ...(instructions !== undefined ? { instructions } : {}) };
}

/** A reply that waits for `start` and can be stopped before it has begun; `track` hears how it ended. */
function deferred<T>(track: Pick<CallTrack, "end">, start: (isStopped: () => boolean, began: (inner: { stop(): void }) => void) => Promise<T>): { result: Promise<T>; stop(): void } {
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

/** One call as the feed hears of it: what it is for (told while it waits), then its start, status and end, and when it is asked for. */
type Track = Omit<CallTrack, "chose"> & { readonly purpose: Omit<Waiting, "asked">; chose(model: ModelChoice, tier: Tier | null, asked: boolean): void };

/** What the feed says of the diagnostics page's calls, which are no task's. */
const DIAGNOSTICS: CallWords = { doing: () => "Trying a model", done: "Answered" };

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
  /**
   * The device's work settings, read once a read succeeds (or a change is kept): a read that fails is not kept, so the next
   * asking reads again. Until then `workSettings` is the defaults, which the scheduler runs calls on.
   */
  let workKnown = false;
  let workReading: Promise<void> | null = null;
  const loadWork = (): Promise<void> => {
    if (workKnown || !files) return Promise.resolve();
    workReading ??= files.readText(DEVICE_FILES.rules).then(
      (text) => {
        if (workKnown) return;
        workSettings = parseWorkSettings(text);
        workKnown = true;
        scheduler.refresh();
      },
      (e: unknown) => {
        workReading = null;
        throw e;
      },
    );
    return workReading;
  };
  const tracking = (task: TaskId | "diagnostics", about?: About, work?: Work): Track => {
    let current: CallTrack | null = null;
    const words = task === "diagnostics" ? DIAGNOSTICS : tasks.info(task).activity;
    return {
      purpose: { task, words, about: about ?? {} },
      chose(choice, tier, asked) {
        current ??= activity.begin(task, words, about, asked);
        current.chose(choice, tier);
      },
      status(status) { current?.status(status); },
      progress(progress) { current?.progress(progress); },
      asked() { current?.asked(); },
      end(outcome) {
        if (!current && outcome.kind === "failed") current = activity.begin(task, words, about, !work || work.asked());
        current?.end(outcome);
        current = null;
      },
    };
  };
  const scheduler = createScheduler(() => workSettings);
  /** What each call at the scheduler is for, by the request it was scheduled with: the feed words the ones that wait. */
  const purposes = new WeakMap<CallRequest, Omit<Waiting, "asked">>();
  activity.watchQueue(
    () => scheduler.waiting().flatMap((w) => {
      const purpose = purposes.get(w.request);
      return purpose ? [{ ...purpose, asked: w.asked }] : [];
    }),
    scheduler.onQueue,
  );
  /** Calls running that were prepared ahead: the feed hears when the learner asks for their work (every turn is a chance to). */
  const aheadRunning = new Map<Track, Work>();
  scheduler.onQueue(() => {
    for (const [track, work] of [...aheadRunning]) {
      if (!work.asked()) continue;
      aheadRunning.delete(track);
      track.asked();
    }
  });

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

  /**
   * One reply from `answerer`'s model. The task's row says whether one JSON value is asked for (unless its reply is text) and
   * whether its thoughts may be shown; the diagnostics page's calls are no task's: text, and no thoughts. A model chosen for the
   * task itself that cannot be reached says so, so the learner knows where to look.
   */
  const send = async (track: Track, answerer: Answerer, task: TaskId | "diagnostics", system: string, messages: readonly ChatMessage[], options: Omit<AskOptions, "read">, began: (inner: Completion) => void): Promise<string> => {
    const { model: choice, label } = answerer;
    const row = task === "diagnostics" ? null : tasks.info(task);
    // Settings that cannot be read are Settings' to say (`workSettings` rejects); a call runs on the defaults meanwhile.
    await loadWork().catch(() => undefined);
    const work = options.work;
    const request: CallRequest = { provider: choice.provider, ...(work ? { work } : {}) };
    purposes.set(request, track.purpose);
    const inner = scheduler.schedule(request, () => {
      const asked = !work || work.asked();
      track.chose(choice, label === "own" ? null : label, asked);
      if (!asked) aheadRunning.set(track, work);
      return port.complete({ model: choice, system, messages, task, ...(label !== null ? { tier: label } : {}), ...(row && row.json !== false ? { json: true } : {}), ...(row?.thoughts ? { thoughts: true } : {}) }, (text) => {
        options.onText?.(text);
        if (options.progress) track.progress(options.progress());
      }, (status: ModelStatus) => {
        track.status(status);
        options.onStatus?.(status);
      });
    });
    began(inner);
    try {
      return await inner.result;
    } catch (e) {
      const error = toModelError(e);
      if (label !== "own" || !UNREACHABLE.includes(error.code)) throw error;
      throw new ModelError(error.code, `${error.message} This task is set to run on its own model in ${WHERE}.`);
    } finally {
      aheadRunning.delete(track);
    }
  };
  /** The prompt sent for `task`: its instructions (or those of the task it follows), then the fixed part. */
  const promptOf = (s: TaskSettings, task: TaskId, system: SystemPrompt) => assemble(system, s[tasks.instructionsTask(task)]?.instructions ?? null);
  /** What the task's checks made of a reply (`AskOptions.read`), judged by the settings `sent` it was sent with. */
  const checked = <T>(task: TaskId, sent: TaskSettings, outcome: T | string | Refusal): T => {
    if (typeof outcome !== "string" && !(outcome instanceof Refusal)) {
      refusals.delete(task);
      return outcome as T;
    }
    const [why, reason] = typeof outcome === "string" ? [outcome, null] : [outcome.why, outcome.reason];
    const setting = changed(tasks, sent, task);
    if (!setting) throw new ModelError("INVALID", why, reason);
    const count = (refusals.get(task) ?? 0) + 1;
    refusals.set(task, count);
    if (count >= 2) for (const listener of [...listeners]) listener(task);
    throw new ModelError("INVALID", `${why} ${mayBeWhy(setting)}`, reason);
  };
  /** `call`'s reply with its value: read by `read` once the call has ended (so the feed counts it answered), else the text. */
  const reading = <T, R extends { readonly text: string; readonly by: ModelRef; readonly sent: TaskSettings }>(task: TaskId, read: AskOptions<T>["read"], call: { result: Promise<R>; stop(): void }) => {
    const result = call.result.then(({ text, sent, ...rest }) => ({ ...rest, value: read ? checked(task, sent, read(text, rest.by)) : (text as T) }));
    // A reply nobody awaits (stopped, then forgotten) must not be an unhandled rejection.
    result.catch(() => undefined);
    return { result, stop: call.stop };
  };

  const ask: Models["ask"] = (task, system, messages, options = {}) => {
    const track = tracking(task, options.about, options.work);
    return reading(task, options.read, deferred(track, async (stopped, began) => {
      const [tiers, s] = await Promise.all([port.tiers(), settings()]);
      const answerer = resolveTask(tasks, tiers, s, task);
      if (!answerer) throw new ModelError("NO_MODEL", NO_MODEL);
      if (stopped()) throw new ModelError("STOPPED", "Stopped.");
      const text = await send(track, answerer, task, promptOf(s, task, system), messages, options, began);
      return { text, by: refOf(answerer.model), sent: s };
    }));
  };

  return {
    activity,
    reserveWork: scheduler.reserve,
    workSettings: () => guard(async () => {
      await loadWork();
      await workWriting;
      return { ...workSettings };
    }),
    setWorkSettings: (value) => guard(async () => {
      if (!isWorkSettings(value)) throw new ModelError("INVALID", "Model work settings are invalid.");
      const next = { ...value };
      const run = workWriting.then(async () => {
        if (files) await files.writeText(DEVICE_FILES.rules, mergeWorkSettings(await files.readText(DEVICE_FILES.rules), next));
        workSettings = next;
        workKnown = true;
        scheduler.refresh();
        for (const listener of [...workListeners]) listener({ ...next });
      });
      workWriting = run.catch(() => undefined);
      await run;
    }),
    onWorkSettings(listener) {
      workListeners.add(listener);
      return () => void workListeners.delete(listener);
    },
    refreshWork: scheduler.refresh,
    ask,
    askElsewhere(task, notProvider, system, messages, options = {}) {
      const track = tracking(task, options.about, options.work);
      return reading(task, options.read, deferred(track, async (stopped, began) => {
        const [tiers, s, statuses] = await Promise.all([port.tiers(), settings(), port.providers()]);
        const checker = resolveElsewhere(tasks, tiers, s, statuses, task, notProvider);
        if (!checker) throw new ModelError("NO_MODEL", NO_MODEL);
        if (stopped()) throw new ModelError("STOPPED", "Stopped.");
        const text = await send(track, checker, task, promptOf(s, task, system), messages, options, began);
        return { text, independent: checker.independent, by: refOf(checker.model), sent: s };
      }));
    },
    onCustomFailing(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    askTier(tier, system, messages, options = {}) {
      const track = tracking("diagnostics", options.about, options.work);
      return deferred(track, async (stopped, began) => {
        const answerer = tierAnswerer(await port.tiers(), tier);
        if (!answerer) throw new ModelError("NO_MODEL", NO_MODEL);
        if (stopped()) throw new ModelError("STOPPED", "Stopped.");
        return send(track, answerer, "diagnostics", system, messages, options, began);
      });
    },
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
    resetTask: (task) =>
      guard(async () => {
        const id = known(task);
        refusals.clear();
        await change((s) => withTask(s, id, { model: null, instructions: null }));
      }),
    resetTasks: () =>
      guard(async () => {
        refusals.clear();
        await change(() => ({}));
      }),
    tiers: () => guard(() => port.tiers()),
    usage: (refresh) =>
      guard(async () => {
        // Only the providers something points at are read: one installed and never used costs nothing.
        const inUse = providersInUse(await port.tiers(), await settings());
        return refresh === undefined ? port.usage(inUse) : port.usage(inUse, refresh);
      }),
    calls: async () => (files ? summarize(await createCallLog(files).read()) : []),
  };
}
