/**
 * The grader: gets the model's reading of typed answers, in batches, in the
 * background, and writes it to the record as `grade` events.
 *
 * Hides: that there is no queue to lose. An answer is waiting for the model
 * exactly when the record holds a typed answer of this device, not cancelled,
 * that no model has graded, so a restart, a failed call or a closed window
 * forgets nothing and a retry is simply the next trigger. Also hidden: the
 * batch size (the rules' `gradeBatch`, three), that one batch is in flight at a
 * time, and that a model's claim of a success it does not quote counts toward
 * retiring the question as flagged.
 *
 * Triggers (the caller says when, the grader says what): `answered` after a typed
 * answer is written, which grades a batch once that many are waiting;
 * `flush` for the others (a sitting's close, leaving an idea, app start), which
 * grades everything waiting in batches, the last one short.
 *
 * What a caller may rely on:
 * - nothing here throws and nothing waits on it: `answered` and `flush` resolve
 *   when the work they started is over, and a caller need not await them;
 * - only this device's answers are graded, each device grading its own;
 * - a failure (no model, signed out, a refused reply) writes nothing, leaves
 *   the answers waiting, shows in `state().failed`, ends that flush, and is
 *   retried by the next trigger;
 * - a reply is validated whole (grading/grade.ts) before anything is written;
 * - a Got it or Mostly without a quote is written as the model said it; replay
 *   reads it as Partly.
 */
import type { EventId, IdeaId, QuestionId, SpaceId } from "./ids";
import { gradeAnswers, quoteFailures, type GradeAsk, type GradedPoints } from "./grading";
import type { Rules } from "./learning/rules";
import { ModelError, toModelError, type Models } from "./models";
import type { LearningRecord } from "./record";
import type { SpaceState } from "./replay";
import type { ModelErrorCode } from "./port";
import type { ModelRef } from "./types";

export interface GraderState {
  /** A batch is with the model now. */
  readonly grading: boolean;
  /** Why the last flush left answers ungraded, or that its grades could not be saved (`RECORD`); cleared by a flush that leaves none. The answers still wait. */
  readonly failed: { readonly code: ModelErrorCode | "RECORD"; readonly message: string } | null;
}

export interface Grader {
  state(): GraderState;
  subscribe(listener: () => void): () => void;
  /** A typed answer was written in `space`: grades a batch if that many are waiting. */
  answered(space: SpaceId): Promise<void>;
  /** Grades every answer waiting: in `space`, or in every Space (app start). */
  flush(space?: SpaceId): Promise<void>;
  /** Ends the batch with the model, if any. It stays waiting. */
  stop(): void;
}

export interface GraderDeps {
  record(): LearningRecord | null;
  models: Pick<Models, "ask">;
  /** The model that answers the Standard tier, as the record names it (null if none is chosen). */
  modelOf(): Promise<ModelRef | null>;
  rules(): Rules;
}

export interface Waiting {
  readonly attempt: EventId;
  readonly idea: IdeaId;
  readonly at: number;
  readonly ask: GradeAsk;
}

