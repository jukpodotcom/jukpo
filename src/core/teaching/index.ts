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
 * any), the json flag, streaming, that a refused reply is `INVALID` with a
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
import type { ChatMessage, ModelStatus } from "../port";
import type { ModelRef } from "../types";
import { ModelError, providerOf, type AskOptions, type Models } from "../models/models";
import type { About, SystemPrompt, TaskId, TaskInfo } from "../models/tasks";
import { BANK_ROWS, BANK_TASK, NOT_QUESTIONS, REFILL_TASK, WHOLE_TASK, bankRequest, readBank, readRefill, readWhole, refillRequest, wholeRequest, type BankInput, type BankResult, type RefillInput, type RefillResult, type WholeInput } from "./bank";
import { CHECK_ROWS, CHECK_TASK, checkRequest, readCheck, type CheckInput, type Verdict } from "./check";
import { LESSON_ROWS, LESSON_TASK, lessonRedo, lessonRequest, lessonSoFar, previewLesson, readLesson, type LessonInput, type LessonPreview, type LessonResult } from "./lesson";

export type { BankPoint, LessonText, RefillInput, RefillPoint } from "./bank";
export type { Complaint, LessonPreview, LessonWritten } from "./lesson";
export { BANK_MARKER, REFILL_MARKER, WHOLE_MARKER } from "./bank";
export { CHECK_MARKER, CHECK_TASK } from "./check";
export { LESSON_MARKER, LESSON_TASK, MAX_CARDS, MAX_COMPLAINTS, MIN_CARDS, aboutCards, lessonSoFar, openerFor } from "./lesson";

/** Work under way, with the model that did it. */
interface Taught<T> {
  readonly result: Promise<{ readonly value: T; readonly by: ModelRef }>;
  stop(): void;
}
interface CheckedLesson {
  readonly verdict: Verdict;
  /** False when no other provider could check. */
  readonly independent: boolean;
}

export interface Teaching {
  /** An idea's lesson, or the answer that it is several ideas (Standard tier, streamed). */
  lesson(input: LessonInput, onPartial: (preview: LessonPreview) => void, onStatus?: (status: ModelStatus) => void, work?: AskOptions["work"]): Taught<LessonResult>;
  /** The whole grid of questions (Standard tier). Falls back to one refill call per key point if the whole reply cannot be had. */
  bank(input: BankInput, onStatus?: (status: ModelStatus) => void, work?: AskOptions["work"]): Taught<BankResult>;
  /** More questions for an idea's short key points, all of them in one call (Standard tier). */
  refill(input: RefillInput, work?: AskOptions["work"]): Taught<RefillResult>;
  /** One whole-idea question, on every key point of the idea (Standard tier). */
  whole(input: WholeInput, work?: AskOptions["work"]): Taught<RefillResult>;
  /** Whether a lesson is right, asked of a model on a provider other than `writtenBy`'s if any is on. */
  check(input: CheckInput, writtenBy: ModelRef, work?: AskOptions["work"]): Taught<CheckedLesson>;
}

/** What a call is for, for the model work feed: the idea's title, and its ids when the caller gave them. */
const aboutOf = (input: { readonly idea: { readonly title: string }; readonly about?: { readonly space: SpaceId; readonly idea: IdeaId } }): About => ({ name: input.idea.title, ...(input.about ?? {}) });

/** A top-up for one key point (the bank written point by point) names it, so the lines for one idea do not read as a repeat; one for several is the idea's. */
const refillAbout = (ask: RefillInput): About => {
  const only = ask.points.length === 1 ? ask.points[0]!.point.text.trim().replace(/\s+/g, " ") : null;
  return only === null ? aboutOf(ask) : { ...aboutOf(ask), name: `${ask.idea.title} · ${only.length > 32 ? `${only.slice(0, 31).trimEnd()}…` : only}` };
};

