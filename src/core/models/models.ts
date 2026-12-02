/**
 * Every call to a language model that is not a prompt: which model answers a task, the learner's settings for it, and
 * the feed of calls the status bar shows. What a model is asked lives with the work that asks it.
 *
 * `Models` is four parts, each given only to who needs it: `asking` (a reply for a task, whole or piece by piece),
 * `settings` (model-settings.ts), `work` (model-work.ts) and `diagnostics` (a tier tried with no task, and the call
 * log). Asking is given the task table, so it names no task of its own.
 *
 * Hides, in one place each: which model answers a task (the learner's choice for it, else its tier, and a tier with no
 * model uses Standard's); the system prompt sent (the learner's instructions if changed, then the task's fixed
 * contract, always last); and the shape of a failure (every rejection is a `ModelError` with a code, whatever crossed
 * the bridge).
 *
 * Callers may rely on: `ask` never throws, it returns a reply whose `result` rejects; `stop()` is safe at any moment,
 * including before the reply has started; a custom prompt goes nowhere but the provider that answers the task; no
 * provider, key or address is visible here; and no content reaches the feed.
 */
import { RECORD_PROVIDER, type ModelRef } from "../types";
import type {
  ChatMessage,
  Completion,
  DeviceFiles,
  ModelChoice,
  ModelErrorCode,
  ModelStatus,
  ModelsPort,
  ProviderId,
  ProviderStatus,
  Tier,
  Tiers,
} from "../port";
import { PROVIDER_IDS, TIERS } from "../port";
import { createCallLog, summarize, type TaskCalls } from "./call-log";
import { ModelError, Refusal, guard, toModelError } from "./model-error";
import type { CallProgress } from "./activity";
import { assemble, type About, type CallWords, type SystemPrompt, type TaskId, type TaskTable } from "./tasks";
import type { TaskSettings } from "./task-settings";
import { createModelSettings, CUSTOMIZE_BY_TASK, type ModelSettings } from "./model-settings";
import { createModelWork, type ModelWork, type Purpose, type WorkCall } from "./model-work";
import { NEAR, nearSpace, type Demand, type Work } from "./scheduler";

export { ModelError, Refusal, toModelError, NEAR, nearSpace };
export type { Demand, Work };

export interface AskOptions<T = string> {
  /** Each piece of the reply as it is written. */
  readonly onText?: (text: string) => void;
  /** How far the reply is, as its caller reads what it has had so far: asked after each piece has gone to `onText`. */
  readonly progress?: () => CallProgress | null;
  /** What the model is doing before and while it writes (thinking, writing, and the seconds so far); no content. */
  readonly onStatus?: (status: ModelStatus) => void;
  /** What the call is for, for the model work feed (a title, a count, the idea's ids): never prompt text. */
  readonly about?: About;
  /**
   * The work it belongs to: who asked for it and how near it is (scheduler.ts). None: the learner asked, on what is on
   * screen.
   */
  readonly work?: Work;
  /**
   * The task's checks: the value read from the whole reply (`by` answered it), or a `Refusal` saying why it was
   * refused, which rejects the reply as INVALID. A refusal is the task's, not the call's: the feed still says the call
   * was answered. None: the value is the text as written.
   */
  readonly read?: (text: string, by: ModelRef) => T | Refusal;
}

/**
 * An `onStatus` that tells `listener` only the thoughts, and only when they changed. The main process sends none unless
 * the learner allows it.
 */
export function onThoughts(listener: (thoughts: string) => void): (status: ModelStatus) => void {
  let last = "";
  return (status) => {
    if (status.thoughts === undefined || status.thoughts === last) return;
    last = status.thoughts;
    listener(last);
  };
}

/**
 * One reply under way for a task: the value read from it, and the model that answered it, as resolved for this call.
 */
interface Reply<T> {
  readonly result: Promise<{ readonly value: T; readonly by: ModelRef }>;
  stop(): void;
}

/** A reply from a model on another provider than the one named, if any tier has one. */
interface ElsewhereReply<T> {
  readonly result: Promise<{ readonly value: T; readonly independent: boolean; readonly by: ModelRef }>;
  stop(): void;
}

/** Replies from language models, for the work that asks for them. */
export interface Asking {
  /**
   * One reply for `task`, from the model that answers it (`resolveTask`), with `system` sent as the task's prompt.
   * `by` is chosen once for this call, so a record of who answered cannot differ from who did.
   */
  ask<T = string>(
    task: TaskId,
    system: SystemPrompt,
    messages: readonly ChatMessage[],
    options?: AskOptions<T>,
  ): Reply<T>;
  /**
   * One reply for `task` from a model on another provider than `notProvider`, so a check is not made by the one that
   * wrote (`resolveElsewhere`); `independent` is false when no other provider is on.
   */
  askElsewhere<T = string>(
    task: TaskId,
    notProvider: ProviderId,
    system: SystemPrompt,
    messages: readonly ChatMessage[],
    options?: AskOptions<T>,
  ): ElsewhereReply<T>;
}

