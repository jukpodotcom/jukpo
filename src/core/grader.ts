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
import type { ModelRef } from "./types";

export interface GraderState {
  /** A batch is with the model now. */
  readonly grading: boolean;
  /** Why the last batch was not graded; cleared by the next success. The answers still wait. */
  readonly failed: { readonly code: ModelError["code"]; readonly message: string } | null;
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

/** The typed answers of `device` in `state` that no model has graded, oldest first. */
export function waitingIn(state: SpaceState, device: string): Waiting[] {
  const found = new Map<EventId, Waiting>();
  for (const area of state.areas)
    for (const idea of area.ideas)
      for (const k of idea.keyPoints)
        for (const e of k.evidence) {
          if (e.form !== "typed" || e.dev !== device || e.cancelled || !("text" in e.answer) || e.answer.text.trim() === "") continue;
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
            ask: { attempt: e.id, question: e.prompt, reference: question?.form === "typed" ? question.reference : null, answer: e.answer.text, points: [point] },
          });
        }
  return [...found.values()].sort((a, b) => a.at - b.at || (a.attempt < b.attempt ? -1 : 1));
}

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

  /** Grades one batch of `space`'s waiting answers. False if it failed (the flush then ends). */
  async function gradeBatch(record: LearningRecord, space: SpaceId, batch: readonly Waiting[]): Promise<boolean> {
    const handle = record.space(space);
    const mine = generation;
    set({ ...state, grading: true });
    try {
      const by = await deps.modelOf();
      if (!by) throw new ModelError("NO_MODEL", "No model is chosen yet: pick one for the Standard tier.");
      if (mine !== generation) throw new ModelError("STOPPED", "Stopped.");
      const call = gradeAnswers(deps.models, batch.map((w) => w.ask));
      current = call;
      const graded: GradedPoints[] = await call.result;
      if (mine !== generation) throw new ModelError("STOPPED", "Stopped.");
      for (const [i, w] of batch.entries()) await handle.addGrade(w.attempt, { by: { kind: "model", ...by }, points: graded[i]! });
      await retireFlagged(record, space, batch);
      set({ grading: false, failed: null });
      return true;
    } catch (e) {
      const m = toModelError(e);
      set({ grading: false, failed: m.code === "STOPPED" ? null : { code: m.code, message: m.message } });
      return false;
    } finally {
      current = null;
    }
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

  function flushOf(space: SpaceId | undefined, onlyFull: boolean): Promise<void> {
    const job = async () => {
      const record = deps.record();
      if (!record) return;
      const size = deps.rules().gradeBatch;
      const spaces = space ? [space] : (await record.spaces()).filter((s) => s.status === "live" && !s.readOnly).map((s) => s.id);
      for (const id of spaces) {
        let waiting: Waiting[];
        try {
          waiting = waitingIn(await record.space(id).state(), record.device);
        } catch {
          continue;
        }
        while (waiting.length > 0 && (!onlyFull || waiting.length >= size)) {
          const batch = waiting.slice(0, size);
          if (!(await gradeBatch(record, id, batch))) return;
          waiting = waiting.slice(batch.length);
        }
      }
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
