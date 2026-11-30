/**
 * The Spaces' work in progress as one store (spaces.ts): the state the UI draws, who hears it change, and the
 * jobs under way, each kept once, by its kind and the area or Space it is about, with its Space and what ends it.
 *
 * Hides: that a job and what it shows are kept in step. A job changes the state only while it is the live job of
 * its kind for its area or Space; putting what it shows away (`show(job, null)`), ending it (`end`), or a new job of
 * its kind for the same area or Space makes it no longer live. Work that settles after it was ended (stopped, its
 * Space gone, begun again) is told so by `live`, and changes nothing. And that a job's model request is its own: it
 * is started through the job (`ask`) only while the job is live, and ending the job stops it, whenever either comes.
 *
 * What a caller may rely on: `end` is safe at any moment, on any job, live or not; `forget` ends every job of a
 * Space (each reply is stopped and nothing is shown for it) and puts the Space's tidied names away. A write of any of
 * this work that the record refuses reads as `REFUSED` says (a name the Space has, as `refusal` says).
 */
import type { SpaceId } from "../ids";
import { learnerMessage, workError, type Refusals, type WorkError } from "../learner-message";
import { RecordError } from "../record/context";
import type { SpaceWork } from "./spaces";

/** What the jobs of each kind show, by area or Space (a big picture being written shows nothing). */
type Shown = Pick<SpaceWork, "opening" | "adding" | "areaDrafts">;
type Kind = keyof Shown | "overview";
/** The fields of the state kept by area, idea or Space. */
type Keyed = Shown & Pick<SpaceWork, "tidied">;

export interface Job<K extends Kind = Kind> {
  readonly kind: K;
  /** The area or Space it is about: one live job of a kind for each. */
  readonly key: string;
  readonly space: SpaceId;
  /** Whether the learner asked for it, rather than it being prepared ahead (only a big picture ever is). */
  asked: boolean;
}

export interface WorkStore {
  state(): SpaceWork;
  set(change: Partial<SpaceWork>): void;
  /** Sets, or (null) removes, one entry of a field kept by key. */
  put<F extends keyof Keyed>(field: F, key: string, next: Keyed[F][string] | null): void;
  subscribe(listener: () => void): () => void;
  /** A new job, live from now; one before it of the same kind and key is no longer live (it has settled, or failed and is shown so). */
  begin<K extends Kind>(kind: K, key: string, space: SpaceId, asked?: boolean): Job<K>;
  /** The live job of a kind for an area or Space, if there is one. */
  job<K extends Kind>(kind: K, key: string): Job<K> | undefined;
  live(job: Job): boolean;
  /**
   * Starts the job's model request: `start` is called only while the job is live, and what it makes is stopped when the job
   * ends. Answers that, or null if the job had already ended (stopped while its Space was read, say): then nothing is asked.
   */
  ask<R extends { stop(): void }>(job: Job, start: () => R): R | null;
  /** Changes what a live job shows; null puts it away, and the job with it. Does nothing for a job no longer live. */
  show<K extends keyof Shown>(job: Job<K>, next: Shown[K][string] | null): void;
  /** Ends a job: its reply is stopped and what it shows is put away, so nothing it does later is shown or written. */
  end(job: Job): void;
  /** The Space is gone: every job of it ends, and its tidied names are put away. */
  forget(space: SpaceId): void;
}

export const GONE = "That Space or area is no longer there, so nothing was saved.";
/** The record's refusals, in the learner's words. */
export const REFUSED: Refusals = {
  "not-found": GONE,
  "read-only": "This Space cannot be changed now (it may have been deleted, split or merged away, or made by a newer Jukpo), so nothing was saved.",
};
/** Why a write of this work did not happen, in the learner's words: a name the Space has now as the record words it (naming the other), else as `REFUSED` says. */
export const refusal = (e: unknown): WorkError => (e instanceof RecordError && e.code === "taken" ? { code: "RECORD", message: learnerMessage(e) } : workError(e, REFUSED));

const idOf = (kind: Kind, key: string) => `${kind} ${key}`;

export function createWorkStore(initial: SpaceWork): WorkStore {
  let state = initial;
  const listeners = new Set<() => void>();
  const jobs = new Map<string, Job>();
  /** The model request of each job that has asked: what `end` stops. */
  const requests = new WeakMap<Job, { stop(): void }>();

  const set = (change: Partial<SpaceWork>) => {
    state = { ...state, ...change };
    for (const l of listeners) l();
  };
  const put = <F extends keyof Keyed>(field: F, key: string, next: Keyed[F][string] | null) => {
    const { [key]: _gone, ...rest } = state[field] as Readonly<Record<string, Keyed[F][string]>>;
    void _gone;
    set({ [field]: next ? { ...rest, [key]: next } : rest });
  };
  const live = (job: Job) => jobs.get(idOf(job.kind, job.key)) === job;
  const end = (job: Job) => {
    if (!live(job)) return;
    jobs.delete(idOf(job.kind, job.key));
    requests.get(job)?.stop();
    if (job.kind !== "overview") put(job.kind as keyof Shown, job.key, null);
  };

  return {
    state: () => state,
    set,
    put,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    begin(kind, key, space, asked = true) {
      const job = { kind, key, space, asked };
      jobs.set(idOf(kind, key), job);
      return job;
    },
    job: (kind, key) => jobs.get(idOf(kind, key)) as Job<typeof kind> | undefined,
    live,
    ask(job, start) {
      if (!live(job)) return null;
      const request = start();
      requests.set(job, request);
      return request;
    },
    show(job, next) {
      if (!live(job)) return;
      if (next === null) jobs.delete(idOf(job.kind, job.key));
      put(job.kind, job.key, next);
    },
    end,
    forget(space) {
      for (const [id, t] of Object.entries(state.tidied)) if (t.space === space) put("tidied", id, null);
      for (const job of [...jobs.values()]) if (job.space === space) end(job);
    },
  };
}
