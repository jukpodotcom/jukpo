/**
 * Teaching: asking a model for an idea's lesson, its question bank, more
 * questions for one key point, and an independent check of a lesson, and
 * getting validated results back.
 *
 * This directory is the one place that knows what the model is asked and how it
 * must answer for teaching: every prompt, every reply's schema, the labels that
 * stand for ids, and the checks a finished reply passes (`lesson.ts`,
 * `bank.ts`, `check.ts`, and what they share, `shared.ts`). Nothing here writes the record; `../study/lessons.ts` does,
 * after `result` has resolved.
 *
 * Hides: tiers (Standard writes; the check goes to another provider's tier if
 * any), that a refused reply is `INVALID` with a
 * sentence for the learner, which model wrote (`by`), and the fallback when a
 * whole bank cannot be had (it timed out, or came back cut): the bank is then
 * written one key point at a time with the refill prompt (a refill asked for
 * otherwise covers every short key point of the idea in one call). A lesson refused only
 * for how it is set out (no card heading, sentences each their own paragraph)
 * is asked for once more with what to fix (`lessonRedo`); a second refusal is final.
 *
 * What a caller may rely on: `result` resolves with a validated value or rejects
 * with a `ModelError`; `stop()` is safe at any moment and ends the work with
 * `STOPPED`; `onPartial` is called with what a lesson has said so far, only
 * when it grew, and never after `result` has settled; a second reply that only
 * re-sets the lesson out is not streamed: the first reply's text is sent once
 * more, marked `done`, and stands for it.
 *
 * Design it twice
 * ---------------
 * Chosen: four functions returning `{ result, stop }`, as `drafting/` does,
 * because each has its own input, output and checks. Rejected: one `teach(kind,
 * input)` that returns a union; the caller would narrow it every time and the
 * prompts still would not share anything but streaming.
 */
import { findJson } from "../drafting/json";
import type { IdeaId, SpaceId } from "../ids";
import type { ModelStatus } from "../port";
import type { ModelRef } from "../types";
import type { AuthoredQuestions } from "../record/space";
import { ModelError, providerOf, type AskOptions, type Models } from "../models/models";
import { streamed, type Streamed } from "../models/streamed";
import type { About, TaskInfo } from "../models/tasks";
import { BANK_ROWS, BANK_TASK, NOT_JSON, REFILL_TASK, WHOLE_TASK, bankRequest, readBank, readRefill, readWhole, refillRequest, wholeRequest, type BankInput, type Dropped, type RefillInput, type RefillResult, type WholeInput } from "./bank";
import { CHECK_ROWS, CHECK_TASK, checkRequest, readCheck, type CheckInput, type Verdict } from "./check";
import { LESSON_ROWS, LESSON_TASK, lessonRedo, lessonRequest, lessonSoFar, previewLesson, readLesson, type LessonInput, type LessonPreview, type LessonResult } from "./lesson";

export type { BankPoint, LessonText, RefillInput, RefillPoint } from "./bank";
export type { Complaint, LessonPreview, LessonWritten } from "./lesson";
export { BANK_MARKER, REFILL_MARKER, WHOLE_MARKER } from "./bank";
export { CHECK_MARKER, CHECK_TASK } from "./check";
export { LESSON_MARKER, LESSON_TASK, MAX_CARDS, MAX_COMPLAINTS, MIN_CARDS, aboutCards, lessonSoFar, openerFor } from "./lesson";

interface CheckedLesson {
  readonly verdict: Verdict;
  /** False when no other provider could check. */
  readonly independent: boolean;
}

/** An idea's first bank: its questions in batches by the model that wrote each, and what the reader dropped from the replies. */
export interface WrittenBank {
  readonly batches: readonly AuthoredQuestions[];
  readonly dropped: Dropped;
}

export interface Teaching {
  /** An idea's lesson, or the answer that it is several ideas (Standard tier, streamed). */
  lesson(input: LessonInput, onPartial: (preview: LessonPreview) => void, onStatus?: (status: ModelStatus) => void, work?: AskOptions["work"]): Streamed<LessonResult>;
  /**
   * An idea's first bank (Standard tier): one batch, or, if the whole reply cannot be had, one per key point that a refill call
   * could write for.
   */
  bank(input: BankInput, onStatus?: (status: ModelStatus) => void, work?: AskOptions["work"]): { readonly result: Promise<WrittenBank>; stop(): void };
  /** More questions for an idea's short key points, all of them in one call (Standard tier). */
  refill(input: RefillInput, work?: AskOptions["work"]): Streamed<RefillResult>;
  /** One whole-idea question, on every key point of the idea (Standard tier). */
  whole(input: WholeInput, work?: AskOptions["work"]): Streamed<RefillResult>;
  /** Whether a lesson is right, asked of a model on a provider other than `writtenBy`'s if any is on. */
  check(input: CheckInput, writtenBy: ModelRef, work?: AskOptions["work"]): Streamed<CheckedLesson>;
}

/** What a call is for, for the model work feed: the idea's title, and its ids when the caller gave them. */
const aboutOf = (input: { readonly idea: { readonly title: string }; readonly about?: { readonly space: SpaceId; readonly idea: IdeaId } }): About => ({ name: input.idea.title, ...(input.about ?? {}) });

