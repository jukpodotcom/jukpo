/**
 * The grader: gets the model's reading of typed answers and writes `grade` events; work the learner is owed, so it runs
 * whatever Prepare ahead says. There is no queue: an answer waits exactly when the record holds a typed answer of this
 * device no model has graded. Nothing throws: a failure writes nothing, shows in `state().failed` and is retried. A
 * reply is validated whole (grading/grade.ts) before anything is written.
 */
import type { EventId, IdeaId, KeyPointId, SpaceId } from "../ids";
import type { Hash } from "../record/sha256";
import { wordsOf } from "../learning/evidence";
import { forBeginner } from "../learning/kinds";
import { gradeAnswers, type GradeAsk, type Graded } from "../grading";
import type { Rules } from "../learning/rules";
import { fixedInSettings } from "../models/model-error";
import { nearSpace, toModelError, type Asking } from "../models/models";
import type { LearningRecord } from "../record/record";
import type { KeyPointView, SpaceState } from "../record/replay";
import type { ModelErrorCode } from "../port";
import type { ModelRef, Question } from "../types";

interface GraderState {
  /** A batch is with the model now. */
  readonly grading: boolean;
  /**
   * Why the last flush left answers ungraded, or that its grades could not be saved (`RECORD`); cleared by a clean
   * flush.
   */
  readonly failed: { readonly code: ModelErrorCode | "RECORD"; readonly message: string } | null;
}

export interface Grader {
  state(): GraderState;
  /** Told when a batch goes to the model and when it is over, by when its grades are in the record. */
  subscribe(listener: () => void): () => void;
  /**
   * A typed answer was given in `space`: grades it alone, now, with `guess` (an Explain it's first guess). True once it
   * is graded (by this call or other work); false if it could not be, and it waits for a `flush`.
   */
  answered(space: SpaceId, attempt: EventId, extra?: { readonly guess?: string }): Promise<boolean>;
  /** Grades every answer waiting: in `space`, or in every Space (app start). */
  flush(space?: SpaceId): Promise<void>;
  /** Ends the batch with the model, if any. It stays waiting. */
  stop(): void;
}

interface GraderDeps {
  record(): LearningRecord | null;
  models: Asking;
  rules(): Rules;
  /**
   * The Space on screen (null: none): its flushed answers go first in the waiting line. Without it, every Space counts
   * as on screen.
   */
  shown?(): SpaceId | null;
}

interface Waiting {
  readonly attempt: EventId;
  readonly idea: IdeaId;
  readonly at: number;
  readonly ask: GradeAsk;
}

/**
 * The criteria an answer is graded against for one key point: the must-haves of the lesson its question was written
 * with, even if the lesson has been written again since; else those in force now.
 */
function criteriaFor(
  state: SpaceState,
  point: { readonly id: KeyPointId; readonly mustHaves: readonly { readonly text: string }[] },
  lesson: Hash | null,
): string[] {
  if (lesson === null) return point.mustHaves.map((m) => m.text);
  const asked = Object.values(state.criteria)
    .filter((c) => c.kind === "mustHave" && c.keyPoint === point.id && (c.lesson === null || c.lesson === lesson))
    .map((c) => c.text);
  return asked.length > 0 ? asked : point.mustHaves.map((m) => m.text);
}

/**
 * What an answer on key point `point` is marked against: a question written for a target asks for that target's
 * must-haves alone, so it need not draw out the whole key point; any other, every must-have of its lesson.
 */
function mustHavesFor(
  state: SpaceState,
  point: KeyPointView,
  question: Question | undefined,
  lesson: Hash | null,
): string[] {
  const aimed = question?.target === undefined ? undefined : point.targets.find((t) => t.id === question.target);
  const shown = aimed?.shows.flatMap((id) => point.mustHaves.find((m) => m.id === id)?.text ?? []) ?? [];
  return shown.length > 0 ? shown : criteriaFor(state, point, lesson);
}

