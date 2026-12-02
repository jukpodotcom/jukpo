/**
 * "This wasn't taught" and "Report an error", on a question, a card or the lesson as a whole.
 *
 * Hides: what a report is about (a past step looked at, else the step; a question named on screen or still in the bank,
 * with its answer), writing it to the Space it was made in, whatever is open by the time it is written, handing the
 * work that answers it to the lesson cache, and what the learner is told after (`Notice`).
 *
 * What a caller may rely on: one press is one report (a second while the first is written does nothing); a question an
 * earlier report took out is said so, and nothing is written; `report` gives the notice once the report is written and
 * the page is at the head with it (null when nothing was written). A report written is acknowledged even if the head
 * cannot be read again after it: that failure is the page's error.
 */
import { report as write, type Objection } from "../grading";
import { cleanNote } from "../record/note";
import { bankOf, type Asking } from "./asking";
import type { HeadOf } from "./head";
import type { Screen, Work } from "./screen";
import type { Notice } from "./session";
import type { Study, StudyDeps } from "./study";

/** A report on a question an earlier report has already taken out of its bank. */
const QUESTION_GONE: Notice = {
  kind: "questionGone",
  text: "That question has already been taken out, so there is nothing more to report on it.",
};

/**
 * A report is in, and this idea's lesson has been written again as often as a day allows: it waits for the next one.
 */
const CAPPED: Notice = {
  kind: "reportCapped",
  text:
    "Thank you. This lesson has already been written again several times today, so what you said is kept and goes " +
    "into the next time it is written, later. Until then it stays as it is. Carry on meanwhile.",
};

/**
 * What the learner is told once a report is in: what will happen, about how long, and what to do meanwhile. A report on
 * a question says what becomes of the question; one on a card or on the lesson as a whole is one answer, since either
 * has the lesson written again.
 */
const REPORTED = {
  error: {
    question:
      "Thank you. That answer was set aside and we won't ask that question again. A new question is being written " +
      "to take its place, usually about a minute; carry on meanwhile.",
    lesson:
      "Thank you. The lesson is being written again with what you said, usually about a minute. Answers until then " +
      "were set aside. Carry on or go back: it carries on.",
  },
  notTaught: {
    question:
      "Thank you. That answer was set aside. The lesson is being written again so that it teaches this, usually " +
      "about a minute; read it when it is ready and the question comes back after it.",
    lesson:
      "Thank you. The lesson is being written again to teach what was missing, usually about a minute. Answers " +
      "until then were set aside. Carry on or go back: it carries on.",
  },
} as const;

export function createReporting(
  screen: Screen,
  asks: Pick<Asking, "askOf" | "screenAsks">,
  head: Pick<HeadOf, "toHeadNow">,
  deps: Pick<StudyDeps, "lessons"> & { settle(): void },
): Pick<Study, "report"> {
  const { intent, read, publish, requireSpace, fail } = screen;
  const { askOf, screenAsks } = asks;
  const { toHeadNow } = head;
  /** The sessions writing a report now. */
  const reporting = new WeakSet<Work>();
  return {
    report: (what, on, note, about) =>
      intent(async (c) => {
        if (reporting.has(c.w)) return null;
        // One report per press: a second press (or Enter) while the first is being written would otherwise be a second
        // report, about the lesson.
        reporting.add(c.w);
        try {
          // The Space it is made in, taken now: another idea may be open by the time the bank is read.
          const handle = requireSpace();
          const step = c.s.step;
          // What is on screen is what is reported on: a past step looked at, else the step.
          const look = c.s.look;
          const idea = c.s.idea;
          // The question the report is about: the one it is told of (on screen above the one asked, or still in the
          // bank), else the one on screen.
          const named = about ? screenAsks().find((a) => a.question.id === about.question) : askOf();
          const bank = about && !named ? await read() : null;
          const question =
            named?.question ?? (about && bank ? bankOf(bank.view).find((q) => q.id === about.question) : undefined);
          const attempt = about ? (about.attempt ?? named?.attempt ?? null) : (named?.attempt ?? null);
          // A question that is gone (told of, and in neither place) is nothing to report on.
          if (on === "question" && about && !question) {
            publish(c.g, { notice: QUESTION_GONE });
            return null;
          }
          const card = look
            ? look.kind === "card"
              ? (look.id ?? undefined)
              : undefined
            : step.kind === "card"
              ? c.w.lesson?.cards[step.index]?.card
              : undefined;
          const objection: Objection =
            on === "question" && question
              ? { on: "question", idea, question: question.id, ...(attempt ? { attempt } : {}) }
              : on === "card" && card
                ? { on: "card", idea, card }
                : { on: "lesson", idea };
          const retired = await write(handle, what, objection, note);
          // A question reported as wrong is retired and its answer cancelled; a card or the lesson freezes the idea
          // until a new lesson is written; a question that was not taught stays. What work answers it is the lesson
          // cache's (lessons.ts).
          const q = objection.on === "question" ? (question ?? null) : null;
          const answered = deps.lessons.answerReport(c.s.space, idea, {
            what,
            on: objection.on,
            ...(q ? { question: { keyPoints: q.keyPoints, type: q.type, prompt: q.prompt } } : {}),
            retired,
            note: cleanNote(note),
          });
          const notice: Notice =
            answered === "capped"
              ? CAPPED
              : { kind: "reported", text: REPORTED[what][objection.on === "question" ? "question" : "lesson"] };
          // The report is in: a head that cannot be read again is the page's error, not a report lost.
          await toHeadNow(c.g, { notice }).catch((e: unknown) => fail(c.g, e));
          deps.settle();
          return notice;
        } finally {
          reporting.delete(c.w);
        }
      }, null),
  };
}
