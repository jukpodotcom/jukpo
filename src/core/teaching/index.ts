/**
 * Teaching: asking a model for an idea's lesson, its question bank, more
 * questions for one key point, and an independent check of a lesson, and
 * getting validated results back.
 *
 * This directory is the one place that knows what the model is asked and how it
 * must answer for teaching: every prompt, every reply's schema, the labels that
 * stand for ids, and the checks a finished reply passes (`lesson.ts`,
 * `bank.ts`, `check.ts`). Nothing here writes the record; `../lessons.ts` does,
 * after `result` has resolved.
 *
 * Hides: tiers (Standard writes; the check goes to another provider's tier if
 * any), the json flag, streaming, that a refused reply is `INVALID` with a
 * sentence for the learner, which model wrote (`by`), and the fallback when a
 * whole bank cannot be had (it timed out, or came back cut): the bank is then
 * written one key point at a time with the refill prompt.
 *
 * What a caller may rely on: `result` resolves with a validated value or rejects
 * with a `ModelError`; `stop()` is safe at any moment and ends the work with
 * `STOPPED`; `onPartial` is called with what a lesson has said so far, only
 * when it grew, and never after `result` has settled.
 *
 * Design it twice
 * ---------------
 * Chosen: four functions returning `{ result, stop }`, as `drafting/` does,
 * because each has its own input, output and checks. Rejected: one `teach(kind,
 * input)` that returns a union; the caller would narrow it every time and the
 * prompts still would not share anything but streaming.
 */
import type { ChatMessage } from "../port";
import type { ModelRef } from "../types";
import { ModelError, type Models } from "../models";
import { BANK_TASK, MIN_KEPT, REFILL_TASK, bankRequest, readBank, readRefill, refillRequest, type BankInput, type BankResult, type RefillInput, type RefillResult } from "./bank";
import { CHECK_TASK, checkRequest, readCheck, type CheckInput, type Verdict } from "./check";
import { LESSON_TASK, lessonRequest, previewLesson, readLesson, type LessonInput, type LessonPreview, type LessonResult } from "./lesson";

export type { BankInput, BankPoint, BankResult, Dropped, DropReason, LessonText, RefillInput, RefillResult } from "./bank";
export type { CheckInput, Verdict } from "./check";
export type { LessonInput, LessonPreview, LessonResult, LessonSplit, LessonWritten } from "./lesson";
export { BANK_MARKER, BANK_TASK, MIN_KEPT, MIN_TYPES, REFILL_MARKER, REFILL_TASK } from "./bank";
export { CHECK_MARKER, CHECK_TASK } from "./check";
export { LESSON_MARKER, LESSON_TASK } from "./lesson";
export { appearsIn } from "./shared";

/** Work under way, with the model that did it. */
export interface Taught<T> {
  readonly result: Promise<{ readonly value: T; readonly by: ModelRef }>;
  stop(): void;
}
export interface CheckedLesson {
  readonly verdict: Verdict;
  /** False when no other provider could check. */
  readonly independent: boolean;
}

export interface Teaching {
  /** An idea's lesson, or the answer that it is several ideas (Standard tier, streamed). */
  lesson(input: LessonInput, onPartial: (preview: LessonPreview) => void): Taught<LessonResult>;
  /** The whole grid of questions (Standard tier). Falls back to one refill call per key point if the whole reply cannot be had. */
  bank(input: BankInput): Taught<BankResult>;
  /** More questions for one key point (Standard tier). */
  refill(input: RefillInput): Taught<RefillResult>;
  /** Whether a lesson is right, asked of a model on a provider other than `writtenBy`'s if any is on. */
  check(input: CheckInput, writtenBy: ModelRef): Taught<CheckedLesson>;
}

export function createTeaching(models: Models): Teaching {
  /** A started reply and how to read it: `read` turns the whole text into a value or a reason. */
  function run<T>(task: string, request: { system: string; messages: readonly ChatMessage[] }, read: (text: string) => T | string, onText?: (soFar: string) => void): Taught<T> {
    let text = "";
    let settled = false;
    const reply = models.ask(task, "standard", request.system, request.messages, {
      json: true,
      onText: (piece) => {
        text += piece;
        if (!settled) onText?.(text);
      },
    });
    const result = (async () => {
      const whole = await reply.result;
      const by = await models.modelOf("standard");
      const done = read(whole);
      if (typeof done === "string") throw new ModelError("INVALID", done);
      if (!by) throw new ModelError("NO_MODEL", "No model is chosen yet: pick one for the Standard tier.");
      return { value: done, by };
    })();
    void result.then(() => (settled = true), () => (settled = true));
    return { result, stop: () => reply.stop() };
  }

  return {
    lesson(input, onPartial) {
      let last = "";
      return run(LESSON_TASK, lessonRequest(input), (t) => readLesson(t, input), (text) => {
        const preview = previewLesson(text);
        const key = JSON.stringify(preview);
        if (key === last) return;
        last = key;
        onPartial(preview);
      });
    },
    bank(input) {
      let stopped = false;
      let current: { stop(): void } | null = null;
      const result = (async () => {
        const first = run(BANK_TASK, bankRequest(input), (t) => readBank(t, input));
        current = first;
        try {
          return await first.result;
        } catch (e) {
          // Too big a reply: it timed out, or came back cut. Ask for each key point alone.
          const m = e instanceof ModelError ? e : null;
          const cut = m?.code === "INVALID" && /did not answer with questions/.test(m.message);
          if (stopped || !m || (m.code !== "TIMEOUT" && !cut)) throw e;
        }
        const questions: BankResult["questions"][number][] = [];
        const dropped = { untaught: 0, shape: 0, transferContext: 0, repeated: 0, misplaced: 0 };
        let by: ModelRef | null = null;
        for (const point of input.points) {
          if (stopped) throw new ModelError("STOPPED", "Stopped.");
          const ask: RefillInput = {
            space: input.space,
            idea: input.idea,
            lesson: input.lesson,
            point,
            others: input.points.filter((p) => p.id !== point.id).map((p) => p.text),
            need: { practice: input.practice, transfer: true },
            have: { types: [], prompts: questions.map((q) => q.prompt), contexts: questions.flatMap((q) => (q.context ? [q.context] : [])) },
          };
          const one = run(REFILL_TASK, refillRequest(ask), (t) => readRefill(t, ask));
          current = one;
          const got = await one.result;
          by = got.by;
          questions.push(...got.value.questions);
          for (const k of Object.keys(dropped) as (keyof typeof dropped)[]) dropped[k] += got.value.dropped[k];
        }
        const short = input.points.map((p) => {
          const mine = questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === p.id);
          return { keyPoint: p.id, practice: mine.filter((q) => q.type !== "transfer").length, transfer: mine.some((q) => q.type === "transfer") };
        });
        return { value: { questions, dropped, short: short.filter((s) => s.practice < MIN_KEPT || !s.transfer) }, by: by! };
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
    refill: (input) => run(REFILL_TASK, refillRequest(input), (t) => readRefill(t, input)),
    check(input, writtenBy) {
      const request = checkRequest(input);
      const reply = models.askElsewhere(CHECK_TASK, "deep", writtenBy.provider, request.system, request.messages, { json: true });
      const result = reply.result.then(({ text, independent, by }) => {
        const verdict = readCheck(text, input);
        if (typeof verdict === "string") throw new ModelError("INVALID", verdict);
        return { value: { verdict, independent }, by };
      });
      result.catch(() => undefined);
      return { result, stop: () => reply.stop() };
    },
  };
}