/** What the diagnostics page reads and tries: never the learner's. */
export interface ModelDiagnostics {
  /** One reply from `tier`'s model with `system` as it is, for no task. */
  askTier(tier: Tier, system: string, messages: readonly ChatMessage[], options?: Omit<AskOptions, "read">): Completion;
  /** The device's call log summed up per task (call-log.ts). Empty without a device folder. */
  calls(): Promise<TaskCalls[]>;
}

/** The four parts, for the core's entry and the workspace to hand each to who needs it. */
export interface Models {
  readonly asking: Asking;
  /** Which model answers what, as the learner chose (model-settings.ts). */
  readonly settings: ModelSettings;
  /** When the calls run, under this device's work settings, and the feed that shows them (model-work.ts). */
  readonly work: ModelWork;
  readonly diagnostics: ModelDiagnostics;
}

/** A model as the record names it (the port's `claude` is the record's `claude-code`). */
export const refOf = (choice: ModelChoice): ModelRef => ({
  provider: RECORD_PROVIDER[choice.provider],
  model: choice.model,
});

/** The provider a model the record names is on, as the port names it. */
export const providerOf = (ref: ModelRef): ProviderId => {
  const provider = PROVIDER_IDS.find((id) => RECORD_PROVIDER[id] === ref.provider);
  if (provider === undefined) throw new Error(`No provider is recorded as ${ref.provider}.`);
  return provider;
};

/**
 * Who answers a call: the model, and the label for the call log and feed (a tier, "own", or null when checking
 * elsewhere).
 */
interface Answerer {
  readonly model: ModelChoice;
  readonly label: Tier | "own" | null;
}

/** `tier`'s model, and the tier it is: a tier with no model of its own uses Standard's. Null if neither has one. */
function tierAnswerer(tiers: Tiers, tier: Tier): Answerer | null {
  const label = tiers[tier] ? tier : "standard";
  const model = tiers[label];
  return model ? { model, label } : null;
}

/** Who answers `task`: the learner's choice for it if any, else its own tier. Null if no model is chosen. */
export function resolveTask(tasks: TaskTable, tiers: Tiers, settings: TaskSettings, task: TaskId): Answerer | null {
  const chosen = settings[task]?.model;
  return typeof chosen === "object"
    ? { model: chosen, label: "own" }
    : tierAnswerer(tiers, chosen ?? tasks.info(task).tier);
}

/**
 * Who checks `task`'s work on another provider than `notProvider`: the task's own model first, then each tier's,
 * passing over a provider `statuses` says is off. If none is elsewhere, the first provider that is on answers and
 * `independent` is false. The one rule for both the check and Settings' warning about it (customize.ts).
 */
export function resolveElsewhere(
  tasks: TaskTable,
  tiers: Tiers,
  settings: TaskSettings,
  statuses: readonly ProviderStatus[] | null,
  task: TaskId,
  notProvider: ProviderId,
): (Answerer & { readonly independent: boolean }) | null {
  const own = resolveTask(tasks, tiers, settings, task);
  const off = new Set((statuses ?? []).filter((p) => !p.enabled).map((p) => p.id));
  const on = [own?.model ?? null, ...TIERS.map((t) => tiers[t])].filter(
    (c): c is ModelChoice => c !== null && !off.has(c.provider),
  );
  const elsewhere = on.find((c) => c.provider !== notProvider);
  const use = elsewhere ?? on[0] ?? own?.model;
  if (!use) return null;
  const label = own && use.provider === own.model.provider && use.model === own.model.model ? own.label : null;
  return { model: use, label, independent: elsewhere !== undefined };
}

/** Why a call fails as NO_MODEL (Settings' menu for Standard then says tiers.ts's `CHOOSE_A_MODEL`). */
const NO_MODEL = "No model is chosen yet: pick one for the Standard tier.";
/** Failures that mean the model itself cannot be reached, which a task's own model choice may explain. */
const UNREACHABLE: readonly ModelErrorCode[] = ["OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP", "INVALID"];

