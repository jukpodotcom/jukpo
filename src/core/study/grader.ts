/**
 * The grader: gets the model's reading of typed answers and writes it to the
 * record as `grade` events: each answer at once, alone, when it is marked
 * (`answered`), and the ones left over in batches, in the background.
 *
 * Hides: that there is no queue to lose. An answer is waiting for the model
 * exactly when the record holds a typed answer of this device, not cancelled,
 * that no model has graded, so a restart, a failed call or a closed window
 * forgets nothing and a retry is simply the next trigger. Also hidden: the
 * batch size (the rules' `gradeBatch`, three); that flushes run one after
 * another, one batch in flight at a time, while an answer graded at once
 * never waits behind them; and the claims that keep the two apart: an answer
 * is claimed by the work grading it, so no other work sends it to the model,
 * and an answer graded once stays claimed (a record read taken before its
 * grade was written cannot send it again).
 * Not defended against: a model that swaps two answers' labels (the quote check catches
 * it only for a Got it or Mostly), and answers of a device that is gone (each device grades its
 * own, so they stay ungraded).
 *
 * Triggers (the caller says when, the grader says what): `answered` after a typed
 * answer is marked, which grades that answer alone, now (the reply carries the
 * feedback the learner is waiting to see); `flush` for the others (a sitting's
 * close, leaving an idea, app start, and what a failure left), which grades
 * everything waiting in batches, the last one short.
 *
 * What a caller may rely on:
 * - nothing here throws and nothing waits on it: `answered` and `flush` resolve
 *   when the work they started is over (graded, or left waiting), and a caller
 *   need not await them;
 * - only this device's answers are graded, each device grading its own;
 * - a failure (no model, signed out, a refused reply) writes nothing, leaves
 *   the answers waiting, shows in `state().failed`, ends that flush, and is
 *   retried by the next trigger;
 * - a reply is validated whole (grading/grade.ts) before anything is written;
 * - a Got it or Mostly without a quote is written as the model said it; replay
 *   reads it as Partly.
 */