/** A top-up for one key point (the bank written point by point) names it, so the lines for one idea do not read as a repeat; one for several is the idea's. */
const refillAbout = (ask: RefillInput): About => {
  const only = ask.points.length === 1 ? ask.points[0]!.point.text.trim().replace(/\s+/g, " ") : null;
  return only === null ? aboutOf(ask) : { ...aboutOf(ask), name: `${ask.idea.title} · ${only.length > 32 ? `${only.slice(0, 31).trimEnd()}…` : only}` };
};

export function createTeaching(models: Models): Teaching {
  return {
    lesson(input, onPartial, onStatus, work) {
      // Set inside `preview.show`, which the compiler does not follow: hence the cast.
      let shown = null as LessonPreview | null;
      let stopped = false;
      let reply = "";
      // The feed hears the cards the page would show as whole, of about how many: the page's count, from the same preview.
      const progress = () => {
        if (!shown) return null;
        const so = lessonSoFar(shown.cards, false, input.points.length);
        return { done: so.cards.length, of: so.of };
      };
      let current: Streamed<LessonResult> = streamed(models, LESSON_TASK, lessonRequest(input), {
        about: aboutOf(input),
        read: (t) => ((reply = t), readLesson(t, input)),
        preview: { of: previewLesson, show: (preview) => ((shown = preview), onPartial(preview)) },
        onStatus,
        work,
        progress,
      });
      const result = (async () => {
        try {
          return await current.result;
        } catch (e) {
          const redo = !stopped && e instanceof ModelError && e.code === "INVALID" ? lessonRedo(input, reply, e.reason) : null;
          if (!redo) throw e;
          // The second reply only sets the same lesson out again: the first stands for it, whole, while it comes; but only
          // a first reply that ended whole (its JSON complete), so a card it was cut off in is never shown as whole.
          if (shown && findJson(reply) !== undefined) onPartial({ ...shown, done: true });
          current = streamed(models, LESSON_TASK, redo, { about: aboutOf(input), read: (t) => readLesson(t, input), onStatus, work });
          return await current.result;
        }
      })();
      return {
        result,
        stop: () => {
          stopped = true;
          current.stop();
        },
      };
    },
    bank(input, onStatus, work) {
      let stopped = false;
      let current: { stop(): void } | null = null;
      const result = (async () => {
        const first = streamed(models, BANK_TASK, bankRequest(input), { about: aboutOf(input), read: (t) => readBank(t, input), onStatus, work });
        current = first;
        try {
          const { value, by } = await first.result;
          return { batches: [{ questions: value.questions, by }], dropped: value.dropped };
        } catch (e) {
          // Too big a reply: it timed out, or came back cut. Ask for each key point alone.
          const m = e instanceof ModelError ? e : null;
          const cut = m?.code === "INVALID" && m.reason === NOT_JSON;
          if (stopped || !m || (m.code !== "TIMEOUT" && !cut)) throw e;
        }
        const batches: AuthoredQuestions[] = [];
        const dropped = { untaught: 0, shape: 0, transferContext: 0, repeated: 0, misplaced: 0 };
        let failure: unknown = null;
        for (const point of input.points) {
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
          const questions = batches.flatMap((b) => b.questions);
          const ask: RefillInput = {
            space: input.space,
            idea: input.idea,
            lesson: input.lesson,
            ...(input.about ? { about: input.about } : {}),
            // The learner waits for this: what the first bank asked for, and no transfer case (upkeep writes those).
            points: [{ point, need: { practice: point.practice, transfer: false }, have: { types: [], prompts: questions.map((q) => q.prompt) } }],
            others: input.points.filter((p) => p.id !== point.id).map((p) => p.text),
            contexts: [...(input.used ?? []), ...questions.flatMap((q) => (q.context ? [q.context] : []))],
          };
          const one = streamed(models, REFILL_TASK, refillRequest(ask), { about: refillAbout(ask), read: (t) => readRefill(t, ask), onStatus, work });
          current = one;
          try {
            const got = await one.result;
            batches.push({ questions: got.value.questions, by: got.by });
            for (const k of Object.keys(dropped) as (keyof typeof dropped)[]) dropped[k] += got.value.dropped[k];
          } catch (e) {
            // One key point that cannot be had is left for the top-up; if none can, the idea fails with the last reason.
            if (stopped || (e instanceof ModelError && e.code === "STOPPED")) throw e;
            failure = e;
          }
        }
        if (batches.length === 0) throw failure;
        return { batches, dropped };
      })();
      result.catch(() => undefined);
      return {
        result,
        stop() {
          stopped = true;
          current?.stop();
        },
      };
    },
    refill: (input, work) => streamed(models, REFILL_TASK, refillRequest(input), { about: refillAbout(input), read: (t) => readRefill(t, input), work }),
    whole: (input, work) => streamed(models, WHOLE_TASK, wholeRequest(input), { about: aboutOf(input), read: (t) => readWhole(t, input), work }),
    check(input, writtenBy, work) {
      const request = checkRequest(input);
      const reply = models.askElsewhere(CHECK_TASK, providerOf(writtenBy), request.system, request.messages, { about: aboutOf(input), work, read: (text) => readCheck(text, input) });
      const result = reply.result.then(({ value, independent, by }) => ({ value: { verdict: value, independent }, by }));
      result.catch(() => undefined);
      return { result, stop: () => reply.stop() };
    },
  };
}

/** Teaching's rows of the task table, in Settings' order (the core's entry assembles the table). */
export const TEACHING_ROWS: readonly TaskInfo[] = [...LESSON_ROWS, ...CHECK_ROWS, ...BANK_ROWS];
