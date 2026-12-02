/**
 * The model work feed: every call the app makes to a language model, as the
 * learner may see it (what it is for, which model, what it is doing, for how
 * long, how it ended), and the calls that wait for a turn (what each is for),
 * each asked for by the learner or prepared ahead. One source for
 * the status bar and its list, and the one place a call is put in words.
 *
 * Fed from one place: `model-work.ts` tells it of each call as it starts (with the
 * words its task's row gives, `CallWords`, and whether it was asked for), the
 * model chosen, each status the provider sends, how far the reply is when its
 * caller can say (`progress`), the moment work prepared ahead is asked for, and
 * the end. The callers only say what a call is for
 * (`About`: a name, and the idea it belongs to if any); the queue is read from
 * whoever keeps one (`watchQueue`: model-work.ts, over the scheduler), with the
 * same words. It knows no task: each task's words are in its row (tasks.ts),
 * so a new task changes nothing here.
 *
 * Hides: how many finished calls are kept (`RECENT_KEPT`), the clock (one
 * start time per call, from the port's clock: the seconds shown are counted
 * from it, so they go on while a reply is written and no status comes), that
 * a stop is not a failure, and which calls the learner waits for
 * (`waitedFor`).
 *
 * An outcome is the call's, not the task's: "done" means the model answered.
 * A reply the task then refuses (a lesson that fails its checks) is the
 * lesson's own failure, said on its page, not here.
 *
 * What a caller may rely on: no prompt, reply, thought or learner text is ever
 * kept here, only the names the callers give (an idea's title, a count); `view()`
 * returns the same object until a listener was told of a change (React's
 * external store); nothing here throws, a listener that does included.
 */
import type { IdeaId } from "../ids";
import type { ModelChoice, ModelErrorCode, ModelStatus, ProviderId, Tier } from "../port";
import type { About, CallWords, TaskId } from "./tasks";

/**
 * How a call ended (the feed's word for it; the call log's `CallOutcome` is the line's). A stop (the learner pressed
 * Stop, or what it was for is gone) is not a failure.
 */
type CallEnd =
  | { readonly kind: "done" }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly code: ModelErrorCode; readonly reason: string };

/**
 * How far a call's work is, in its caller's units ("card 2 of about 4"): `of` may be a guess that grows, never below
 * `done`.
 */
export interface CallProgress {
  readonly done: number;
  readonly of: number;
}

export interface ModelCall {
  /** Unique within this window's life. */
  readonly id: number;
  readonly task: TaskId | "diagnostics";
  /** What it is doing, for the learner: "Writing the lesson for Leader election". */
  readonly line: string;
  /** What it brought, said once it went well: "Lesson ready". */
  readonly done: string;
  /** The learner asked for it (true), or it is prepared ahead (false); it may turn true while it runs, never back. */
  readonly asked: boolean;
  /** Whether Try again may answer its failure (`CallWords.retried`). */
  readonly retried: boolean;
  readonly about: About;
  /**
   * The model answering, once chosen; `tier` is null when the task has a model of its own or another provider's tier
   * checks.
   */
  readonly model: { readonly provider: ProviderId; readonly model: string; readonly tier: Tier | null } | null;
  /** "starting" until the provider says anything. */
  readonly phase: "starting" | ModelStatus["phase"];
  /** How far it is, when its caller can say (a lesson: its whole cards of about how many); null otherwise. */
  readonly progress: CallProgress | null;
  /** The port clock's milliseconds. */
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly outcome: CallEnd | null;
}

/** A call waiting for a turn, in the words the feed uses once it runs. */
export interface QueuedCall {
  readonly task: TaskId | "diagnostics";
  /** "Topping up questions for Slow pushing a wave". */
  readonly line: string;
  readonly about: About;
  /** The learner asked for it (true), or it is prepared ahead (false). */
  readonly asked: boolean;
}

/** What `watchQueue`'s source tells of one waiting call: its task, that task's words, what it is for, and who asked. */
export interface Waiting {
  readonly task: TaskId | "diagnostics";
  readonly words: CallWords;
  readonly about: About;
  readonly asked: boolean;
}

export interface ActivityView {
  /** Calls under way, oldest first. */
  readonly running: readonly ModelCall[];
  /** Calls waiting for a turn, in the order they will get one (the scheduler lets only so many run at once). */
  readonly queued: readonly QueuedCall[];
  /** Calls that ended, newest first, at most `RECENT_KEPT`. */
  readonly recent: readonly ModelCall[];
}

/** What `model-work.ts` says of one call. */
export interface CallTrack {
  chose(model: ModelChoice, tier: Tier | null): void;
  status(status: ModelStatus): void;
  /** How far it is now; told often, heard only when it changed. */
  progress(progress: CallProgress | null): void;
  /** The learner asked for the work this call, prepared ahead, belongs to. */
  asked(): void;
  end(outcome: CallEnd): void;
}

/** The feed as it is read (the status bar): what it shows, and when that changed. */
export interface ActivityFeed {
  view(): ActivityView;
  subscribe(listener: () => void): () => void;
}

