/**
 * The sitting on screen: the one `SittingState` the sitting page draws, the sitting under way behind it, and whether
 * work begun for a sitting still belongs to the one on screen. sittings.ts and the modules it is made of change the
 * page only through this object; nothing here writes the record.
 *
 * Hides the generation counter. Callers may rely on: `live(g)` is false once the sitting of generation `g` has ended or
 * been replaced; `going(g)` also once its close was asked for; `publish` does nothing while no sitting is shown.
 */
import type { SittingId, SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import { learningOf, type SpaceLearning } from "../learning";
import type { Close, Intent, Item, More, Request, Visit } from "../learning/sitting";
import type { Rules } from "../learning/rules";
import type { LearningRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { Notice } from "./session";

/** Where the sitting is, for the page. The question or lesson card itself is the idea session's (`Study.state()`). */
type SittingStep =
  /** Choosing, and getting the Space ready. */
  | { readonly kind: "planning" }
  | { readonly kind: "overview"; readonly markdown: string }
  /** A key point just missed: the cards that teach it, before it is asked again. */
  | { readonly kind: "reteach"; readonly idea: string; readonly point: string; readonly cards: readonly string[] }
  /** A review question on an idea: see `Study.state()`. */
  | { readonly kind: "question"; readonly idea: string }
  /** A question asked again, in a new form, after a miss: practice. */
  | { readonly kind: "reask"; readonly idea: string }
  /** Practice on a begun idea (a practice visit, or Keep going's Practise): it counts as any answer does. */
  | { readonly kind: "practice"; readonly idea: string }
  /** A half-read lesson or a new idea's: see `Study.state()`. `recap` is a line of where it was left. */
  | { readonly kind: "lesson"; readonly idea: string; readonly continued: boolean; readonly recap: string | null }
  /** A full visit is done: Keep going (what `more` offers) or Finish (Stop). */
  | { readonly kind: "everything"; readonly more: More; readonly note: string | null }
  /**
   * Stop was pressed: the close is being read. If it cannot be, `error` says so, and Try again (or Stop) reads it
   * again.
   */
  | { readonly kind: "closing" }
  | { readonly kind: "close"; readonly close: Close };

/** One of the sitting's steps, for its rail: the idea session's own plan is the one `here`'s steps. */
export interface SittingPart {
  readonly kind: "overview" | "reteach" | "revisit" | "reask" | "practice" | "new" | "continue" | "everything";
  /** The idea it is on; "" for the big picture and "a full visit". */
  readonly idea: string;
  readonly state: "done" | "here";
}

export interface SittingState {
  readonly space: SpaceId;
  readonly title: string;
  readonly intent: Intent;
  readonly step: SittingStep;
  /** What the sitting has done, in order, the step under way last; empty at the close. */
  readonly plan: readonly SittingPart[];
  /** Something went wrong, for the error state; null if not. */
  readonly error: string | null;
  /** The step is an idea's, which the idea session draws: its plan is the one under the sitting's step. */
  readonly ideaUnderWay: boolean;
  /** A sentence to say on the step shown, until the learner moves on: a report's acknowledgement. */
  readonly notice: Notice | null;
}

/** The sitting's steps the idea session draws. */
const IDEA_STEPS: ReadonlySet<SittingStep["kind"]> = new Set(["question", "reask", "practice", "lesson"]);

/** The sitting under way: what it was started with, its visit, and where it is. */
export interface Running {
  gen: number;
  id: SittingId;
  space: SpaceId;
  title: string;
  request: Request;
  before: SpaceLearning;
  away: number | null;
  dayStart: number;
  overviewToShow: boolean;
  visit: Visit;
  item: Item | null;
  /** The lesson item has begun (its first step has shown), so a return to the head means it is over. */
  lessonShown: boolean;
  /** The lesson item's idea session could not start its lesson: Try again starts it again rather than planning anew. */
  lessonFailed: boolean;
  /** Where the close is: not asked for (null), being read, failed to read, or shown. */
  closing: "reading" | "failed" | "shown" | null;
  /** A press that moves the visit on (Next, Keep going) is under way: a second press is not a second one. */
  busy: boolean;
}

/** The sitting's Space as the record has it now, and what it says of learning. */
export interface SpaceRead {
  readonly state: SpaceState;
  readonly learning: SpaceLearning;
}

export interface SittingScreen {
  state(): SittingState | null;
  subscribe(listener: () => void): () => void;
  /** The sitting under way; null if there is none. */
  current(): Running | null;
  /** A Start or a leave is made: the generation it reserves, which no earlier work is live in. */
  reserve(): number;
  /** No later Start or leave than generation `g` has been reserved. */
  latest(g: number): boolean;
  /** Shows `run`, of the intent it was started for, at its first step: planning. */
  show(run: Running, intent: Intent): void;
  /** Nothing is on screen any more; the sitting that was, if any. */
  clear(): Running | null;
  /** The sitting of generation `g` is the one under way. */
  live(g: number): boolean;
  /** Live, and not closing: nothing may replace the close, or a step after Stop. */
  going(g: number): boolean;
  publish(change: Partial<SittingState>): void;
  /** A new step of the sitting is under way: the plan with it, and the one before it done; empty for none. */
  begun(part: Omit<SittingPart, "state"> | null): SittingState["plan"];
  /** An intent's failure, said in the page's error (never thrown) while the sitting of generation `g` is going. */
  fail(g: number, e: unknown): void;
  spaceOf(run: Running): SpaceHandle | null;
  /** The sitting's Space as it is now; null if the record has no such Space. */
  read(run: Running): Promise<SpaceRead | null>;
}

export interface ScreenDeps {
  record(): LearningRecord | null;
  rules(): Rules;
  now(): number;
}

export function createSittingScreen(deps: ScreenDeps): SittingScreen {
  let run: Running | null = null;
  let session: SittingState | null = null;
  let gen = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const l of listeners) l();
  };
  const live = (g: number): boolean => run !== null && run.gen === g;
  const going = (g: number): boolean => live(g) && run?.closing === null;
  const publish = (change: Partial<SittingState>): void => {
    if (!session) return;
    const next = { ...session, ...change };
    session = { ...next, ideaUnderWay: IDEA_STEPS.has(next.step.kind) };
    notify();
  };
  const spaceOf = (r: Running) => deps.record()?.space(r.space) ?? null;

  return {
    state: () => session,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    current: () => run,
    reserve: () => ++gen,
    latest: (g) => gen === g,
    show(r, intent) {
      run = r;
      session = {
        space: r.space,
        title: r.title,
        intent,
        step: { kind: "planning" },
        error: null,
        plan: [],
        ideaUnderWay: false,
        notice: null,
      };
      notify();
    },
    clear() {
      const was = run;
      if (!was) return null;
      run = null;
      session = null;
      notify();
      return was;
    },
    live,
    going,
    publish,
    begun(part) {
      const before = (session?.plan ?? []).map((p) => (p.state === "here" ? { ...p, state: "done" as const } : p));
      return part ? [...before, { ...part, state: "here" }] : [];
    },
    fail(g, e) {
      if (going(g)) publish({ error: learnerMessage(e) });
    },
    spaceOf,
    async read(r) {
      const handle = spaceOf(r);
      if (!handle) return null;
      const state = await handle.state();
      return { state, learning: learningOf(state, deps.rules(), deps.now()) };
    },
  };
}
