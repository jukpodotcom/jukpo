/**
 * The session on screen: the one `IdeaSession` the idea page draws, and who may change it. study.ts and the modules it
 * is made of all change the page through this object; nothing here writes the record.
 *
 * A session has a generation, taken when an idea is opened, so work that outlives its session cannot reach the next
 * session's page (`live(g)` is false, `publish(g, …)` does nothing). The generation is the idea's lifetime and the turn
 * is the question's (a step put on screen ends it); they stay two counters, since one bumped by every step would drop a
 * late notice or the round's "more are being written" line, and one bumped only by a new idea would let an old
 * question's answer change the new one. A run of "I already know this" ends with the first step that is not one of its
 * own, so no intent has to remember to end it.
 *
 * `emit` is for changes made with a ticket and for the page being left. `start` ends nothing itself: the caller closes
 * the session first. `read` of the open idea waits for its answers still being written; `read(on)` (an answer's own
 * steps) never does, since it would wait on itself.
 */
import { learnerMessage } from "../learner-message";
import type { EventId, IdeaId, SittingId, SpaceId } from "../ids";
import { learningOf, type SpaceLearning } from "../learning";
import type { Rules } from "../learning/rules";
import type { LearningRecord } from "../record/record";
import { ideaIn, type IdeaView, type SpaceState } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { LessonRead, Question } from "../types";
import { lookAt, NO_TRAIL, note, placeOf, planOf, type LessonShape, type Trail } from "./plan";
import { createRound, type Round } from "./round";
import { createTurns, type Turns } from "./turns";
import type { IdeaSession, Look, Sit, Step } from "./session";

/** Whether the tutor is offered beside what is on screen (`IdeaSession.tutor`). */
const tutorOf = ({ step, look, head, lesson }: IdeaSession): boolean =>
  step.kind === "head"
    ? (head?.lessonKept ?? false) && lesson?.phase !== "writing"
    : look === null && ((step.kind === "card" && !step.draft) || step.kind === "reading" || step.kind === "practice");

/**
 * What a session holds that the page does not draw. The lesson kept, the sitting's ask and the run change only here.
 */
export interface Work {
  /** The run of "I already know this" on screen (`startRun`); null while no step of one is. */
  readonly run: Run | null;
  /** The lesson the session keeps (`keepLesson`), whose cards the feedback, a report on a card and the plan name. */
  readonly lesson: LessonRead | null;
  /** The sitting's ask for its question until it asks for the lesson; null in free study. */
  readonly sit: Sit | null;
  /** The practice round: what the session asked, and the answers its tally counts (see answering.ts `inRound`). */
  readonly round: Round;
}

/**
 * The work as only this module keeps it: its generation, the walk's trail for the plan, and whether an intent is under
 * way.
 */
interface Kept extends Work {
  readonly gen: number;
  lesson: LessonRead | null;
  sit: Sit | null;
  run: Run | null;
  /** What the walk on screen has kept of its steps, for its plan. */
  trail: Trail;
  /** An intent that moves the page on is under way in this session (see `once`). */
  busy: boolean;
  /** The lesson is being started (see `starting`). */
  starting: boolean;
}

/** A run of "I already know this": its id (its answers carry it), its questions in order, and the answers so far. */
export interface Run {
  readonly id: SittingId;
  readonly questions: readonly Question[];
  /** The run's answers, in the order given. */
  readonly attempts: readonly EventId[];
  /** Next is pressed on one of the run's questions, answered (`attempt`): its result counts the answer. */
  answered(attempt: EventId): void;
}

/** The session open now: what the page draws, what it does not, and its generation. */
export interface Current {
  readonly s: IdeaSession;
  readonly w: Work;
  readonly g: number;
}

/** The idea as the record has it now: the Space's state, what it says of learning, and the idea. */
export interface Read {
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
  readonly view: IdeaView;
}

/** The idea open now, and the Space it is in. */
export interface Scope {
  readonly handle: SpaceHandle;
  readonly idea: IdeaId;
}

