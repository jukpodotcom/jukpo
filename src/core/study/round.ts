/**
 * The practice round of the idea on screen, for as long as its session lasts: the questions asked and their order, the
 * answers given (whose misses in a row practice.ts judges), and the one top-up a round asks for.
 *
 * An answer not known yet (the model still to read it) is neither right nor a miss until its grade lands, and then
 * counts once, in the place it was given. Practice pressed again begins the answers and the top-up again, but keeps
 * what was asked and what is still to be graded.
 */
import type { EventId, KeyPointId, QuestionId } from "../ids";
import type { Rules } from "../learning/rules";
import type { Question } from "../types";
import { offersLesson } from "./practice";

/** An answer counted as not known yet: what reading its grade needs (its question and the words sent). */
export interface Sent {
  readonly question: Question;
  readonly sent: string;
}

export interface Round {
  /** Every question the session has put to the learner, the one asked last at the end. */
  readonly asked: ReadonlySet<QuestionId>;
  /** Misses in a row offer the lesson again, at Next. */
  readonly offer: boolean;
  /** The key point of the question missed last, for the offer's "Read the lesson". */
  readonly lastMissed: KeyPointId | null;
  /** A question is put to the learner: it goes last in the order. */
  put(question: QuestionId): void;
  /** Practice is begun again: the answers counted and the top-up begin again. */
  begin(): void;
  /**
   * "Keep practising" at the offer: the answers counted begin again, so the offer comes only after as many misses in a
   * row again.
   */
  keepOn(): void;
  /** An answer known at once: right, or a miss in the row. */
  answered(question: Question, right: boolean): void;
  /**
   * An answer not known yet (`attempt`, with the words `sent`): answered, neither right nor a miss until it is
   * `graded`.
   */
  sent(question: Question, attempt: EventId, sent: string): void;
  /** What reading the grade of an answer not known yet needs; null once it has counted (or if it never waited). */
  waiting(attempt: EventId): Sent | null;
  /** The grade of an answer not known yet is known: it counts, right or a miss, in the place it was given; once. */
  graded(attempt: EventId, right: boolean): void;
  /**
   * The round goes round the bank again with the bank short: the rest of it is asked for, once a round. Returns what to
   * call when that upkeep is over, which says whether the line "more are being written" is this upkeep's to take down;
   * null if the round asked already.
   */
  topUp(): (() => boolean) | null;
}

/** One answer the round counts: right, a miss, or not known yet (`null`, its `attempt` to be graded). */
interface Given {
  readonly question: Question;
  readonly attempt: EventId | null;
  right: boolean | null;
}

export function createRound(rules: () => Rules): Round {
  const asked = new Set<QuestionId>();
  const waiting = new Map<EventId, Sent>();
  let given: Given[] = [];
  let toppedUp = false;
  let topUp: object | null = null;

  return {
    asked,
    get offer() {
      return offersLesson(
        given.map((g) => g.right),
        rules(),
      );
    },
    get lastMissed() {
      return given.findLast((g) => g.right === false)?.question.keyPoints[0] ?? null;
    },
    put(question) {
      asked.delete(question);
      asked.add(question);
    },
    begin() {
      given = [];
      toppedUp = false;
      topUp = null;
    },
    keepOn() {
      given = [];
    },
    answered(question, right) {
      given.push({ question, attempt: null, right });
    },
    sent(question, attempt, sent) {
      given.push({ question, attempt, right: null });
      waiting.set(attempt, { question, sent });
    },
    waiting: (attempt) => waiting.get(attempt) ?? null,
    graded(attempt, right) {
      if (!waiting.delete(attempt)) return;
      const at = given.find((g) => g.attempt === attempt);
      if (at) at.right = right;
    },
    topUp() {
      if (toppedUp) return null;
      toppedUp = true;
      const mine = {};
      topUp = mine;
      return () => {
        if (topUp !== mine) return false;
        topUp = null;
        return true;
      };
    },
  };
}
