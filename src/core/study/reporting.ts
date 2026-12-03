/**
 * What the learner says against what they are taught: "This wasn't taught" and "Report an error" on a question, card or
 * lesson, and "Too big" or "Too small" on the idea. One press is one report, written to the Space it was made in
 * whatever is open by then; a question an earlier report took out is said so and nothing is written. `size` writes
 * nothing: a split or join is only proposed.
 */
import { report as write, type Objection } from "../grading";
import type { EventId, QuestionId } from "../ids";
import { asked } from "../learning/size";
import { cleanNote } from "../record/note";
import { ideaIn } from "../record/replay";
import { bankOf, type Asking } from "./asking";
import type { HeadOf } from "./head";
import type { Screen, Work } from "./screen";
import type { Notice } from "./session";
import type { StudyDeps } from "./study";

/** A report on a question an earlier report has already taken out of its bank. */
const QUESTION_GONE: Notice = {
  kind: "questionGone",
  text: "That question has already been taken out, so there is nothing more to report on it.",
};

/** A report is in, and this idea's lesson has been written again as often as a day allows. */
const CAPPED: Notice = {
  kind: "reportCapped",
  text:
    "Thank you. This lesson has already been written again several times today, so what you said is kept and goes " +
    "into the next time it is written, later. Until then it stays as it is. Carry on meanwhile.",
};

/** What the learner is told once a report is in: what will happen, about how long, and what to do meanwhile. */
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

/** What the learner says against the question, the card, the lesson or the idea's size (`Study.objections`). */
export interface StudyObjections {
  /**
   * "This wasn't taught" or "Report an error" on the question on screen, the card, or the lesson, with an optional
   * one-line `note`. A question reported as wrong is withdrawn and replaced; one not taught stays and the lesson is
   * written again. `about` names a question other than the one on screen (a card draws its answered checks above the
   * one asked). Gives the notice shown at the head once written; null when nothing was written.
   */
  report(
    what: "notTaught" | "error",
    on: "question" | "card" | "lesson",
    note?: string,
    about?: { readonly question: QuestionId; readonly attempt?: EventId },
  ): Promise<Notice | null>;
  /**
   * "Too big" or "Too small": shows the split or the join that says so, for the learner to accept, or says in the page
   * why there is none. Writes nothing itself.
   */
  size(size: "tooBig" | "tooSmall"): Promise<void>;
}

export function createReporting(
  screen: Screen,
  asks: Pick<Asking, "askOf" | "screenAsks">,
  head: Pick<HeadOf, "toHeadNow">,
  deps: Pick<StudyDeps, "lessons" | "splits"> & { settle(): void },
): StudyObjections {
  const { intent, read, publish, requireSpace, fail } = screen;
  const { askOf, screenAsks } = asks;
  const { toHeadNow } = head;
  /** The sessions writing a report now. */
  const reporting = new WeakSet<Work>();
  return {
    report: (what, on, note, about) =>
      intent(async (c) => {
        if (reporting.has(c.w)) return null;
        // A second press (or Enter) while the first is being written would be a second report.
        reporting.add(c.w);
        try {
          // Taken now: another idea may be open by the time the bank is read.
          const handle = requireSpace();
          const step = c.s.step;
          const look = c.s.look;
          const idea = c.s.idea;
          // The question named on screen or in the bank, else the one on screen.
          const named = about ? screenAsks().find((a) => a.question.id === about.question) : askOf();
          const bank = about && !named ? await read() : null;
          const question =
            named?.question ?? (about && bank ? bankOf(bank.view).find((q) => q.id === about.question) : undefined);
          const attempt = about ? (about.attempt ?? named?.attempt ?? null) : (named?.attempt ?? null);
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
          // until a new lesson is written.
          const q = objection.on === "question" ? (question ?? null) : null;
          const answered = deps.lessons.answerReport(c.s.space, idea, {
            what,
            on: objection.on,
            ...(q
              ? {
                  question: {
                    keyPoints: q.keyPoints,
                    asks: q.asks,
                    ...(q.target ? { target: q.target } : {}),
                    prompt: q.prompt,
                  },
                }
              : {}),
            retired,
            note: cleanNote(note),
          });
          const notice: Notice =
            answered === "capped"
              ? CAPPED
              : { kind: "reported", text: REPORTED[what][objection.on === "question" ? "question" : "lesson"] };
          // A head that cannot be read again is the page's error, not a report lost.
          await toHeadNow(c.g, { notice }).catch((e: unknown) => fail(c.g, e));
          deps.settle();
          return notice;
        } finally {
          reporting.delete(c.w);
        }
      }, null),

    size: (size) =>
      intent(async (c) => {
        // Nothing is written: the learner says yes to the proposal there.
        const state = await requireSpace().state();
        const idea = ideaIn(state, c.s.idea);
        if (!idea) return;
        const answer = asked(state, idea, size);
        if ("cannot" in answer) publish(c.g, { notice: { kind: "size", text: answer.cannot } });
        else if (deps.lessons.lessonState(idea.id)?.phase === "writing")
          publish(c.g, {
            notice: {
              kind: "size",
              text:
                `The lesson for “${idea.title}” is being written, and dividing or joining the idea now would lose ` +
                `it. Try again when it is ready.`,
            },
          });
        else if (deps.splits.busy())
          publish(c.g, {
            notice: {
              kind: "size",
              text: "Another split or join is open or being worked out. Finish or cancel it first, then try again.",
            },
          });
        else {
          publish(c.g, { notice: null });
          void deps.splits.propose(c.s.space, answer.offer);
        }
      }),
  };
}