/** The typed answers of `device` in `state` that no model has graded, oldest first, each cut to `maxChars`. */
export function waitingIn(state: SpaceState, device: string, maxChars = Infinity): Waiting[] {
  const found = new Map<EventId, Waiting>();
  const pointsOf = new Map<EventId, GradeAsk["points"][number][]>();
  for (const area of state.areas)
    for (const idea of area.ideas)
      for (const k of idea.keyPoints)
        for (const e of k.evidence) {
          const words = wordsOf(e.answer);
          // Typed words, or the reason given with a pick; every other answer is checked by code.
          if (e.dev !== device || e.cancelled || words.trim() === "") continue;
          if (e.grades.some((g) => g.by.kind === "model")) continue;
          const entryPoints = pointsOf.get(e.id);
          // An Explain it asks every key point of the idea, though its question is in the banks of only some.
          const question = idea.keyPoints.flatMap((p) => p.bank).find((q) => q.id === e.question);
          const point = { id: k.id, text: k.text, mustHaves: mustHavesFor(state, k, question, e.questionLesson) };
          if (entryPoints) {
            entryPoints.push(point);
            continue;
          }
          const options = "options" in e.answer ? e.answer.options : [];
          const picked =
            question?.form === "tap" ? question.options.find((o) => options.includes(o.id))?.text : undefined;
          const points = [point];
          pointsOf.set(e.id, points);
          found.set(e.id, {
            attempt: e.id,
            idea: idea.id,
            at: e.at,
            ask: {
              attempt: e.id,
              question: e.prompt,
              reference:
                question?.form === "typed"
                  ? question.reference
                  : question?.form === "tap"
                    ? (question.reason ?? null)
                    : null,
              ...(picked ? { picked } : {}),
              ...(question?.form === "typed" && question.language ? { language: question.language } : {}),
              ...(question && forBeginner(question) ? { audience: "beginner" as const } : {}),
              answer: words.slice(0, maxChars),
              points,
            },
          });
        }
  return [...found.values()].sort((a, b) => a.at - b.at || (a.attempt < b.attempt ? -1 : 1));
}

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
  /**
   * The answers in a batch with the model, each to when that batch is over; and those graded here, which stay claimed.
   */
  const claimed = new Map<EventId, Promise<void>>();
  const graded = new Set<EventId>();
  let generation = 0;
  /** A failure of the model itself was met: `answered` sends nothing until a `flush`. */
  let held = false;
  /** What one run of the grader met: its own, so a run beside it cannot clear or overwrite it. */
  interface Run {
    failure: Failure | null;
  }

  /** Grades one batch of `space`'s waiting answers and says how it went. */
  async function gradeBatch(
    record: LearningRecord,
    space: SpaceId,
    batch: readonly Waiting[],
    automatic: boolean,
    run: Run,
  ): Promise<Outcome> {
    const handle = record.space(space);
    const mine = generation;
    let call: { stop(): void } | null = null;
    let replied: Graded[];
    let by: ModelRef;
    try {
      try {
        if (mine !== generation) return "stopped";
        // A flush's batch waits behind an answer just given.
        const asked = gradeAnswers(
          deps.models,
          batch.map((w) => w.ask),
          automatic ? { demand: () => "asked", distance: nearSpace(space, deps) } : undefined,
        );
        call = asked;
        calls.set(asked, automatic);
        set({ ...state, grading: true });
        ({ graded: replied, by } = await asked.result);
        if (mine !== generation) return "stopped";
      } catch (e) {
        const m = toModelError(e);
        if (m.code === "STOPPED") return "stopped";
        run.failure = { code: m.code, message: m.message };
        // A model only Settings can bring back fails every answer alike: nothing is asked again until the next flush.
        return fixedInSettings(m.code) ? "down" : "bad";
      } finally {
        if (call) calls.delete(call);
      }
      // Writing is not grading: a grade that was written stays, and the ones that were not wait.
      try {
        for (const [i, w] of batch.entries()) {
          const reply = replied[i];
          if (!reply) throw new Error("The model's replies are fewer than the answers asked.");
          const { points, summary } = reply;
          await handle.evidence.addGrade(w.attempt, {
            by: { kind: "model", ...by },
            points,
            ...(summary ? { summary } : {}),
          });
          graded.add(w.attempt);
        }
      } catch {
        run.failure = {
          code: "RECORD",
          message: "Your answers could not be saved just now. They will be graded again.",
        };
        return "save";
      }
      return "graded";
    } finally {
      // A subscriber that reads the record now finds the batch's grades.
      if (call) set({ ...state, grading: calls.size > 0 });
    }
  }

  /** Grades `waiting` of one Space in batches of `size`; false if nothing more should be tried in this flush. */
  async function work(
    record: LearningRecord,
    id: SpaceId,
    waiting: Waiting[],
    size: number,
    automatic: boolean,
    run: Run,
  ): Promise<boolean> {
    for (;;) {
      // Taken from what no other work has claimed or graded meanwhile, and claimed while with the model.
      const free = waiting.filter((w) => !claimed.has(w.attempt) && !graded.has(w.attempt));
      const batch = free.slice(0, size);
      if (batch.length === 0) return true;
      const release = claim(batch);
      try {
        const outcome = await gradeBatch(record, id, batch, automatic, run);
        if (outcome === "down") held = true;
        if (outcome === "down" || outcome === "save" || outcome === "stopped") return false;
        if (outcome === "bad") {
          // One answer the model cannot grade must not hold the others: try each alone.
          for (const w of batch.length > 1 ? batch : []) {
            const alone = await gradeBatch(record, id, [w], automatic, run);
            if (alone !== "graded" && alone !== "bad") {
              if (alone === "down") held = true;
              return false;
            }
          }
        }
      } finally {
        release();
      }
      waiting = free.slice(batch.length);
    }
  }

  /** Claims `batch`'s answers; returns the release, which ends the claim and tells whoever waits on it. */
  function claim(batch: readonly Waiting[]): () => void {
    let end!: () => void;
    const over = new Promise<void>((r) => (end = r));
    for (const w of batch) claimed.set(w.attempt, over);
    return () => {
      for (const w of batch) if (claimed.get(w.attempt) === over) claimed.delete(w.attempt);
      end();
    };
  }

  /** The waiting answers of `id`, or null if its record cannot be read; `only` keeps just that one, with `guess`. */
  async function waitingOf(
    record: LearningRecord,
    id: SpaceId,
    only: EventId | undefined,
    guess?: string,
  ): Promise<Waiting[] | null> {
    try {
      const all = waitingIn(await record.space(id).state(), record.device, deps.rules().answerMaxChars).filter(
        (w) => !only || w.attempt === only,
      );
      return guess?.trim() ? all.map((w) => ({ ...w, ask: { ...w.ask, guess } })) : all;
    } catch {
      return null;
    }
  }

  /** One run: `only` is the one answer of `space` to grade alone, else everything waiting is graded in batches. */
  async function job(space: SpaceId | undefined, only: EventId | undefined, guess?: string): Promise<void> {
    const record = deps.record();
    if (!record || record.readOnly) return;
    if (only && held) return;
    if (!only) held = false;
    const run: Run = { failure: null };
    const spaces = space
      ? [space]
      : (await record.read()).spaces.filter((s) => s.status === "live" && !s.readOnly).map((s) => s.id);
    for (const id of spaces) {
      let waiting = await waitingOf(record, id, only, guess);
      // The answer graded at once may be with a flush's batch: wait for it, then grade alone if it did not. Read and
      // claim happen in one continuation, so none slips between.
      if (only) {
        for (let e = claimed.get(only); e; e = claimed.get(only)) {
          await e;
          if (graded.has(only)) return;
          waiting = await waitingOf(record, id, only, guess);
        }
      }
      if (waiting === null) continue;
      if (!(await work(record, id, waiting, only ? 1 : deps.rules().gradeBatch, !only, run))) break;
    }
    if (state.failed?.code !== run.failure?.code || state.failed?.message !== run.failure?.message)
      set({ ...state, failed: run.failure });
  }

  /** Starts a run: an answer graded at once starts now; a flush starts after the flushes before it. Never rejects. */
  function flushOf(space: SpaceId | undefined, only?: EventId, guess?: string): Promise<void> {
    const start = () => job(space, only, guess).catch(() => undefined);
    if (only) return start();
    chain = chain.then(start);
    return chain;
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    answered: (space, attempt, extra) => flushOf(space, attempt, extra?.guess).then(() => graded.has(attempt)),
    flush: (space) => flushOf(space),
    stop() {
      generation++;
      for (const call of calls.keys()) call.stop();
    },
  };
}
