/**
 * The practice round of the idea on screen, for as long as its session lasts: the questions the session has put to the
 * learner and in what order, the round's tally of misses in a row (counted by practice.ts), the key point missed last,
 * the answers whose grade is still to land, and the one top-up a round asks for.
 *
 * Hides: that the order is a set kept in the order asked, the question asked last at its end (practice.ts goes round it
 * longest ago first); that an answer not known yet (typed words, or a pick's reason, the model still to read them) counts
 * as answered, neither right nor a miss, until its grade lands, and then counts once, as if it had been known at once;
 * that Practice pressed again begins the tally and the top-up again but keeps what was asked and what is still to be
 * graded; and that only the upkeep the round asked for last takes the line "more are being written" down (a round
 * before it may still be in flight).
 *
 * What a caller may rely on: one round per session (screen.ts makes it with the session's work); nothing here reads or
 * writes the record or the screen.
 */
import type { EventId, KeyPointId, QuestionId } from "../ids";
import type { Rules } from "../learning/rules";
import type { Question } from "../types";
import { keepOn, marked, NEW_TALLY, tally } from "./practice";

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
  /** Practice is begun again: the tally and the top-up begin again. */
  begin(): void;
  /** "Keep practising" at the offer: the offer comes again only after as many misses in a row again. */
  keepOn(): void;
  /** An answer known at once: right, or a miss in the row. */
  answered(question: Question, right: boolean): void;
  /** An answer not known yet (`attempt`, with the words `sent`): answered, neither right nor a miss until it is `graded`. */
  sent(question: Question, attempt: EventId, sent: string): void;
  /** What reading the grade of an answer not known yet needs; null once it has counted (or if it never waited). */
  waiting(attempt: EventId): Sent | null;
  /** The grade of an answer not known yet is known: it counts, right or a miss, as if known at once; once. */
  graded(attempt: EventId, right: boolean): void;
  /**
   * The round goes round the bank again with the bank short: the rest of it is asked for, once a round. Returns what to call when that
   * upkeep is over, which says whether the line "more are being written" is this upkeep's to take down; null if the round asked already.
   */
  topUp(): (() => boolean) | null;
}

export function createRound(rules: () => Rules): Round {
  const asked = new Set<QuestionId>();
  const waiting = new Map<EventId, Sent>();
  let t = NEW_TALLY;
  let lastMissed: KeyPointId | null = null;
  let toppedUp = false;
  let topUp: object | null = null;

  const missed = (question: Question): void => {
    lastMissed = question.keyPoints[0] ?? null;
  };

  return {
    asked,
    get offer() {
      return t.offer;
    },
    get lastMissed() {
      return lastMissed;
    },
    put(question) {
      asked.delete(question);
      asked.add(question);
    },
    begin() {
      t = NEW_TALLY;
      toppedUp = false;
      topUp = null;
    },
    keepOn() {
      t = keepOn(t);
    },
    answered(question, right) {
      t = tally(t, right, rules());
      if (!right) missed(question);
    },
    sent(question, attempt, sent) {
      t = tally(t, null, rules());
      waiting.set(attempt, { question, sent });
    },
    waiting: (attempt) => waiting.get(attempt) ?? null,
    graded(attempt, right) {
      const u = waiting.get(attempt);
      if (!u) return;
      waiting.delete(attempt);
      t = marked(t, right, rules());
      if (!right) missed(u.question);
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