export interface Screen {
  readonly session: IdeaSession | null;
  readonly work: Work | null;
  /** The question on screen, as one turn (turns.ts). */
  readonly turns: Turns;
  /** The question looked at again and asked once more, as a turn of its own: the step's keeps its turn underneath. */
  readonly lookTurns: Turns;
  subscribe(listener: () => void): () => void;
  /** Tells the listeners now (the page was opened or left). */
  notify(): void;
  /** Opens a session of a new generation for the idea (for a sitting, if one is given); the generation. */
  start(space: SpaceId, idea: IdeaId, sitting: SittingId | null): number;
  /** The session ends (nothing is on screen until another is opened): every ticket to it is stale. */
  end(): void;
  /** True while the idea the work began for is still the one open. */
  live(g: number): boolean;
  current(): Current | null;
  /** A change of the page, made with a ticket (a question's own) or by the intent that owns the page. */
  emit(change: Partial<IdeaSession>): void;
  /**
   * Every change the page draws but a question's own, for the session of generation `g`. A step is a move of the turn.
   */
  publish(g: number, change: Partial<IdeaSession>): void;
  setStep(g: number, step: Step, extra?: Partial<IdeaSession>): void;
  /** An intent's failure, said in the page's error (never thrown). */
  fail(g: number, e: unknown): void;
  spaceOf(): SpaceHandle | null;
  /** The open session's Space, for an intent that only runs while one is open; throws if there is none. */
  requireSpace(): SpaceHandle;
  scope(): Scope | null;
  read(on?: Scope): Promise<Read | null>;
  /** Registers an answer's write as landing, until it is in the record: a read of its idea waits for it. */
  land<T>(idea: IdeaId, p: Promise<T>): Promise<T>;
  /**
   * An intent, on the session open when it is made: nothing happens if no idea is open, and a failure is the page's
   * error (`fail`), never thrown. `otherwise` is what it gives back then.
   */
  intent(run: (c: Current) => Promise<void>): Promise<void>;
  intent<T>(run: (c: Current) => Promise<T>, otherwise: T): Promise<T>;
  /**
   * An intent that moves the page on: ignored while one is under way in the same session, so a double press is one
   * press.
   */
  once(run: (c: Current) => Promise<void>): Promise<void>;
  /**
   * An intent that starts or re-teaches the lesson: like `once`, but it lets go (`release`) before the wait for a
   * lesson to be written, so the learner can read the draft's cards, press Next, leave and come back meanwhile.
   */
  starting(run: (c: Current, release: () => void) => Promise<void>): Promise<void>;
  /** The step of the walk whose plan dot is `key`, as it can be shown again; null if it cannot be. */
  lookAt(key: string): Look | null;
  /** The session of generation `g` keeps `lesson`, as read from the record now (`Work.lesson`). */
  keepLesson(g: number, lesson: LessonRead): void;
  /** A sitting's question, in the session of generation `g`: a walk of its own, so its plan begins again. */
  sitQuestion(g: number, ask: Sit): void;
  /**
   * A run of "I already know this" begins with its first step put on screen; it lasts while its steps are on screen.
   */
  startRun(
    g: number,
    run: { readonly id: SittingId; readonly questions: readonly Question[] },
    first: Extract<Step, { kind: "know" }>,
  ): void;
  /** A sitting's lesson, in the session of generation `g`: practice no longer asks on the sitting's points. */
  sitLesson(g: number): void;
}

export interface ScreenDeps {
  record(): LearningRecord | null;
  rules(): Rules;
  now(): number;
}

/**
 * `shapeOf` gives the lesson as far as it can be read now, for the plan: the kept one, or what is written of the one
 * being written.
 */
