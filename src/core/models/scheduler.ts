/**
 * The scheduler: which model calls start now and which wait. model-work.ts hands it every call once the model is
 * chosen; nothing else starts a call.
 *
 * Owns: how many calls run at once (the learner's `callsAtOnce`, and at most `CALLS_PER_PROVIDER` on one provider);
 * the learner's slot (work prepared ahead starts only if a slot and a place on its provider are still free after it,
 * so the next thing the learner asks for never waits behind it); and the waiting line's order: asked for before
 * prepared ahead, then nearest the learner (`Work.distance`, read at each turn), then oldest (`reserve` keeps a job's
 * place between its calls).
 *
 * A running call is never stopped here, whatever arrives or changes. Callers may rely on: a call's `result` settles
 * once, with its reply or its error; `stop()` is safe at any moment and rejects with `STOPPED`.
 *
 * Design it twice: one numeric rank per call was rejected, because it merges two decisions (who asked, where the
 * learner is) into one number.
 */
import type { Completion, ProviderId } from "../port";
import { ModelError } from "./model-error";
import type { WorkSettings } from "./model-work-settings";

/** Who work is for: the learner, who asked for it and waits, or nobody yet, because it is prepared ahead. */
export const DEMANDS = ["asked", "ahead"] as const;
export type Demand = (typeof DEMANDS)[number];

/** Work that may ask for several calls: who asked for it, and how far it is from where the learner is. */
export interface Work {
  /**
   * Decided when the work is made, never by where the learner goes. It may turn from "ahead" to "asked" (the learner
   * asked for what was being prepared), never back.
   */
  readonly demand: () => Demand;
  /** How far from where the learner is (`NEAR`), read at each turn: it only orders the waiting line. */
  readonly distance: () => number;
}

/** How far work is from where the learner is: on the idea on screen, in the Space on screen, or elsewhere. */
export const NEAR = { idea: 0, space: 1, elsewhere: 2 } as const;

/**
 * How near work for `space` is, read at each turn: in the Space on screen (`shown`; with no way to tell, every Space
 * counts as on screen), or elsewhere.
 */
export const nearSpace = (space: string, on: { shown?(): string | null }) => (): number =>
  !on.shown || on.shown() === space ? NEAR.space : NEAR.elsewhere;

/**
 * What a call asks for: the provider it runs on, and the work it belongs to (none: asked for, on what is on screen).
 */
export interface CallRequest {
  readonly provider: ProviderId;
  readonly work?: Work;
}

/** A call waiting for a turn: its request (the very object given to `schedule`), and who it is for. */
interface WaitingCall {
  readonly request: CallRequest;
  readonly demand: Demand;
}

interface Scheduler {
  /** A call that runs `start` when its turn comes. */
  schedule(request: CallRequest, start: () => Completion): Completion;
  /** Keep a multi-call job's place between its calls, without taking a slot. Returns the release. */
  reserve(work: Work): () => void;
  /** Take a turn now: where the learner is, who asked, or the settings changed. */
  refresh(): void;
  /**
   * The calls waiting that will get a turn (with Prepare ahead off, work prepared ahead will not), in the order they
   * will get it.
   */
  waiting(): readonly WaitingCall[];
  /** Called when the queue may have changed. Returns the unsubscribe. */
  onQueue(listener: () => void): () => void;
}

/** The most calls that run on one provider at the same time. */
export const CALLS_PER_PROVIDER = 3;

interface Call {
  readonly request: CallRequest;
  readonly start: () => Completion;
  readonly resolve: (value: string) => void;
  readonly reject: (error: unknown) => void;
  /** Its place in the line, among work of the same kind and distance. */
  readonly order: number;
  inner: Completion | null;
  stopped: boolean;
}

const stoppedError = () => new ModelError("STOPPED", "Stopped.");
const count = <T>(items: Iterable<T>, test: (item: T) => boolean): number => [...items].filter(test).length;
const demandOf = (work: Work | undefined): Demand => work?.demand() ?? "asked";
const askedOf = (work: Work | undefined): boolean => demandOf(work) === "asked";
const distanceOf = (work: Work | undefined): number => work?.distance() ?? NEAR.idea;
/** The waiting line's order, read now: asked for first, then nearest, then oldest. */
const before = (a: { work: Work | undefined; order: number }, b: { work: Work | undefined; order: number }): number =>
  Number(askedOf(b.work)) - Number(askedOf(a.work)) || distanceOf(a.work) - distanceOf(b.work) || a.order - b.order;

/** `settings` is read at every turn. */
export function createScheduler(settings: () => WorkSettings): Scheduler {
  const waiting: Call[] = [];
  const running = new Set<Call>();
  const reservations = new Map<Work, number>();
  let lastOrder = 0;
  const queueListeners = new Set<() => void>();

  const place = (call: Call) => ({ work: call.request.work, order: call.order });
  const ahead = (call: Call): boolean => !askedOf(call.request.work);
  const hasCall = (work: Work): boolean => [...running, ...waiting].some((c) => c.request.work === work);

  /** Reserved jobs between calls that come before `call` in the line: each is owed a slot first. */
  const owed = (call: Call): Work[] =>
    [...reservations]
      .filter(
        ([work, order]) => work !== call.request.work && !hasCall(work) && before({ work, order }, place(call)) < 0,
      )
      .map(([work]) => work);

  /** Whether `call` may start now. */
  const admits = (call: Call): boolean => {
    const { callsAtOnce, prepareAhead } = settings();
    const provider = call.request.provider;
    const onProvider = count(running, (c) => c.request.provider === provider);
    const first = owed(call);
    if (running.size + first.length >= callsAtOnce || onProvider >= CALLS_PER_PROVIDER) return false;
    if (!ahead(call)) return true;
    if (!prepareAhead) return false;
    // One slot is the learner's: work prepared ahead starts only if one is still free after it, and one on its
    // provider.
    return running.size + first.length + 1 < callsAtOnce && onProvider + 1 < CALLS_PER_PROVIDER;
  };

  const run = (call: Call) => {
    waiting.splice(waiting.indexOf(call), 1);
    running.add(call);
    try {
      call.inner = call.start();
      call.inner.result.then(
        (value) => finish(call, { value }),
        (error: unknown) => finish(call, { error }),
      );
    } catch (error) {
      finish(call, { error });
    }
  };

  const turn = () => {
    waiting.sort((a, b) => before(place(a), place(b)));
    for (const call of [...waiting]) {
      if (running.size >= settings().callsAtOnce) break;
      if (admits(call)) run(call);
    }
    for (const listener of [...queueListeners]) listener();
  };

  const finish = (call: Call, ended: { readonly value: string } | { readonly error: unknown }) => {
    running.delete(call);
    call.inner = null;
    if (call.stopped) call.reject(stoppedError());
    else if ("error" in ended) call.reject(ended.error);
    else call.resolve(ended.value);
    turn();
  };

  return {
    schedule(request, start) {
      let call!: Call;
      const result = new Promise<string>((resolve, reject) => {
        call = {
          request,
          start,
          resolve,
          reject,
          order: (request.work && reservations.get(request.work)) ?? ++lastOrder,
          inner: null,
          stopped: false,
        };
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
        .filter((call) => settings().prepareAhead || !ahead(call))
        .sort((a, b) => before(place(a), place(b)))
        .map((call) => ({ request: call.request, demand: demandOf(call.request.work) })),
    onQueue(listener) {
      queueListeners.add(listener);
      return () => void queueListeners.delete(listener);
    },
  };
}
