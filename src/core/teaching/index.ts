/**
 * Teaching: what a model is asked for an idea's lesson, its questions and an independent check of a lesson, and the
 * validated results that come back. The one place that knows every teaching prompt, reply schema and check
 * (`lesson.ts`, `bank.ts`, `check.ts` and the modules they read replies with). It never writes the record: study/ does.
 *
 * Hides which tier answers, that a refused reply is `INVALID` and recovered from by the refusal's reason, never its
 * words (a lesson refused only for how it is set out is asked once more; a first bank that timed out or came back cut
 * is written again one key point at a time), and how many calls a result took.
 *
 * Callers may rely on: every operation returns `{ result, stop }`; `result` resolves with what the reader accepted and
 * the model that wrote it (a first bank: per batch, so no question is credited to another call's model), or rejects
 * with a `ModelError`; `stop()` is safe at any moment and ends the work with `STOPPED`. A reply is held to what its
 * request asked for, and one left with nothing usable is refused, never resolved empty. `onPartial` is called only when
 * a lesson grew, never after `result` has settled; a second reply that only sets the lesson out again is not streamed.
 *
 * Design it twice: one function per kind of request, as `drafting/` does, because each has its own input, output and
 * checks. Rejected: one `teach(kind, input)` returning a union, which every caller would narrow.
 */
import { findJson } from "../drafting/json";
import type { IdeaId, SpaceId } from "../ids";
import type { ModelStatus } from "../port";
import type { ModelRef } from "../types";
import type { AuthoredQuestions } from "../record/space-teaching";
import { ModelError, providerOf, type AskOptions, type Asking } from "../models/models";
import { streamed, type Streamed } from "../models/streamed";
import type { About, TaskInfo } from "../models/tasks";
import {
  BANK_ROWS,
  BANK_TASK,
  NOT_JSON,
  REFILL_TASK,
  WHOLE_TASK,
  bankRequest,
  readBank,
  readRefill,
  readWhole,
  refillRequest,
  wholeRequest,
  type BankInput,
  type Dropped,
  type RefillInput,
  type RefillResult,
  type WholeInput,
} from "./bank";
import { CHECK_ROWS, CHECK_TASK, checkRequest, readCheck, type CheckInput, type Verdict } from "./check";
import {
  LESSON_ROWS,
  LESSON_TASK,
  lessonRedo,
  lessonRequest,
  lessonSoFar,
  previewLesson,
  readLesson,
  type LessonInput,
  type LessonPreview,
  type LessonResult,
} from "./lesson";

export type { BankPoint, LessonText, RefillInput, RefillPoint } from "./bank";
export type { Complaint, LessonPreview, LessonWritten } from "./lesson";
export { BANK_MARKER, REFILL_MARKER, WHOLE_MARKER } from "./bank";
export { CHECK_MARKER, CHECK_TASK } from "./check";
export {
  LESSON_MARKER,
  LESSON_TASK,
  MAX_CARDS,
  MAX_COMPLAINTS,
  MIN_CARDS,
  aboutCards,
  lessonSoFar,
  openerFor,
} from "./lesson";

interface CheckedLesson {
  readonly verdict: Verdict;
  readonly independent: boolean;
}

/** Questions in batches by the model that wrote each, and what the reader dropped. */
export interface WrittenBank {
  readonly batches: readonly AuthoredQuestions[];
  readonly dropped: Dropped;
}

export interface Teaching {
  /** An idea's lesson, or the answer that it is several ideas (Standard tier). */
  lesson(
    input: LessonInput,
    onPartial: (preview: LessonPreview) => void,
    onStatus?: (status: ModelStatus) => void,
    work?: AskOptions["work"],
  ): Streamed<LessonResult>;
  /** An idea's first bank (Standard tier): one batch, or, if the whole reply cannot be had, one per key point. */
  bank(
    input: BankInput,
    onStatus?: (status: ModelStatus) => void,
    work?: AskOptions["work"],
  ): { readonly result: Promise<WrittenBank>; stop(): void };
  refill(input: RefillInput, work?: AskOptions["work"]): Streamed<RefillResult>;
  whole(input: WholeInput, work?: AskOptions["work"]): Streamed<RefillResult>;
  /** Asked of a model on a provider other than `writtenBy`'s, if any is on. */
  check(input: CheckInput, writtenBy: ModelRef, work?: AskOptions["work"]): Streamed<CheckedLesson>;
}

const aboutOf = (input: {
  readonly idea: { readonly title: string };
  readonly about?: { readonly space: SpaceId; readonly idea: IdeaId };
}): About => ({ name: input.idea.title, ...(input.about ?? {}) });

/** A top-up for one key point names it, so the feed's lines for one idea do not read as a repeat. */
const refillAbout = (ask: RefillInput): About => {
  const only = ask.points.length === 1 ? (ask.points[0]?.point.text.trim().replace(/\s+/g, " ") ?? null) : null;
  return only === null
    ? aboutOf(ask)
    : { ...aboutOf(ask), name: `${ask.idea.title} · ${only.length > 32 ? `${only.slice(0, 31).trimEnd()}…` : only}` };
};

const addDropped = (a: Dropped, b: Dropped): Dropped => ({
  untaught: a.untaught + b.untaught,
  shape: a.shape + b.shape,
  transferContext: a.transferContext + b.transferContext,
  repeated: a.repeated + b.repeated,
  misplaced: a.misplaced + b.misplaced,
});

