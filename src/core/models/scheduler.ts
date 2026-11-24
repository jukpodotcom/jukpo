/**
 * The scheduler: which model calls run now, which wait, and which pause to
 * make room. models.ts hands it every call once the model is chosen; nothing
 * else starts a call.
 *
 * Owns:
 * - how many calls run at once (the learner's `callsAtOnce`), and that one
 *   of those slots is kept for the learner: work they are not waiting for
 *   takes at most `callsAtOnce - 1`;
 * - at most `CALLS_PER_PROVIDER` calls on one provider at a time;
 * - the order: a call's rank (lower first, read again at each turn) and,
 *   within a rank, the order it was asked for (a reserved job keeps its
 *   place between its calls, `reserve`);
 * - that another Space's work (`RANK.otherSpace`) waits while the Space on
 *   screen has work, and gives up its slot to it;
 * - pausing: with background work turned off, or when the learner's call
 *   needs a provider full of background work or background work holds the
 *   learner's slot (after `callsAtOnce` is lowered, say), a running call is
 *   paused (its reply stopped) and asked for again later, from the start.
 *
 * Hides: the queue (only what waits, and why, is told: `waiting`), the running set, the reservations, and when a turn is
 * taken (on every change: a call asked for, ended or stopped, a reservation
 * made or released, `refresh`).
 *
 * A caller may rely on: a call's `result` settles once, with the reply of
 * its last start or its error; a pause is never a failure (the call waits
 * again, and `onRestart` is called before it starts again); `stop()` is safe
 * at any moment and rejects with `STOPPED`. A rank is one of `RANK`'s.
 */
import type { Completion, ProviderId } from "../port";
import { ModelError } from "./model-error";
import type { WorkSettings } from "./model-work-settings";

/** Automatic work: its rank, read at every turn (zero is the learner's own; higher waits longer). */
export interface Work {
  readonly rank: () => number;
}

/** What a call asks for: the provider it runs on, the work it belongs to (none: the learner asked for it), and what to do before it starts again after a pause. */
export interface CallRequest {
  readonly provider: ProviderId;
  readonly work?: Work;
  readonly onRestart?: () => void;
}

/** A call waiting for a turn: its request (the very object given to `schedule`), and whether another Space's work yields to the Space on screen's. */
export interface WaitingCall {
  readonly request: CallRequest;
  readonly behindSpaceOnScreen: boolean;
}

export interface Scheduler {
  /** A call that runs `start` when its turn comes; `pause` is called when it is paused (it will be started again). */
  schedule(request: CallRequest, start: () => Completion, pause: () => void): Completion;
  /** Keep a multi-call job's place between its calls, without taking a slot. Returns the release. */
  reserve(work: Work): () => void;
  /** Take a turn now: ranks or the settings changed. */
  refresh(): void;
  /**
   * The calls waiting for a turn that will get one (automatic work while background work is off does not), in the order they will
   * get it, each with its request as it was given and whether it waits because the Space on screen has work and goes first.
   */
  waiting(): readonly WaitingCall[];
  /** Called when the queue may have changed. Returns the unsubscribe. */
  onQueue(listener: () => void): () => void;
}

/** The most calls that run on one provider at the same time. */
export const CALLS_PER_PROVIDER = 3;

/**
 * The rank scale, lower first; every rank a caller gives is one of these. The
 * scheduler acts on three lines in it: `learner` (the slot kept for them),
 * `firstLesson` (the highest rank that may pause a running call to take its
 * place) and `spaceOnScreen` (the highest rank of the Space on screen's work;
 * anything above it is another Space's and yields to it).
 */