/** The feed, and how it is fed (model-work.ts only). */
export interface Activity extends ActivityFeed {
  /** A call starts; `words` are its task's; `asked`: the learner asked for it (false: prepared ahead). */
  begin(task: TaskId | "diagnostics", words: CallWords, about: About | undefined, asked: boolean): CallTrack;
  /** Where the calls waiting for a turn are read, and how to hear that they may have changed. */
  watchQueue(waiting: () => readonly Waiting[], subscribe: (changed: () => void) => () => void): void;
}

/** Most finished calls kept for the list. */
export const RECENT_KEPT = 12;

/**
 * What a call that went well brought, in two or three words, for the moment after it ends: "Lesson ready" (then its
 * name).
 */
export const doneLine = (call: ModelCall): string => call.done;

/**
 * Whether a call can be tried again from the list: it failed, it was part of an idea's lesson work, and no later call
 * of the same task for the same idea has started since (once one has, Try again has been answered, or the work went on
 * by itself).
 */
export function canRetry(call: ModelCall, view: ActivityView): boolean {
  if (
    call.outcome?.kind !== "failed" ||
    !call.retried ||
    call.about.space === undefined ||
    call.about.idea === undefined
  )
    return false;
  return ![...view.running, ...view.recent].some(
    (c) => c.id > call.id && c.task === call.task && c.about.idea === call.about.idea,
  );
}

/** Whether the learner waits for a call: they asked for it, or it is work on the idea on screen (`onScreen`). */
export const waitedFor = (call: ModelCall, onScreen: IdeaId | undefined): boolean =>
  call.asked || (onScreen !== undefined && call.about.idea === onScreen);

/**
 * The calls that ended between two views, in the order they ended (ids are given at the start, so an id says nothing of
 * the end).
 */
export function endedBetween(before: ActivityView, after: ActivityView): ModelCall[] {
  const known = new Set(before.recent.map((c) => c.id));
  return after.recent.filter((c) => !known.has(c.id)).reverse();
}

/** Only the names an `About` may hold: whatever else a caller's object carries is not kept. */
const keep = (about: About): About => ({
  ...(about.name !== undefined ? { name: about.name } : {}),
  ...(about.count !== undefined ? { count: about.count } : {}),
  ...(about.space !== undefined ? { space: about.space } : {}),
  ...(about.idea !== undefined ? { idea: about.idea } : {}),
});

export function createActivity(clock: { now(): number }): Activity {
  let next = 1;
  const running = new Map<number, ModelCall>();
  let recent: ModelCall[] = [];
  let queue: () => readonly Waiting[] = () => [];
  let unwatch: () => void = () => undefined;
  let cached: ActivityView | null = null;
  const listeners = new Set<() => void>();

  const queued = (): QueuedCall[] => {
    try {
      return queue().map((w) => {
        const about = keep(w.about);
        return { task: w.task, line: w.words.doing(about), about, asked: w.asked };
      });
    } catch {
      return [];
    }
  };
  /** What tells one queue from another on screen. */
  const queueKey = (list: readonly QueuedCall[]): string =>
    JSON.stringify(list.map((c) => [c.line, c.about.space ?? "", c.asked]));
  const changed = () => {
    cached = null;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // One listener's trouble is its own: the others still hear, and the caller never sees it.
      }
    }
  };

  return {
    view() {
      cached ??= { running: [...running.values()], queued: queued(), recent };
      return cached;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    watchQueue(source, subscribe) {
      unwatch();
      queue = source;
      unwatch = subscribe(() => {
        if (!cached || queueKey(cached.queued) !== queueKey(queued())) changed();
      });
      changed();
    },
    begin(task, words, about = {}, asked) {
      const id = next++;
      const kept = keep(about);
      running.set(id, {
        id,
        task,
        line: words.doing(kept),
        done: words.done,
        asked,
        retried: words.retried === true,
        about: kept,
        model: null,
        phase: "starting",
        progress: null,
        startedAt: clock.now(),
        endedAt: null,
        outcome: null,
      });
      changed();
      const update = (change: Partial<ModelCall>) => {
        const call = running.get(id);
        if (!call) return;
        running.set(id, { ...call, ...change });
        changed();
      };
      return {
        chose: (model, tier) => update({ model: { provider: model.provider, model: model.model, tier } }),
        status: (status) => {
          if (running.get(id)?.phase !== status.phase) update({ phase: status.phase });
        },
        progress: (progress) => {
          const was = running.get(id)?.progress ?? null;
          if (was?.done === progress?.done && was?.of === progress?.of) return;
          update({ progress: progress && { done: progress.done, of: Math.max(progress.done, progress.of) } });
        },
        asked: () => update({ asked: true }),
        end(outcome) {
          const call = running.get(id);
          if (!call) return;
          running.delete(id);
          recent = [{ ...call, endedAt: clock.now(), outcome }, ...recent].slice(0, RECENT_KEPT);
          changed();
        },
      };
    },
  };
}
