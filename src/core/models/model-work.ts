/**
 * Model work: when the calls to language models run, by this device's work settings, and the model work feed that
 * shows them. Asking a model (models.ts) hands every call here once its model is chosen.
 *
 * Owns: the scheduler (scheduler.ts), the work settings file (model-work-settings.ts) and what the feed (activity.ts)
 * hears of each call. No content goes to the feed.
 *
 * Hides: that unreadable settings leave the calls on the defaults (only `settings()` says they failed), which waiting
 * request is which call's purpose, and which running calls were prepared ahead.
 *
 * Callers may rely on: a change of settings is kept, takes effect at once and is told to every `onSettings` listener;
 * `reserve`'s release is safe to call once at any time.
 */
import type { Completion, DeviceFiles, ModelChoice, Tier } from "../port";
import { DEVICE_FILES } from "../device/device-files";
import { ModelError, guard } from "./model-error";
import { createActivity, type Activity, type ActivityFeed, type CallTrack, type Waiting } from "./activity";
import {
  DEFAULT_WORK_SETTINGS,
  isWorkSettings,
  mergeWorkSettings,
  parseWorkSettings,
  type WorkSettings,
} from "./model-work-settings";
import { createScheduler, type CallRequest, type Work } from "./scheduler";

export interface ModelWork {
  /** Every call to a model, as it happens (activity.ts). */
  readonly activity: ActivityFeed;
  /** This device's work settings; rejects while their file cannot be read (calls run on the defaults meanwhile). */
  settings(): Promise<WorkSettings>;
  /** Keeps `settings` (INVALID if they are not work settings) and puts them to use at once. */
  setSettings(settings: WorkSettings): Promise<void>;
  /** Called with the settings each time they change. Returns the unsubscribe. */
  onSettings(listener: (settings: WorkSettings) => void): () => void;
  /** Order the waiting line again: the learner moved, or work turned from prepared ahead to asked for. */
  refresh(): void;
  /**
   * Keep a multi-call job's place in the waiting line between its calls, without taking a model slot. Returns the
   * release.
   */
  reserve(work: Work): () => void;
}

/** What a call is for, as the feed words it while it waits and once it runs. */
export type Purpose = Omit<Waiting, "demand">;

/** One call through the waiting line and the feed. */
export interface WorkCall {
  /**
   * Waits for the call's turn on `model`'s provider, then starts it with `start`, which tells `heard` the call's status
   * and progress. `tier` is the feed's: null for a model of the task's own.
   */
  run(
    model: ModelChoice,
    tier: Tier | null,
    start: (heard: Pick<CallTrack, "status" | "progress">) => Completion,
  ): Promise<Completion>;
  /** How the call ended: a failure before it ran is told too. */
  end: CallTrack["end"];
}

/** `ModelWork`, and the one thing asking a model needs of it: a call put through. Only models.ts holds this. */
export interface WorkLine extends ModelWork {
  /** A call for `purpose`, belonging to `work` (none: the learner asked for it, on what is on screen). */
  call(purpose: Purpose, work?: Work): WorkCall;
}

/** `files` is the device folder (without it, tests, settings last as long as this object); `clock` times the feed. */
export function createModelWork(files: DeviceFiles | null, clock: { now(): number }): WorkLine {
  const activity: Activity = createActivity(clock);
  let current: WorkSettings = DEFAULT_WORK_SETTINGS;
  let writing: Promise<unknown> = Promise.resolve();
  const listeners = new Set<(settings: WorkSettings) => void>();
  /** Read once a read succeeds or a change is kept; a failed read is not kept, so the next asking reads again. */
  let known = false;
  let reading: Promise<void> | null = null;
  const load = (): Promise<void> => {
    if (known || !files) return Promise.resolve();
    reading ??= files.readText(DEVICE_FILES.rules).then(
      (text) => {
        if (known) return;
        current = parseWorkSettings(text);
        known = true;
        scheduler.refresh();
      },
      (e: unknown) => {
        reading = null;
        throw e;
      },
    );
    return reading;
  };
  const scheduler = createScheduler(() => current);
  /** What each call at the scheduler is for, by the request it was scheduled with. */
  const purposes = new WeakMap<CallRequest, Purpose>();
  activity.watchQueue(
    () =>
      scheduler.waiting().flatMap((w) => {
        const purpose = purposes.get(w.request);
        return purpose ? [{ ...purpose, demand: w.demand }] : [];
      }),
    scheduler.onQueue,
  );
  /** Calls running that were prepared ahead: the feed hears when the learner asks for their work. */
  const aheadRunning = new Map<CallTrack, Work>();
  scheduler.onQueue(() => {
    for (const [track, work] of [...aheadRunning]) {
      if (work.demand() === "ahead") continue;
      aheadRunning.delete(track);
      track.asked();
    }
  });

  return {
    activity,
    settings: () =>
      guard(async () => {
        await load();
        await writing;
        return { ...current };
      }),
    setSettings: (value) =>
      guard(async () => {
        if (!isWorkSettings(value)) throw new ModelError("INVALID", "Model work settings are invalid.");
        const next = { ...value };
        const run = writing.then(async () => {
          if (files)
            await files.writeText(
              DEVICE_FILES.rules,
              mergeWorkSettings(await files.readText(DEVICE_FILES.rules), next),
            );
          current = next;
          known = true;
          scheduler.refresh();
          for (const listener of [...listeners]) listener({ ...next });
        });
        writing = run.catch(() => undefined);
        await run;
      }),
    onSettings(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh: scheduler.refresh,
    reserve: scheduler.reserve,
    call(purpose, work) {
      let track: CallTrack | null = null;
      return {
        async run(model, tier, start) {
          // Settings that cannot be read are Settings' to say; a call runs on the defaults meanwhile.
          await load().catch(() => undefined);
          const request: CallRequest = { provider: model.provider, ...(work ? { work } : {}) };
          purposes.set(request, purpose);
          const inner = scheduler.schedule(request, () => {
            const demand = work?.demand() ?? "asked";
            track ??= activity.begin(purpose.task, purpose.words, purpose.about, demand);
            track.chose(model, tier);
            if (work && demand === "ahead") aheadRunning.set(track, work);
            return start({ status: (s) => track?.status(s), progress: (p) => track?.progress(p) });
          });
          const ran = () => void (track && aheadRunning.delete(track));
          inner.result.then(ran, ran);
          return inner;
        },
        end(outcome) {
          if (!track && outcome.kind === "failed")
            track = activity.begin(purpose.task, purpose.words, purpose.about, work?.demand() ?? "asked");
          track?.end(outcome);
          track = null;
        },
      };
    },
  };
}
