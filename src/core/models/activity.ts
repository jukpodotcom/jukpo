/**
 * The model work feed: every call the app makes to a language model, as the
 * learner may see it (what it is for, which model, what it is doing, for how
 * long, how it ended), and how many calls wait for a turn. One source for the
 * status bar and its list.
 *
 * Fed from one place: `models.ts` tells it of each call as it starts (with the
 * words its task's row gives, `CallWords`), the model chosen, each status the
 * provider sends, and the end. The callers only say what a call is for
 * (`About`: a name, and the idea it belongs to if any); the queue is read from
 * whoever keeps one (`watchQueue`, lessons.ts). It knows no task: each task's
 * words are in its row (tasks.ts), so a new task changes nothing here.
 *
 * Hides: how many finished calls are kept (`RECENT_KEPT`), the clock (one
 * start time per call, from the port's clock: the seconds shown are counted
 * from it, so they go on while a reply is written and no status comes), that
 * a stop is not a failure, and which calls the learner asked for
 * (`askedFor`).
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

/** How a call ended. A stop (the learner left, the work was no longer wanted) is not a failure. */
export type CallOutcome = { readonly kind: "done" } | { readonly kind: "stopped" } | { readonly kind: "failed"; readonly code: ModelErrorCode; readonly reason: string };

export interface ModelCall {
  /** Unique within this window's life. */
  readonly id: number;
  readonly task: TaskId | "diagnostics";
  /** What it is doing, for the learner: "Writing the lesson for Leader election". */
  readonly line: string;
  /** What it brought, said once it went well: "Lesson ready". */
  readonly done: string;
  /** Whether the learner started it by asking (`CallWords.asked`). */
  readonly asked: boolean;
  /** Whether Try again may answer its failure (`CallWords.retried`). */
  readonly retried: boolean;
  readonly about: About;
  /** The model answering, once chosen; `tier` is null when the task has a model of its own or another provider's tier checks. */
  readonly model: { readonly provider: ProviderId; readonly model: string; readonly tier: Tier | null } | null;
  /** "starting" until the provider says anything. */
  readonly phase: "starting" | ModelStatus["phase"];
  /** The port clock's milliseconds. */
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly outcome: CallOutcome | null;
}

export interface ActivityView {
  /** Calls under way, oldest first. */
  readonly running: readonly ModelCall[];
  /** Calls waiting for a turn (lessons.ts lets only so many run at once). */
  readonly queued: number;
  /** Calls that ended, newest first, at most `RECENT_KEPT`. */
  readonly recent: readonly ModelCall[];
}

/** What `models.ts` says of one call. */
export interface CallTrack {
  chose(model: ModelChoice, tier: Tier | null): void;
  status(status: ModelStatus): void;
  end(outcome: CallOutcome): void;
}

export interface Activity {
  view(): ActivityView;
  subscribe(listener: () => void): () => void;
  /** A call starts; `words` are its task's. */
  begin(task: TaskId | "diagnostics", words: CallWords, about?: About): CallTrack;
  /** Where the number of calls waiting for a turn is read, and how to hear that it changed. */
  watchQueue(queued: () => number, subscribe: (changed: () => void) => () => void): void;
}

/** Most finished calls kept for the list. */
export const RECENT_KEPT = 12;

/** What a call that went well brought, in two or three words, for the moment after it ends: "Lesson ready" (then its name). */
export const doneLine = (call: ModelCall): string => call.done;

/**
 * Whether a call can be tried again from the list: it failed, it was part of an idea's lesson work, and no later call of the
 * same task for the same idea has started since (once one has, Try again has been answered, or the work went on by itself).
 */
export function canRetry(call: ModelCall, view: ActivityView): boolean {
  if (call.outcome?.kind !== "failed" || !call.retried || call.about.space === undefined || call.about.idea === undefined) return false;
  return ![...view.running, ...view.recent].some((c) => c.id > call.id && c.task === call.task && c.about.idea === call.about.idea);
}

/** Whether the learner asked for a call: a task they start by asking, or work on the idea on screen (`onScreen`). Background work is not. */
export const askedFor = (call: ModelCall, onScreen: IdeaId | undefined): boolean => call.asked || (onScreen !== undefined && call.about.idea === onScreen);

/** The calls that ended between two views, in the order they ended (ids are given at the start, so an id says nothing of the end). */
export function endedBetween(before: ActivityView, after: ActivityView): ModelCall[] {
  const known = new Set(before.recent.map((c) => c.id));
  return after.recent.filter((c) => !known.has(c.id)).reverse();
}

export function createActivity(clock: { now(): number }): Activity {
  let next = 1;
  const running = new Map<number, ModelCall>();
  let recent: ModelCall[] = [];
  let queue: () => number = () => 0;
  let unwatch: () => void = () => undefined;
  let cached: ActivityView | null = null;
  const listeners = new Set<() => void>();

  const queued = (): number => {
    try {
      return Math.max(0, Math.floor(queue()));
    } catch {
      return 0;
    }
  };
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
        if (cached?.queued !== queued()) changed();
      });
      changed();
    },
    begin(task, words, about = {}) {
      const id = next++;
      const kept: About = { ...(about.name !== undefined ? { name: about.name } : {}), ...(about.count !== undefined ? { count: about.count } : {}), ...(about.space !== undefined ? { space: about.space } : {}), ...(about.idea !== undefined ? { idea: about.idea } : {}) };
      running.set(id, { id, task, line: words.doing(kept), done: words.done, asked: words.asked === true, retried: words.retried === true, about: kept, model: null, phase: "starting", startedAt: clock.now(), endedAt: null, outcome: null });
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