export function createTeaching(models: Asking): Teaching {
  return {
    lesson(input, onPartial, onStatus, work) {
      const shown: { preview: LessonPreview | null } = { preview: null };
      let stopped = false;
      let reply = "";
      // The feed hears the page's own count of whole cards, from the same preview.
      const progress = () => {
        if (!shown.preview) return null;
        const so = lessonSoFar(shown.preview.cards, false, input.points.length);
        return { done: so.cards.length, of: so.of };
      };
      let current: Streamed<LessonResult> = streamed(models, LESSON_TASK, lessonRequest(input), {
        about: aboutOf(input),
        read: (t) => ((reply = t), readLesson(t, input)),
        preview: { of: previewLesson, show: (preview) => ((shown.preview = preview), onPartial(preview)) },
        onStatus,
        work,
        progress,
      });
      const result = (async () => {
        try {
          return await current.result;
        } catch (e) {
          const redo =
            !stopped && e instanceof ModelError && e.code === "INVALID" ? lessonRedo(input, reply, e.reason) : null;
          if (!redo) throw e;
          // The first reply stands for the second while it comes, but only if its JSON was complete, so a card cut off
          // is never shown as whole.
          if (shown.preview && findJson(reply) !== undefined) onPartial({ ...shown.preview, done: true });
          current = streamed(models, LESSON_TASK, redo.request, {
            about: aboutOf(input),
            read: redo.read,
            onStatus,
            work,
          });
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
        const first = streamed(models, BANK_TASK, bankRequest(input), {
          about: aboutOf(input),
          read: (t) => readBank(t, input),
          onStatus,
          work,
        });
        current = first;
        try {
          const { value, by } = await first.result;
          return { batches: [{ questions: value.questions, by }], dropped: value.dropped };
        } catch (e) {
          // Too big a reply (timed out, or cut): ask for each key point alone.
          const m = e instanceof ModelError ? e : null;
          const cut = m?.code === "INVALID" && m.reason === NOT_JSON;
          if (stopped || !m || (m.code !== "TIMEOUT" && !cut)) throw e;
        }
        const batches: AuthoredQuestions[] = [];
        let dropped: Dropped = { untaught: 0, shape: 0, transferContext: 0, repeated: 0, misplaced: 0 };
        let failure: unknown = null;
        for (const point of input.points) {
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
          const questions = batches.flatMap((b) => b.questions);
          const ask: RefillInput = {
            space: input.space,
            idea: input.idea,
            lesson: input.lesson,
            ...(input.about ? { about: input.about } : {}),
            // The learner waits for this, so no transfer case (upkeep writes those).
            points: [
              {
                point,
                need: { practice: point.practice, transfer: false },
                have: { types: [], prompts: questions.map((q) => q.prompt) },
              },
            ],
            others: input.points.filter((p) => p.id !== point.id).map((p) => p.text),
            contexts: [...(input.used ?? []), ...questions.flatMap((q) => (q.context ? [q.context] : []))],
          };
          const one = streamed(models, REFILL_TASK, refillRequest(ask), {
            about: refillAbout(ask),
            read: (t) => readRefill(t, ask),
            onStatus,
            work,
          });
          current = one;
          try {
            const got = await one.result;
            batches.push({ questions: got.value.questions, by: got.by });
            dropped = addDropped(dropped, got.value.dropped);
          } catch (e) {
            // A key point that cannot be had is left for the top-up; if none can, the idea fails with the last reason.
            if (stopped || (e instanceof ModelError && e.code === "STOPPED")) throw e;
            failure = e;
          }
        }
        if (batches.length === 0) throw failure;
        if (input.missed && input.missed.length > 0) {
          // A rewrite answers the learner's "This wasn't taught" only with these fair versions, so one that cannot be
          // had fails the bank.
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
          const questions = batches.flatMap((b) => b.questions);
          const ask: RefillInput = {
            space: input.space,
            idea: input.idea,
            lesson: input.lesson,
            ...(input.about ? { about: input.about } : {}),
            points: input.points.map((point) => ({
              point,
              need: { practice: 0, transfer: false },
              have: { types: [], prompts: questions.filter((q) => q.keyPoints[0] === point.id).map((q) => q.prompt) },
            })),
            others: [],
            contexts: [...(input.used ?? []), ...questions.flatMap((q) => (q.context ? [q.context] : []))],
            missed: input.missed,
          };
          const fair = streamed(models, REFILL_TASK, refillRequest(ask), {
            about: refillAbout(ask),
            read: (t) => readRefill(t, ask),
            onStatus,
            work,
          });
          current = fair;
          const got = await fair.result;
          batches.push({ questions: got.value.questions, by: got.by });
          dropped = addDropped(dropped, got.value.dropped);
        }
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
    refill: (input, work) =>
      streamed(models, REFILL_TASK, refillRequest(input), {
        about: refillAbout(input),
        read: (t) => readRefill(t, input),
        work,
      }),
    whole: (input, work) =>
      streamed(models, WHOLE_TASK, wholeRequest(input), {
        about: aboutOf(input),
        read: (t) => readWhole(t, input),
        work,
      }),
    check(input, writtenBy, work) {
      const request = checkRequest(input);
      const reply = models.askElsewhere(CHECK_TASK, providerOf(writtenBy), request.system, request.messages, {
        about: aboutOf(input),
        work,
        read: (text) => readCheck(text, input),
      });
      const result = reply.result.then(({ value, independent, by }) => ({
        value: { verdict: value, independent },
        by,
      }));
      result.catch(() => undefined);
      return { result, stop: () => reply.stop() };
    },
  };
}

/** In Settings' order. */
export const TEACHING_ROWS: readonly TaskInfo[] = [...LESSON_ROWS, ...CHECK_ROWS, ...BANK_ROWS];