export function createTeaching(models: Models): Teaching {
  /** A started reply and how to read it: `read` turns the whole text into a value or a reason; `progress`, how far it is, for the feed. */
  function run<T>(task: TaskId, request: { system: SystemPrompt; messages: readonly ChatMessage[] }, about: About, read: (text: string) => T | string, onText?: (soFar: string) => void, onStatus?: (status: ModelStatus) => void, work?: AskOptions["work"], progress?: AskOptions["progress"]): Taught<T> {
    let text = "";
    let settled = false;
    const reply = models.ask(task, request.system, request.messages, {
      json: true,
      about,
      work,
      onText: (piece) => {
        text += piece;
        if (!settled) onText?.(text);
      },
      ...(onStatus ? { onStatus: (status: ModelStatus) => !settled && onStatus(status) } : {}),
      ...(progress ? { progress } : {}),
    });
    const result = (async () => {
      // The author is the model that answered this call, not the one a later read of the settings would name.
      const { text, by } = await reply.result;
      return { value: models.checked(task, read(text)), by };
    })();
    void result.then(() => (settled = true), () => (settled = true));
    return { result, stop: () => reply.stop() };
  }

  return {
    lesson(input, onPartial, onStatus, work) {
      let last = "";
      // Set inside `show`, which the compiler does not follow: hence the cast.
      let shown = null as LessonPreview | null;
      const show = (text: string) => {
        const preview = previewLesson(text);
        const key = JSON.stringify(preview);
        if (key === last) return;
        last = key;
        shown = preview;
        onPartial(preview);
      };
      let stopped = false;
      let reply = "";
      // The feed hears the cards the page would show as whole, of about how many: the page's count, from the same preview.
      const progress = () => {
        if (!shown) return null;
        const so = lessonSoFar(shown.cards, false, input.points.length);
        return { done: so.cards.length, of: so.of };
      };
      let current: Taught<LessonResult> = run(LESSON_TASK, lessonRequest(input), aboutOf(input), (t) => ((reply = t), readLesson(t, input)), show, onStatus, work, progress);
      const result = (async () => {
        try {
          return await current.result;
        } catch (e) {
          const redo = !stopped && e instanceof ModelError && e.code === "INVALID" ? lessonRedo(input, reply, e.message) : null;
          if (!redo) throw e;
          // The second reply only sets the same lesson out again: the first stands for it, whole, while it comes; but only
          // a first reply that ended whole (its JSON complete), so a card it was cut off in is never shown as whole.
          if (shown && findJson(reply) !== undefined) onPartial({ ...shown, done: true });
          current = run(LESSON_TASK, redo, aboutOf(input), (t) => readLesson(t, input), undefined, onStatus, work);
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
        const first = run(BANK_TASK, bankRequest(input), aboutOf(input), (t) => readBank(t, input), undefined, onStatus, work);
        current = first;
        try {
          return await first.result;
        } catch (e) {
          // Too big a reply: it timed out, or came back cut. Ask for each key point alone.
          const m = e instanceof ModelError ? e : null;
          const cut = m?.code === "INVALID" && m.message === NOT_QUESTIONS;
          if (stopped || !m || (m.code !== "TIMEOUT" && !cut)) throw e;
        }
        const questions: BankResult["questions"][number][] = [];
        const dropped = { untaught: 0, shape: 0, transferContext: 0, repeated: 0, misplaced: 0 };
        let by: ModelRef | null = null;
        let failure: unknown = null;
        for (const point of input.points) {
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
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
          const one = run(REFILL_TASK, refillRequest(ask), refillAbout(ask), (t) => readRefill(t, ask), undefined, onStatus, work);
          current = one;
          try {
            const got = await one.result;
            by = got.by;
            questions.push(...got.value.questions);
            for (const k of Object.keys(dropped) as (keyof typeof dropped)[]) dropped[k] += got.value.dropped[k];
          } catch (e) {
            // One key point that cannot be had is left for the top-up; if none can, the idea fails with the last reason.
            if (stopped || (e instanceof ModelError && e.code === "STOPPED")) throw e;
            failure = e;
          }
        }
        if (!by) throw failure;
        return { value: { questions, dropped }, by };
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
    refill: (input, work) => run(REFILL_TASK, refillRequest(input), refillAbout(input), (t) => readRefill(t, input), undefined, undefined, work),
    whole: (input, work) => run(WHOLE_TASK, wholeRequest(input), aboutOf(input), (t) => readWhole(t, input), undefined, undefined, work),
    check(input, writtenBy, work) {
      const request = checkRequest(input);
      const reply = models.askElsewhere(CHECK_TASK, providerOf(writtenBy), request.system, request.messages, { json: true, about: aboutOf(input), work });
      const result = reply.result.then(({ text, independent, by }) => {
        const verdict = models.checked(CHECK_TASK, readCheck(text, input));
        return { value: { verdict, independent }, by };
      });
      result.catch(() => undefined);
      return { result, stop: () => reply.stop() };
    },
  };
}

/** Teaching's rows of the task table, in Settings' order (the core's entry assembles the table). */
export const TEACHING_ROWS: readonly TaskInfo[] = [...LESSON_ROWS, ...CHECK_ROWS, ...BANK_ROWS];