import type { EventId, IdeaId, KeyPointId, SpaceId } from "../ids";
import type { Hash } from "../record/sha256";
import { wordsOf } from "../learning/evidence";
import { gradeAnswers, type GradeAsk, type Graded } from "../grading";
import type { Rules } from "../learning/rules";
import { toModelError, type Models } from "../models/models";
import type { LearningRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import type { ModelErrorCode } from "../port";
import type { ModelRef } from "../types";

export interface GraderState {
  /** A batch is with the model now. */
  readonly grading: boolean;
  /** Why the last flush left answers ungraded, or that its grades could not be saved (`RECORD`); cleared by a flush that leaves none. The answers still wait. */
  readonly failed: { readonly code: ModelErrorCode | "RECORD"; readonly message: string } | null;
}

export interface Grader {
  state(): GraderState;
  subscribe(listener: () => void): () => void;
  /** A typed answer was marked in `space`: grades that answer alone, now. If it cannot be graded it waits for a `flush`. */
  answered(space: SpaceId, attempt: EventId): Promise<void>;
  /** Grades every answer waiting: in `space`, or in every Space (app start). */
  flush(space?: SpaceId): Promise<void>;
  /** Ends the batch with the model, if any. It stays waiting. */
  stop(): void;
}

export interface GraderDeps {
  record(): LearningRecord | null;
  models: Pick<Models, "ask" | "checked" | "workSettings" | "onWorkSettings">;
  rules(): Rules;
}

export interface Waiting {
  readonly attempt: EventId;
  readonly idea: IdeaId;
  readonly at: number;
  readonly ask: GradeAsk;
}

/** The typed answers of `device` in `state` that no model has graded, oldest first, each cut to `maxChars`. */
/**
 * The criteria an answer is graded against for one key point: the must-haves of the lesson its question was written with (and those that belong to
 * every lesson), even when the idea's lesson has been written again since. A question that names no lesson is graded against the must-haves in force now.
 */
function criteriaFor(state: SpaceState, point: { readonly id: KeyPointId; readonly mustHaves: readonly { readonly text: string }[] }, lesson: Hash | null): string[] {
  if (lesson === null) return point.mustHaves.map((m) => m.text);
  const asked = Object.values(state.criteria)
    .filter((c) => c.kind === "mustHave" && c.keyPoint === point.id && (c.lesson === null || c.lesson === lesson))
    .map((c) => c.text);
  return asked.length > 0 ? asked : point.mustHaves.map((m) => m.text);
}

export function waitingIn(state: SpaceState, device: string, maxChars = Infinity): Waiting[] {
  const found = new Map<EventId, Waiting>();
  for (const area of state.areas)
    for (const idea of area.ideas)
      for (const k of idea.keyPoints)
        for (const e of k.evidence) {
          // An "Explain it" in the lesson is the learner's own marking and practice: no model reads it.
          const words = wordsOf(e.answer);
          // A typed answer, or the reason given with a pick; every other answer is checked by code.
          if (e.via === "lesson" || e.dev !== device || e.cancelled || words.trim() === "") continue;
          if (e.grades.some((g) => g.by.kind === "model")) continue;
          const entry = found.get(e.id);
          const point = { id: k.id, text: k.text, mustHaves: criteriaFor(state, k, e.questionLesson) };
          if (entry) {
            (entry.ask.points as GradeAsk["points"][number][]).push(point);
            continue;
          }
          const question = k.bank.find((q) => q.id === e.question);
          const options = "options" in e.answer ? e.answer.options : [];
          const picked = question?.form === "tap" ? question.options.find((o) => options.includes(o.id))?.text : undefined;
          found.set(e.id, {
            attempt: e.id, idea: idea.id, at: e.at,
            ask: { attempt: e.id, question: e.prompt, reference: question?.form === "typed" ? question.reference : question?.form === "tap" ? (question.reason ?? null) : null, ...(picked ? { picked } : {}), ...(question?.form === "typed" && question.language ? { language: question.language } : {}), ...(question?.frame === "teach" ? { audience: "beginner" as const } : {}), answer: words.slice(0, maxChars), points: [point] },
          });
        }
  return [...found.values()].sort((a, b) => a.at - b.at || (a.attempt < b.attempt ? -1 : 1));
}

/** Failures no other answer or batch would escape: nothing is asked again until the next flush. */
const DOWN: readonly ModelErrorCode[] = ["NO_MODEL", "OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP"];

type Outcome = "graded" | "bad" | "down" | "save" | "stopped";
type Failure = NonNullable<GraderState["failed"]>;

export function createGrader(deps: GraderDeps): Grader {
  let state: GraderState = { grading: false, failed: null };
  const listeners = new Set<() => void>();
  const set = (next: GraderState) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  /** Flushes, one after another. */
  let chain: Promise<void> = Promise.resolve();
  /** The calls with the model now, each marked automatic (a flush's) or not (an answer graded at once). */
  const calls = new Map<{ stop(): void }, boolean>();
  /** The answers being graded, each to when that work is over; and those graded here, which stay claimed. */
  const claimed = new Map<EventId, Promise<void>>();
  const graded = new Set<EventId>();
  let generation = 0;
  /** A failure of the model itself (no model, signed out) was met: `answered` sends nothing until a `flush`, and its answer waits. */
  let held = false;
  /** What one run of the grader met: its own, so a run beside it cannot clear or overwrite it. */
  interface Run {
    failure: Failure | null;
  }

  /** Grades one batch of `space`'s waiting answers and says how it went. */
  async function gradeBatch(record: LearningRecord, space: SpaceId, batch: readonly Waiting[], automatic: boolean, run: Run): Promise<Outcome> {
    const handle = record.space(space);
    const mine = generation;
    let call: { stop(): void } | null = null;
    let replied: Graded[];
    let by: ModelRef;
    try {
      if (mine !== generation) return "stopped";
      if (automatic && !(await deps.models.workSettings()).background) return "stopped";
      const asked = gradeAnswers(deps.models, batch.map((w) => w.ask), automatic);
      call = asked;
      calls.set(asked, automatic);
      set({ ...state, grading: true });
      ({ graded: replied, by } = await asked.result);
      if (mine !== generation || (automatic && !(await deps.models.workSettings()).background)) return "stopped";
    } catch (e) {
      const m = toModelError(e);
      if (m.code === "STOPPED") return "stopped";
      run.failure = { code: m.code, message: m.message };
      return DOWN.includes(m.code) ? "down" : "bad";
    } finally {
      if (call) calls.delete(call);
      if (calls.size === 0 && state.grading) set({ ...state, grading: false });
    }
    // Writing is not grading: a grade that was written stays, and the ones that were not wait.
    try {
      for (const [i, w] of batch.entries()) {
        const { points, summary } = replied[i]!;
        await handle.addGrade(w.attempt, { by: { kind: "model", ...by }, points, ...(summary ? { summary } : {}) });
        graded.add(w.attempt);
      }
    } catch {
      run.failure = { code: "RECORD", message: "Your answers could not be saved just now. They will be graded again." };
      return "save";
    }
    return "graded";
  }

  /** Grades `waiting` of one Space in batches of `size`; false if nothing more should be tried in this flush. */
  async function work(record: LearningRecord, id: SpaceId, waiting: Waiting[], size: number, automatic: boolean, run: Run): Promise<boolean> {
    while (waiting.length > 0) {
      const batch = waiting.slice(0, size);
      const outcome = await gradeBatch(record, id, batch, automatic, run);
      if (outcome === "down") held = true;
      if (outcome === "down" || outcome === "save" || outcome === "stopped") return false;
      if (outcome === "bad") {
        // One answer the model cannot grade must not hold the others: try each alone. One that fails alone is passed over for this flush and stays waiting for the next.
        for (const w of batch.length > 1 ? batch : []) {
          const alone = await gradeBatch(record, id, [w], automatic, run);
          if (alone !== "graded" && alone !== "bad") {
            if (alone === "down") held = true;
            return false;
          }
        }
      }
      waiting = waiting.slice(batch.length);
    }
    return true;
  }

  /**
   * Claims the answers of `waiting` no other work has, until `over` settles; returns those claimed. Called in the same
   * continuation as the record read that found them, so two runs never claim the same answer.
   */
  function claim(waiting: readonly Waiting[], over: Promise<void>): Waiting[] {
    const mine = waiting.filter((w) => !claimed.has(w.attempt) && !graded.has(w.attempt));
    for (const w of mine) claimed.set(w.attempt, over);
    void over.finally(() => {
      for (const w of mine) if (claimed.get(w.attempt) === over) claimed.delete(w.attempt);
    });
    return mine;
  }

  /** One run of the grader: `only` is the one answer of `space` to grade alone, else everything waiting is graded in batches. */
  async function job(space: SpaceId | undefined, only: EventId | undefined, over: Promise<void>): Promise<void> {
    const record = deps.record();
    if (!record || record.readOnly) return;
    if (!only && !(await deps.models.workSettings()).background) {
      backgroundStopped = true;
      return;
    }
    if (only && held) return;
    if (!only) held = false;
    const run: Run = { failure: null };
    const spaces = space ? [space] : (await record.spaces()).filter((s) => s.status === "live" && !s.readOnly).map((s) => s.id);
    for (const id of spaces) {
      let waiting: Waiting[];
      try {
        waiting = waitingIn(await record.space(id).state(), record.device, deps.rules().answerMaxChars).filter((w) => !only || w.attempt === only);
      } catch {
        continue;
      }
      // The answer graded at once is being graded by other work: wait for that grade, then this is over.
      const elsewhere = only ? claimed.get(only) : undefined;
      if (elsewhere) {
        await elsewhere;
        return;
      }
      if (!(await work(record, id, claim(waiting, over), only ? 1 : deps.rules().gradeBatch, !only, run))) break;
    }
    if (state.failed?.code !== run.failure?.code || state.failed?.message !== run.failure?.message) set({ ...state, failed: run.failure });
  }

  /** Starts a run: an answer graded at once starts now; a flush starts after the flushes before it. Never rejects. */
  function flushOf(space: SpaceId | undefined, only?: EventId): Promise<void> {
    let end!: () => void;
    const over = new Promise<void>((r) => (end = r));
    const start = () => job(space, only, over).catch(() => undefined).finally(end);
    if (only) return start();
    chain = chain.then(start);
    return chain;
  }
  let backgroundStopped = false;
  deps.models.onWorkSettings((settings) => {
    if (!settings.background) {
      backgroundStopped = true;
      for (const [call, automatic] of calls) if (automatic) call.stop();
    } else if (backgroundStopped) {
      backgroundStopped = false;
      void flushOf(undefined);
    }
  });

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    answered: (space, attempt) => flushOf(space, attempt),
    flush: (space) => flushOf(space),
    stop() {
      generation++;
      for (const call of calls.keys()) call.stop();
    },
  };
}