export const RANK = {
  /** The learner waits for it. */
  learner: 0,
  /** Background work beside what the learner is doing: the idea on screen's upkeep and check, an automatic draft or grading. */
  onScreen: 1,
  /** A first lesson in the Space on screen (written ahead, or one the learner left). */
  firstLesson: 2,
  /** The Space on screen's other work (other ideas' upkeep, a lesson written again). */
  spaceOnScreen: 3,
  /** Another Space's work. */
  otherSpace: 4,
} as const;
/** The highest rank that may pause a running call to take its place. */
const MAY_PREEMPT = RANK.firstLesson;

interface Call {
  readonly request: CallRequest;
  readonly start: () => Completion;
  readonly pause: () => void;
  readonly resolve: (value: string) => void;
  readonly reject: (error: unknown) => void;
  /** Its place among calls of the same rank. */
  readonly order: number;
  inner: Completion | null;
  stopped: boolean;
  /** Paused: its reply is being stopped, and it goes back to waiting when it ends. */
  suspended: boolean;
  started: boolean;
}

const stoppedError = () => new ModelError("STOPPED", "Stopped.");
const count = <T>(items: Iterable<T>, test: (item: T) => boolean): number => [...items].filter(test).length;

/** `settings` is read at every turn. */
export function createScheduler(settings: () => WorkSettings): Scheduler {
  const waiting: Call[] = [];
  const running = new Set<Call>();
  const reservations = new Map<Work, number>();
  let lastOrder = 0;
  const queueListeners = new Set<() => void>();

  const rank = (call: Call): number => call.request.work?.rank() ?? RANK.learner;
  const isBackground = (call: Call): boolean => rank(call) > RANK.learner;
  const onProvider = (provider: ProviderId): number => count(running, (c) => c.request.provider === provider);
  const providerFull = (provider: ProviderId): boolean => onProvider(provider) >= CALLS_PER_PROVIDER;
  const backgroundRunning = (): number => count(running, isBackground);
  const hasCall = (work: Work): boolean => [...running, ...waiting].some((c) => c.request.work === work);

  /**
   * Another Space's work waits while the Space on screen has automatic work running, waiting or reserved, even with a slot free:
   * that work may ask for its next call the moment this one would have started.
   */
  const yieldsToSpaceOnScreen = (call: Call): boolean =>
    rank(call) > RANK.spaceOnScreen &&
    ([...reservations.keys()].some((work) => work.rank() <= RANK.spaceOnScreen) ||
      [...running, ...waiting].some((other) => other !== call && other.request.work !== undefined && rank(other) <= RANK.spaceOnScreen));

  /** Reserved jobs between calls that come before `call` (a lower rank, or the same and asked for earlier): each is owed a slot first. */
  const reservedAhead = (call: Call): Work[] =>
    [...reservations]
      .filter(([work, order]) => {
        if (work === call.request.work || hasCall(work)) return false;
        const priority = work.rank();
        return priority < rank(call) || (priority === rank(call) && order < call.order);
      })
      .map(([work]) => work);

  /** Whether `call` may start now, with a slot free. */
  const admits = (call: Call): boolean => {
    const { callsAtOnce, background } = settings();
    if (yieldsToSpaceOnScreen(call)) return false;
    const ahead = reservedAhead(call);
    if (running.size + ahead.length >= callsAtOnce) return false;
    if (isBackground(call)) {
      if (!background) return false;
      // One slot is the learner's: background work, running or owed, takes the others.
      if (backgroundRunning() + count(ahead, (work) => work.rank() > RANK.learner) >= callsAtOnce - 1) return false;
    }
    return !providerFull(call.request.provider);
  };

  /**
   * The running call to pause for the first waiting call that may preempt, if any. Only what blocks that call counts, and only a
   * pause that unblocks it is made: if its provider is full, a call on that provider; otherwise (every slot is taken, or for
   * background work the background slots are) any eligible call. Eligible: another Space's work; and for the learner's call any
   * background call, whatever its rank, when its provider is full or background work holds the learner's slot (more than
   * `callsAtOnce - 1`, as after `callsAtOnce` is lowered or the learner moved on), so that slot is never lost. A call already
   * being paused counts as gone, so one blocker pauses one call; of the eligible, the highest rank (least wanted)
   * goes, and of those the one started last (the least work lost).
   */
  const toPause = (): Call | undefined => {
    const { callsAtOnce, background } = settings();
    const first = waiting.find((c) => rank(c) <= MAY_PREEMPT);
    if (!first || !background) return undefined;
    const provider = first.request.provider;
    const live = [...running].filter((c) => !c.suspended);
    const backgroundLive = count(live, isBackground);
    const providerBlocks = count(live, (c) => c.request.provider === provider) >= CALLS_PER_PROVIDER;
    const slotBlocks = live.length >= callsAtOnce || (isBackground(first) && backgroundLive >= callsAtOnce - 1);
    if (!providerBlocks && !slotBlocks) return undefined;
    const learnerMayTakeAny = !isBackground(first) && (providerBlocks || backgroundLive > callsAtOnce - 1);
    const lowest = learnerMayTakeAny ? RANK.learner : RANK.spaceOnScreen;
    return live
      .filter((c) => rank(c) > lowest && (!providerBlocks || c.request.provider === provider))
      .reduce<Call | undefined>((pick, c) => (pick && rank(pick) > rank(c) ? pick : c), undefined);
  };

  const suspend = (call: Call) => {
    call.suspended = true;
    call.pause();
    call.inner?.stop();
  };

  const run = (call: Call) => {
    waiting.splice(waiting.indexOf(call), 1);
    running.add(call);
    call.suspended = false;
    try {
      if (call.started) call.request.onRestart?.();
      call.started = true;
      call.inner = call.start();
      call.inner.result.then(
        (value) => finish(call, null, value),
        (error: unknown) => finish(call, error),
      );
    } catch (error) {
      finish(call, error);
    }
  };

  const turn = () => {
    const { callsAtOnce, background } = settings();
    if (!background) for (const call of running) if (isBackground(call) && !call.suspended) suspend(call);
    waiting.sort((a, b) => rank(a) - rank(b) || a.order - b.order);
    for (const call of [...waiting]) {
      if (running.size >= callsAtOnce) break;
      if (admits(call)) run(call);
    }
    const paused = toPause();
    if (paused) suspend(paused);
    for (const listener of [...queueListeners]) listener();
  };

  const finish = (call: Call, error: unknown, value?: string) => {
    running.delete(call);
    call.inner = null;
    if (call.stopped) call.reject(stoppedError());
    else if (call.suspended) waiting.push(call);
    else if (error !== null) call.reject(error);
    else call.resolve(value!);
    turn();
  };

  return {
    schedule(request, start, pause) {
      let call!: Call;
      const result = new Promise<string>((resolve, reject) => {
        call = { request, start, pause, resolve, reject, order: (request.work && reservations.get(request.work)) ?? ++lastOrder, inner: null, stopped: false, suspended: false, started: false };
        waiting.push(call);
        turn();
      });
      return {
        result,
        stop() {
          if (call.stopped) return;
          call.stopped = true;
          if (call.inner) call.inner.stop();
          else {
            const at = waiting.indexOf(call);
            if (at >= 0) waiting.splice(at, 1);
            call.reject(stoppedError());
            turn();
          }
        },
      };
    },
    reserve(work) {
      reservations.set(work, ++lastOrder);
      turn();
      return () => {
        reservations.delete(work);
        turn();
      };
    },
    refresh: turn,
    waiting: () =>
      [...waiting]
        .filter((call) => settings().background || rank(call) === RANK.learner)
        .sort((a, b) => rank(a) - rank(b) || a.order - b.order)
        .map((call) => ({ request: call.request, behindSpaceOnScreen: yieldsToSpaceOnScreen(call) })),
    onQueue(listener) {
      queueListeners.add(listener);
      return () => void queueListeners.delete(listener);
    },
  };
}