export function createScreen(
  deps: ScreenDeps,
  shapeOf: (s: IdeaSession, kept: LessonRead | null) => LessonShape | null,
): Screen {
  let session: IdeaSession | null = null;
  let work: Kept | null = null;
  let gen = 0;
  const turns = createTurns();
  const lookTurns = createTurns();
  const listeners = new Set<() => void>();

  const live = (g: number): boolean => work !== null && work.gen === g;

  /**
   * Each idea's answers from the press until they are in the record. A read of the open idea waits for them, so an idea
   * left and opened again does not ask a question again. Bounded by the write, never by a model.
   */
  const landing = new Map<IdeaId, Set<Promise<unknown>>>();

  const emit: Screen["emit"] = (change) => {
    if (!session) return;
    let next = { ...session, ...change };
    if (work) {
      // A run is its steps: the first step on screen that is not one of them ends it.
      if (next.step.kind !== "know") work.run = null;
      const trail = note(work.trail, next.step);
      // Out of the walk (back at the head), a look at its past ends with it.
      if (trail.walk !== work.trail.walk) next = { ...next, look: null };
      if (next.look === null && session.look !== null) lookTurns.moved();
      work.trail = trail;
      next = {
        ...next,
        plan: planOf(trail, next.step, shapeOf(next, work.lesson), next.look?.key ?? null),
        where: placeOf(next.step),
        tutor: tutorOf(next),
      };
    }
    session = next;
    for (const l of listeners) l();
  };

  const publish: Screen["publish"] = (g, change) => {
    if (!live(g)) return;
    if (change.step !== undefined) turns.moved();
    emit(change);
  };

  const setStep: Screen["setStep"] = (g, step, extra = {}) => publish(g, { step, notice: null, error: null, ...extra });

  const spaceOf = (): SpaceHandle | null => (session ? (deps.record()?.space(session.space) ?? null) : null);

  const requireSpace = (): SpaceHandle => {
    const handle = spaceOf();
    if (!handle) throw new Error("No Space is open for this session.");
    return handle;
  };

  const current = (): Current | null => (session && work ? { s: session, w: work, g: work.gen } : null);

  const fail = (g: number, e: unknown): void => publish(g, { error: learnerMessage(e) });

  function intent(run: (c: Current) => Promise<void>): Promise<void>;
  function intent<T>(run: (c: Current) => Promise<T>, otherwise: T): Promise<T>;
  async function intent<T>(run: (c: Current) => Promise<T>, otherwise?: T): Promise<T | undefined> {
    const c = current();
    if (!c) return otherwise;
    try {
      return await run(c);
    } catch (e) {
      fail(c.g, e);
      return otherwise;
    }
  }

  const scope = (): Scope | null => {
    const handle = spaceOf();
    return handle && session ? { handle, idea: session.idea } : null;
  };

  return {
    get session() {
      return session;
    },
    get work() {
      return work;
    },
    turns,
    lookTurns,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    notify() {
      for (const l of listeners) l();
    },
    start(space, idea, sitting) {
      const g = ++gen;
      work = {
        gen: g,
        lesson: null,
        round: createRound(deps.rules),
        run: null,
        sit: null,
        busy: false,
        starting: false,
        trail: NO_TRAIL,
      };
      session = {
        space,
        idea,
        sitting,
        step: { kind: "head" },
        lesson: null,
        writing: null,
        head: null,
        moreComing: false,
        next: null,
        notice: null,
        error: null,
        take: null,
        guess: "",
        problem: null,
        hint: null,
        rules: { selfMark: deps.rules().selfMark, answerMaxChars: deps.rules().answerMaxChars },
        plan: null,
        where: null,
        look: null,
        tutor: false,
      };
      for (const l of listeners) l();
      return g;
    },
    end() {
      session = null;
      work = null;
      turns.moved();
      lookTurns.moved();
    },
    live,
    current,
    emit,
    publish,
    setStep,
    fail,
    spaceOf,
    requireSpace,
    scope,
    async read(on) {
      const at = on ?? scope();
      if (!at) return null;
      const waiting = on ? undefined : landing.get(at.idea);
      if (waiting) await Promise.allSettled(waiting);
      const state = await at.handle.state();
      const view = ideaIn(state, at.idea);
      return view ? { state, learning: learningOf(state, deps.rules(), deps.now()), view } : null;
    },
    land(idea, p) {
      const set = landing.get(idea) ?? new Set<Promise<unknown>>();
      landing.set(idea, set);
      set.add(p);
      p.then(
        () => undefined,
        () => undefined,
      ).then(() => {
        set.delete(p);
        if (set.size === 0 && landing.get(idea) === set) landing.delete(idea);
      });
      return p;
    },
    intent,
    async once(run) {
      const w = work;
      if (!w || w.busy || w.starting) return;
      w.busy = true;
      try {
        await intent(run);
      } finally {
        w.busy = false;
      }
    },
    async starting(run) {
      const w = work;
      if (!w || w.busy || w.starting) return;
      w.starting = true;
      let held = true;
      const release = (): void => {
        if (held) w.starting = false;
        held = false;
      };
      try {
        await intent((c) => run(c, release));
      } finally {
        release();
      }
    },
    lookAt: (key) => (session && work ? lookAt(work.trail, key, shapeOf(session, work.lesson)) : null),
    sitQuestion(g, ask) {
      const w = work;
      if (!w || w.gen !== g) return;
      w.sit = ask;
      w.trail = NO_TRAIL;
      if (session?.look) emit({ look: null });
    },
    keepLesson(g, lesson) {
      if (work?.gen === g) work.lesson = lesson;
    },
    startRun(g, { id, questions }, first) {
      const w = work;
      if (!w || w.gen !== g) return;
      const attempts: EventId[] = [];
      w.run = { id, questions, attempts, answered: (attempt) => void attempts.push(attempt) };
      setStep(g, first);
    },
    sitLesson(g) {
      if (work?.gen === g) work.sit = null;
    },
  };
}