/** The typed answers of `device` in `state` that no model has graded, oldest first, each cut to `maxChars`. */
export function waitingIn(state: SpaceState, device: string, maxChars = Infinity): Waiting[] {
  const found = new Map<EventId, Waiting>();
  for (const area of state.areas)
    for (const idea of area.ideas)
      for (const k of idea.keyPoints)
        for (const e of k.evidence) {
          // An "Explain it" in the lesson is the learner's own marking and practice: no model reads it.
          if (e.form !== "typed" || e.via === "lesson" || e.dev !== device || e.cancelled || !("text" in e.answer) || e.answer.text.trim() === "") continue;
          if (e.grades.some((g) => g.by.kind === "model")) continue;
          const entry = found.get(e.id);
          const point = { id: k.id, text: k.text, mustHaves: k.mustHaves.map((m) => m.text) };
          if (entry) {
            (entry.ask.points as GradeAsk["points"][number][]).push(point);
            continue;
          }
          const question = k.bank.find((q) => q.id === e.question);
          found.set(e.id, {
            attempt: e.id, idea: idea.id, at: e.at,
            ask: { attempt: e.id, question: e.prompt, reference: question?.form === "typed" ? question.reference : null, answer: e.answer.text.slice(0, maxChars), points: [point] },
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
  let chain: Promise<void> = Promise.resolve();
  let current: { stop(): void } | null = null;
  let generation = 0;
  /** Answers the model could not grade even alone: left waiting, and not asked again until the next run. */
  const skipped = new Set<EventId>();
  /** A failure of the model itself (no model, signed out) was met: `answered` sends nothing until a `flush`. */
  let held = false;
  const last: { failure: Failure | null } = { failure: null };

  /** Grades one batch of `space`'s waiting answers and says how it went. */
  async function gradeBatch(record: LearningRecord, space: SpaceId, batch: readonly Waiting[]): Promise<Outcome> {
    const handle = record.space(space);
    const mine = generation;
    set({ ...state, grading: true });
    let graded: GradedPoints[];
    let by: ModelRef;
    try {
      const ref = await deps.modelOf();
      if (!ref) throw new ModelError("NO_MODEL", "No model is chosen yet: pick one for the Standard tier.");
      by = ref;
      if (mine !== generation) return "stopped";
      const call = gradeAnswers(deps.models, batch.map((w) => w.ask));
      current = call;
      graded = await call.result;
      if (mine !== generation) return "stopped";
    } catch (e) {
      const m = toModelError(e);
      if (m.code === "STOPPED") return "stopped";
      last.failure = { code: m.code, message: m.message };
      return DOWN.includes(m.code) ? "down" : "bad";
    } finally {
      current = null;
      set({ ...state, grading: false });
    }
    // Writing is not grading: a grade that was written stays, and the ones that were not wait.
    try {
      for (const [i, w] of batch.entries()) await handle.addGrade(w.attempt, { by: { kind: "model", ...by }, points: graded[i]! });
      await retireFlagged(record, space, batch);
    } catch {
      last.failure = { code: "RECORD", message: "Your answers could not be saved just now. They will be graded again." };
      return "save";
    }
    return "graded";
  }

  /** Two answers to one question that a model credited without quoting retire it as flagged. */
  async function retireFlagged(record: LearningRecord, space: SpaceId, batch: readonly Waiting[]): Promise<void> {
    const handle = record.space(space);
    const after = await handle.state();
    const asked = new Set(batch.map((w) => w.attempt));
    const byQuestion = new Map<QuestionId, { answers: SpaceState["areas"][number]["ideas"][number]["keyPoints"][number]["evidence"]; live: boolean }>();
    for (const area of after.areas)
      for (const idea of area.ideas)
        for (const k of idea.keyPoints) {
          for (const e of k.evidence) {
            const entry = byQuestion.get(e.question) ?? { answers: [], live: false };
            if (!entry.answers.some((a) => a.id === e.id)) entry.answers = [...entry.answers, e];
            byQuestion.set(e.question, entry);
          }
          for (const q of k.bank) {
            const entry = byQuestion.get(q.id);
            if (entry) entry.live = true;
          }
        }
    for (const [question, { answers, live }] of byQuestion) {
      if (!live || !answers.some((a) => asked.has(a.id))) continue;
      if (quoteFailures(answers) >= deps.rules().retireQuoteFails) await handle.retireQuestion(question, "flagged");
    }
  }

  /** Grades `waiting` of one Space in batches; false if nothing more should be tried in this flush. */
  async function work(record: LearningRecord, id: SpaceId, waiting: Waiting[], onlyFull: boolean): Promise<boolean> {
    const size = deps.rules().gradeBatch;
    while (waiting.length > 0 && (!onlyFull || waiting.length >= size)) {
      const batch = waiting.slice(0, size);
      const outcome = await gradeBatch(record, id, batch);
      if (outcome === "down") held = true;
      if (outcome === "down" || outcome === "save" || outcome === "stopped") return false;
      if (outcome === "bad") {
        // One answer the model cannot grade must not hold the others: try each alone, and set aside the ones that fail alone.
        for (const w of batch.length > 1 ? batch : []) {
          const alone = await gradeBatch(record, id, [w]);
          if (alone === "bad") skipped.add(w.attempt);
          else if (alone !== "graded") {
            if (alone === "down") held = true;
            return false;
          }
        }
        if (batch.length === 1) skipped.add(batch[0]!.attempt);
      }
      waiting = waiting.slice(batch.length);
    }
    return true;
  }

  function flushOf(space: SpaceId | undefined, onlyFull: boolean): Promise<void> {
    const job = async () => {
      const record = deps.record();
      if (!record || record.readOnly) return;
      if (onlyFull && held) return;
      if (!onlyFull) held = false;
      last.failure = null;
      const spaces = space ? [space] : (await record.spaces()).filter((s) => s.status === "live" && !s.readOnly).map((s) => s.id);
      for (const id of spaces) {
        let waiting: Waiting[];
        try {
          waiting = waitingIn(await record.space(id).state(), record.device, deps.rules().answerMaxChars).filter((w) => !skipped.has(w.attempt));
        } catch {
          continue;
        }
        if (!(await work(record, id, waiting, onlyFull))) break;
      }
      const now: Failure | null = (last as { failure: Failure | null }).failure;
      if (state.failed?.code !== now?.code || state.failed?.message !== now?.message) set({ ...state, failed: now });
    };
    const run = chain.then(job, job);
    chain = run.catch(() => undefined);
    return chain;
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    answered: (space) => flushOf(space, true),
    flush: (space) => flushOf(space, false),
    stop() {
      generation++;
      current?.stop();
    },
  };
}
