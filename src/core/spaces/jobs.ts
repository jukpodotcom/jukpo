/**
 * The Spaces' work in progress as one store (spaces.ts): the state the UI draws, who hears it change, and the jobs
 * under way, one live job per kind and area or Space.
 *
 * Hides that a job changes the state only while it is live: ending it, putting its display away, or beginning a new
 * job of the same kind and key makes it not live, and work that settles later changes nothing. A job's model request
 * is started through `ask` and stopped when the job ends.
 *
 * Callers may rely on: `end` is safe on any job at any moment, and `forget` ends every job of a Space.
 */
import type { IdeaDraft, SpaceQuestion } from "../drafting";
import type { SpaceId } from "../ids";
import type { Demand } from "../models/models";
import type { WorkError } from "../learner-message";
import type { By } from "../types";

/** One area of a Space being made: what the model has drafted. */
export interface DraftArea {
  /** Stable while it is shown, so a streamed list keeps its places on screen. */
  readonly key: string;
  readonly title: string;
  readonly afterThis: string;
  readonly by: By;
}

/**
 * Where the New space page is. "ask" is when the line named a whole discipline; only then is there a `question`, which
 * offers focused Spaces to start with.
 */
export type NewSpaceStage =
  | { readonly stage: "ask"; readonly question: SpaceQuestion }
  | { readonly stage: "write" | "sketch" | "failed"; readonly question: null };

export interface NewSpaceFields {
  /** Leaving the page while the Space is being made does not stop the work. */
  readonly open: boolean;
  /** The learner's line (at stage "ask", the one the question is about). */
  readonly goal: string;
  readonly phase: "idle" | "drafting" | "saving";
  readonly title: string;
  readonly icon: string | null;
  readonly areas: readonly DraftArea[];
  readonly error: WorkError | null;
  /** Null until asked. */
  readonly hasModel: boolean | null;
  /** The model's thoughts so far, if the learner allows it; never kept. */
  readonly thoughts?: string;
}

export type NewSpaceState = NewSpaceFields & NewSpaceStage;

interface AreaDraftState {
  readonly phase: "drafting" | "writing" | "failed";
  readonly areas: readonly DraftArea[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

interface OpeningState {
  readonly phase: "queued" | "drafting" | "writing" | "failed";
  readonly ideas: readonly IdeaDraft[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

interface AddingState {
  readonly phase: "drafting" | "writing" | "failed";
  /** The learner's words, as Try again sends them. */
  readonly title: string;
  readonly about: string;
  readonly keyPoints: readonly string[];
  readonly error: WorkError | null;
  /** What the model has thought so far, if the learner allows it. */
  readonly thoughts?: string;
}

/** An added area's or idea's name the reply tidied: what was saved, and the learner's own, for `keepName`. */
interface Tidied {
  readonly space: SpaceId;
  readonly saved: string;
  readonly learner: string;
  /** Why the learner's own could not be put back. */
  readonly problem?: string;
}

/** The Spaces' work in progress, as the UI draws it. */
export interface SpaceWork {
  readonly newSpace: NewSpaceState;
  /** Something to tell once: work that finished without writing, or was written with something missing. */
  readonly notice: string | null;
  readonly opening: Readonly<Record<string, OpeningState>>;
  readonly areaDrafts: Readonly<Record<string, AreaDraftState>>;
  readonly adding: Readonly<Record<string, AddingState>>;
  readonly tidied: Readonly<Record<string, Tidied>>;
}

type Shown = Pick<SpaceWork, "opening" | "adding" | "areaDrafts">;
type Kind = keyof Shown | "overview";
type Keyed = Shown & Pick<SpaceWork, "tidied">;

export interface Job<K extends Kind = Kind> {
  readonly kind: K;
  /** The area or Space it is about. */
  readonly key: string;
  readonly space: SpaceId;
  /** Only a big picture is ever prepared ahead. */
  demand: Demand;
}

export interface WorkStore {
  state(): SpaceWork;
  set(change: Partial<SpaceWork>): void;
  put<F extends keyof Keyed>(field: F, key: string, next: Keyed[F][string] | null): void;
  subscribe(listener: () => void): () => void;
  /** A new job, live from now; an earlier one of the same kind and key is no longer live. */
  begin<K extends Kind>(kind: K, key: string, space: SpaceId, demand?: Demand): Job<K>;
  job<K extends Kind>(kind: K, key: string): Job<K> | undefined;
  live(job: Job): boolean;
  /** Calls `start` only while the job is live and stops what it makes when the job ends. Null if already ended. */
  ask<R extends { stop(): void }>(job: Job, start: () => R): R | null;
  /** Null puts the display away, and the job with it. Does nothing for a job no longer live. */
  show<K extends keyof Shown>(job: Job<K>, next: Shown[K][string] | null): void;
  /** Stops the job's reply and puts its display away. */
  end(job: Job): void;
  /** Ends every job of the Space and puts its tidied names away. */
  forget(space: SpaceId): void;
}

const idOf = (kind: Kind, key: string) => `${kind} ${key}`;

const isKind = <K extends Kind>(job: Job, kind: K): job is Job<K> => job.kind === kind;

export function createWorkStore(initial: SpaceWork): WorkStore {
  let state = initial;
  const listeners = new Set<() => void>();
  const jobs = new Map<string, Job>();
  const requests = new WeakMap<Job, { stop(): void }>();

  const set = (change: Partial<SpaceWork>) => {
    state = { ...state, ...change };
    for (const l of listeners) l();
  };
  const put = <F extends keyof Keyed>(field: F, key: string, next: Keyed[F][string] | null) => {
    const { [key]: _gone, ...rest } = state[field];
    void _gone;
    set({ [field]: next ? { ...rest, [key]: next } : rest });
  };
  const live = (job: Job) => jobs.get(idOf(job.kind, job.key)) === job;
  const end = (job: Job) => {
    if (!live(job)) return;
    jobs.delete(idOf(job.kind, job.key));
    requests.get(job)?.stop();
    if (job.kind !== "overview") put(job.kind, job.key, null);
  };

  return {
    state: () => state,
    set,
    put,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    begin(kind, key, space, demand = "asked") {
      const job = { kind, key, space, demand };
      jobs.set(idOf(kind, key), job);
      return job;
    },
    job: (kind, key) => {
      const found = jobs.get(idOf(kind, key));
      return found && isKind(found, kind) ? found : undefined;
    },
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