/** A reply that waits for `start` and can be stopped before it has begun; `call` hears how it ended. */
function deferred<T>(
  call: Pick<WorkCall, "end">,
  start: (isStopped: () => boolean, began: (inner: { stop(): void }) => void) => Promise<T>,
): { result: Promise<T>; stop(): void } {
  let stopped = false;
  let inner: { stop(): void } | null = null;
  const result = guard(() =>
    start(
      () => stopped,
      (i) => {
        inner = i;
        if (stopped) i.stop();
      },
    ),
  );
  result.then(
    () => call.end({ kind: "done" }),
    (e: unknown) => {
      const error = toModelError(e);
      call.end(
        error.code === "STOPPED" ? { kind: "stopped" } : { kind: "failed", code: error.code, reason: error.message },
      );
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
const DIAGNOSTICS: CallWords = { doing: () => "Trying a model", done: "Answered" };

/** `files` is the device folder (without it, tests, settings last as long as this object); `clock` times the feed. */
export function createModels(
  port: ModelsPort,
  tasks: TaskTable,
  files: DeviceFiles | null = null,
  clock: { now(): number } = { now: () => 0 },
): Models {
  const settings = createModelSettings(port, tasks, files);
  const work = createModelWork(files, clock);
  /** What a call for `task` is for, as the feed words it. */
  const purposeOf = (task: TaskId | "diagnostics", about: About = {}): Purpose => ({
    task,
    words: task === "diagnostics" ? DIAGNOSTICS : tasks.info(task).activity,
    about,
  });

  /** One reply from `answerer`'s model. A model chosen for the task itself that cannot be reached says so. */
  const send = async (
    call: WorkCall,
    answerer: Answerer,
    task: TaskId | "diagnostics",
    system: string,
    messages: readonly ChatMessage[],
    options: Omit<AskOptions, "read">,
    began: (inner: Completion) => void,
  ): Promise<string> => {
    const { model: choice, label } = answerer;
    const row = task === "diagnostics" ? null : tasks.info(task);
    const inner = await call.run(choice, label === "own" ? null : label, (heard) =>
      port.complete(
        {
          model: choice,
          system,
          messages,
          task,
          ...(label !== null ? { tier: label } : {}),
          ...(row && row.json !== false ? { json: true } : {}),
          ...(row?.thoughts ? { thoughts: true } : {}),
        },
        (text) => {
          options.onText?.(text);
          if (options.progress) heard.progress(options.progress());
        },
        (status: ModelStatus) => {
          heard.status(status);
          options.onStatus?.(status);
        },
      ),
    );
    began(inner);
    try {
      return await inner.result;
    } catch (e) {
      const error = toModelError(e);
      if (label !== "own" || !UNREACHABLE.includes(error.code)) throw error;
      throw new ModelError(
        error.code,
        `${error.message} This task is set to run on its own model in ${CUSTOMIZE_BY_TASK}.`,
      );
    }
  };
  /** The prompt sent for `task`: its instructions (or those of the task it follows), then the fixed part. */
  const promptOf = (s: TaskSettings, task: TaskId, system: SystemPrompt) =>
    assemble(system, s[tasks.instructionsTask(task)]?.instructions ?? null);
  /** `call`'s reply with its value read by `read` once the call has ended, so the feed counts it answered. */
  function reading<T, R extends { readonly text: string; readonly by: ModelRef; readonly sent: TaskSettings }>(
    task: TaskId,
    read: AskOptions<T>["read"],
    call: { result: Promise<R>; stop(): void },
  ): { result: Promise<Omit<R, "text" | "sent"> & { value: T }>; stop(): void };
  // Without `read` the value is the text, which is what `T` means then (`Asking.ask` leaves it `string`).
  function reading<R extends { readonly text: string; readonly by: ModelRef; readonly sent: TaskSettings }>(
    task: TaskId,
    read: AskOptions<unknown>["read"],
    call: { result: Promise<R>; stop(): void },
  ) {
    const result = call.result.then(({ text, sent, ...rest }) => ({
      ...rest,
      value: read ? settings.judge(task, sent, read(text, rest.by)) : text,
    }));
    // A reply nobody awaits (stopped, then forgotten) must not be an unhandled rejection.
    result.catch(() => undefined);
    return { result, stop: call.stop };
  }

  return {
    asking: {
      ask(task, system, messages, options = {}) {
        const call = work.call(purposeOf(task, options.about), options.work);
        return reading(
          task,
          options.read,
          deferred(call, async (stopped, began) => {
            const [tiers, s] = await Promise.all([port.tiers(), settings.taskSettings()]);
            const answerer = resolveTask(tasks, tiers, s, task);
            if (!answerer) throw new ModelError("NO_MODEL", NO_MODEL);
            if (stopped()) throw new ModelError("STOPPED", "Stopped.");
            const text = await send(call, answerer, task, promptOf(s, task, system), messages, options, began);
            return { text, by: refOf(answerer.model), sent: s };
          }),
        );
      },
      askElsewhere(task, notProvider, system, messages, options = {}) {
        const call = work.call(purposeOf(task, options.about), options.work);
        return reading(
          task,
          options.read,
          deferred(call, async (stopped, began) => {
            const [tiers, s, statuses] = await Promise.all([port.tiers(), settings.taskSettings(), port.providers()]);
            const checker = resolveElsewhere(tasks, tiers, s, statuses, task, notProvider);
            if (!checker) throw new ModelError("NO_MODEL", NO_MODEL);
            if (stopped()) throw new ModelError("STOPPED", "Stopped.");
            const text = await send(call, checker, task, promptOf(s, task, system), messages, options, began);
            return { text, independent: checker.independent, by: refOf(checker.model), sent: s };
          }),
        );
      },
    },
    settings,
    work,
    diagnostics: {
      askTier(tier, system, messages, options = {}) {
        const call = work.call(purposeOf("diagnostics", options.about), options.work);
        return deferred(call, async (stopped, began) => {
          const answerer = tierAnswerer(await port.tiers(), tier);
          if (!answerer) throw new ModelError("NO_MODEL", NO_MODEL);
          if (stopped()) throw new ModelError("STOPPED", "Stopped.");
          return send(call, answerer, "diagnostics", system, messages, options, began);
        });
      },
      calls: async () => (files ? summarize(await createCallLog(files).read()) : []),
    },
  };
}
