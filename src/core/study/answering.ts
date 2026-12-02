/**
 * An answer's arrival: from the press to the answer written, shown and counted,
 * and the model's later grade reaching it wherever the learner is by then.
 *
 * Hides: that an answer is given on what the press took (`Given`: the Space,
 * the idea, the session's work, how it is written: in a lesson, a sitting, a
 * run of "I already know this" or free study, a past question asked again) and
 * that its later steps write to that idea whatever is on screen by then, so an
 * answer the learner gave is never lost, while what they show goes through the
 * question's turn (turns.ts); that a typed answer is written the moment it is
 * sent and shown answered at once, its grade drawn in as it lands, and marked by
 * the learner only if no model could grade it; that the practice round's misses
 * in a row count an answer when its grade is known (round.ts `sent`), from what the
 * record settled on, and not from what was on screen; that a read failing after
 * an answer or its marks were written still shows it answered, with the error said.
 *
 * What a caller may rely on:
 * - an answer is written once: a second press while one is under way, or after it
 *   was written, does nothing (turns.ts); a failure before the write is the
 *   page's error, said only while that question is on screen, and the record is
 *   as it was;
 * - no intent here throws;
 * - `redraw` draws the answer on screen again from the record (the grade may have
 *   come), changes nothing if it is no longer that answer, and tallies a late
 *   grade for the round whatever is on screen;
 * - an answer to a question asked again (`look`), a lesson's own questions and a
 *   run of "I already know this" never count in the round's tally.
 */
import { answer, feedback, markPointsOf, type AnswerOptions, type Answered } from "./answers";
import type { EventId, IdeaId, KeyPointId, OptionId, SittingId, SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import { checkFill, fillAnswer } from "../learning/fill";
import { checkTap, tapAnswer, tapGrade } from "../learning/taps";
import { startNoteFrom } from "../notes/idea-note";
import type { Rules } from "../learning/rules";
import type { DeviceFiles } from "../port";
import type { IdeaView } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { AttemptAnswer, Grade, Question } from "../types";
import type { Grader } from "./grader";
import { isFill, isTap, isTyped, type Asking, type Where } from "./asking";
import type { Read, Screen, Work } from "./screen";
import type { Ticket } from "./turns";
import type { Ask } from "./session";

/**
 * What an answer is given on, taken at the press: its later steps write to this idea and read it again, whatever is on
 * screen by then, so an answer the learner gave is never lost; what they show goes through the turn's ticket.
 */
interface Given {
  readonly space: SpaceId;
  readonly idea: IdeaId;
  readonly handle: SpaceHandle;
  /** The sitting it was given in; null in free study. */
  readonly sitting: SittingId | null;
  /** The session it was given in: its round counts the answer even if the screen has moved on. */
  readonly w: Work;
  readonly inLesson: boolean;
  readonly explain: boolean;
  /**
   * How it is written: where it was given, the run or sitting it belongs to, and the reason for practice only this
   * device knows.
   */
  readonly how: How;
  /**
   * The question on screen it answers: the step's, or a past one asked again (`look`), whose answer is practice and
   * leaves the round alone.
   */
  readonly where: Where;
}
/**
 * `AnswerOptions` but for what each answer adds (its grades, whether it was a guess), kept one kind of `via` at a time.
 */
type How<O = AnswerOptions> = O extends AnswerOptions ? Omit<O, "guessing" | "grades"> : never;

/** What every question takes on once its answer is written: the stage, the attempt, and what it counted for. */
interface Settled {
  readonly stage: "answered";
  readonly attempt: EventId;
  readonly counted: NonNullable<Ask["counted"]>;
  readonly thatsToday: boolean;
}

export interface AnsweringDeps {
  rules(): Rules;
  now(): number;
  device: DeviceFiles;
  /** The model's reading of typed answers: an answer is sent as it is marked. */
  grading: Pick<Grader, "answered">;
  /** An idea's note was started from an Explain it, in this Space: its notes panel reads the notes again. */
  noteStarted(space: SpaceId): void;
  /** The record changed: tell the page's readers (never fails, never waited on). */
  settle(): void;
}

/** The answer to the question on screen, from its unsent draft to "I did say that" (`Study.answer`). */
export interface StudyAnswer {
  /**
   * The step's current question is answered with a tap; `reason` is the learner's line of why, for a choice that asks
   * for one (without it, such a choice is not answered).
   */
  tap(options: readonly OptionId[], guessing: boolean, reason?: string): Promise<void>;
  /** The step's current fill question is answered: the entries, one per gap. */
  fill(entries: readonly string[], guessing: boolean): Promise<void>;
  /**
   * A typed answer is sent: it is answered at once and the model grades it (the learner marks it only if no model can
   * now).
   */
  typed(text: string, guessing: boolean): Promise<void>;
  /** The typed draft changed. */
  draft(text: string): void;
  /** The learner's marks are in (only where no model could grade the answer). */
  marked(grade: Grade): Promise<void>;
  /** "I did say that" on one key point of an answer: `attempt`, or, without it, the answer on screen. */
  dispute(point: KeyPointId, attempt?: EventId): Promise<void>;
}

export function createAnswering(
  screen: Screen,
  asks: Asking,
  deps: AnsweringDeps,
): StudyAnswer & { redraw(attempt: EventId, reading: boolean | null): Promise<void> } {
  const { setAsk, askOf } = asks;

  /** The answer about to be given to the question on screen: what it is given on, taken now (see `Given`). */
  const given = (): Given | null => {
    const handle = screen.spaceOf();
    const { session, work } = screen;
    if (!session || !work || !handle) return null;
    if (session.look) {
      // A past question asked again: practice, outside any run, and of the sitting it is in.
      const how: How = session.sitting
        ? { practice: "reAsk", via: "sitting", sitting: session.sitting }
        : { practice: "reAsk", via: "free" };
      return {
        space: session.space,
        idea: session.idea,
        handle,
        sitting: session.sitting,
        w: work,
        inLesson: false,
        explain: false,
        how,
        where: "look",
      };
    }
    const inLesson = asks.inLessonStep();
    const { practice } = asks.deviceReason(session.space, session.idea, inLesson);
    const reason = practice ? { practice } : {};
    const via = inLesson ? ("lesson" as const) : session.sitting ? ("sitting" as const) : ("free" as const);
    const how = work.run
      ? { ...reason, via: "knowIt" as const, sitting: work.run.id }
      : session.sitting
        ? { ...reason, via, sitting: session.sitting }
        : { ...reason, via };
    return {
      space: session.space,
      idea: session.idea,
      handle,
      sitting: session.sitting,
      w: work,
      inLesson,
      explain: session.step.kind === "explain",
      how,
      where: "step",
    };
  };

  /**
   * Reads the idea an answer is given on and writes the answer, through `answers`, as one landing: null if the idea is
   * gone.
   */
  const give = (
    on: Given,
    question: Question,
    given: AttemptAnswer,
    grades: Grade[],
    guessing: boolean,
  ): Promise<{ r: Read; done: Answered } | null> =>
    screen.land(
      on.idea,
      (async () => {
        const r = await screen.read(on);
        return r
          ? {
              r,
              done: await answer(on.handle, r.state, deps.rules(), deps.now(), on.idea, question, given, {
                ...on.how,
                guessing,
                grades,
              }),
            }
          : null;
      })(),
    );

  const turnsOf = (where: Where) => (where === "look" ? screen.lookTurns : screen.turns);

  /** The answer on screen's feedback, as the record has it now (the model's grade may have come since). */
  const feedbackOf = (view: IdeaView, ask: Ask, attempt: EventId) =>
    feedback(view, ask.question, attempt, screen.work?.lesson?.cards ?? []);

  /**
   * Whether an answer counts in the practice round's tally (round.ts: the misses in a row that offer the lesson again):
   * only an answer to the practice step's question. A question asked again is outside it, and so are a lesson's own
   * questions (a card's checks, Explain it, the recall) and a run of "I already know this".
   */
  const inRound = (on: Given): boolean => on.where === "step" && !on.inLesson && on.how.via !== "knowIt";

  /**
   * After an answer: what it counted for, whether it used up today, and the round's tally (`known`: right or a miss, or
   * the words sent, not known yet until the model has read them); shown only while its question is. `answered` puts
   * what the answer came to on its question, with `settled` (its stage, attempt and count).
   */
  const settleAnswer = async (
    on: Given,
    t: Ticket,
    done: Answered,
    answered: (now: Ask, settled: Settled) => Ask,
    known: boolean | { readonly sent: string },
    question: Question,
  ): Promise<void> => {
    // A read that fails after the answer is written still shows it answered, from what was written: the question is
    // claimed for good by then, and the learner must have a way on (Next). Only "that's everything due today" needs the
    // read.
    const r = await screen.read(on).catch(() => null);
    if (inRound(on)) {
      if (typeof known === "boolean") on.w.round.answered(question, known);
      else on.w.round.sent(question, done.attempt, known.sent);
    }
    const standing = r?.learning.ideas.get(r.view.id);
    const thatsToday = done.counts === "cold" && standing?.countsToday === false && !on.inLesson && !on.sitting;
    setAsk(
      t,
      (now) =>
        answered(now, {
          stage: "answered",
          attempt: done.attempt,
          counted: { counts: done.counts === "cold", why: done.why },
          thatsToday,
        }),
      on.where,
    );
    deps.settle();
  };

  /**
   * The grade of an answer tallied as not known yet has landed (`view` is the record now): once it is read it counts
   * toward the misses in a row, from what the record settled on and not from what is on screen. Nothing while the model
   * has still to read it.
   */
  const tallyLate = (w: Work, view: IdeaView, attempt: EventId): void => {
    const u = w.round.waiting(attempt);
    if (!u) return;
    const fb = feedback(view, u.question, attempt, []);
    if (fb.pending || fb.verdict === null) return;
    w.round.graded(attempt, fb.verdict === "right");
  };

  /** An answer's failure, said only while its question is on screen. */
  const failOn = (t: Ticket, e: unknown): void => {
    if (t.live()) screen.emit({ error: learnerMessage(e) });
  };

  /**
   * The answer on screen drawn again from the record (the model's grade may have come), if it is still `attempt` (a
   * read that fails leaves it as it was: callers catch); `reading` says whether the grader is still on it (`null`: as
   * the screen has it now, which a redraw that raced a later one must not undo).
   */
  const redraw = async (attempt: EventId, reading: boolean | null): Promise<void> => {
    const t = screen.turns.here();
    const lt = screen.lookTurns.here();
    const w = screen.work;
    const r = await screen.read();
    if (!r) return;
    // The grade of a typed answer of the round counts toward the misses in a row, whatever is on screen: the answer is
    // the one the session was given, not the question shown now. Only in the session that is still open (`w`, taken
    // before the read).
    if (w && screen.work === w) tallyLate(w, r.view, attempt);
    const again = (ask: Ask): Ask => {
      if (ask.attempt !== attempt || ask.stage !== "answered" || !ask.typed) return ask;
      const fb = feedbackOf(r.view, ask, attempt);
      return {
        ...ask,
        typed: fb.typed,
        pending: fb.pending,
        reading: (reading ?? ask.reading) && fb.pending,
        summary: fb.summary,
        word: fb.word,
      };
    };
    // The step's question, and a past one on screen over it: either may be the answer the grade is for.
    setAsk(t, again, "step");
    setAsk(lt, again, "look");
  };

  return {
    redraw,
    draft: asks.draft,

    async tap(options: readonly OptionId[], guessing: boolean, reason?: string) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "asking" || !isTap(ask.question)) return;
      const question = ask.question;
      // A choice that asks for a reason is answered with one: the pick is checked now, the reason is read by the
      // grader.
      const said = question.reason !== undefined ? (reason ?? "").trim() : "";
      if (question.reason !== undefined && said === "") return;
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("asking", async (t) => {
        try {
          const result = checkTap(question, options);
          const given = await give(
            on,
            question,
            tapAnswer(options, said === "" ? undefined : said),
            [tapGrade(question, result)],
            guessing,
          );
          if (!given) return;
          const { done } = given;
          t.wrote();
          // A reason is read by the grader, who may lower the pick: the round counts the answer when it is read, from
          // what the record settles on.
          await settleAnswer(
            on,
            t,
            done,
            (now, settled) =>
              now.form !== "tap"
                ? now
                : said === ""
                  ? { ...now, ...settled, tap: result }
                  : { ...now, ...settled, tap: result, sent: said, typed: [], pending: true, reading: true },
            said === "" ? result.right : { sent: said },
            question,
          );
          // Started after the screen shows the result, so a grader that gives up at once cannot be seen before it.
          if (said !== "") {
            void deps.grading
              .answered(on.space, done.attempt)
              .then(async (graded) => {
                await redraw(done.attempt, false);
                // No model could read the reason: the pick stands, as the record has it for timing.
                if (!graded) on.w.round.graded(done.attempt, result.right);
                // The answer is written; a grade that cannot be drawn in leaves the pick as it is (the next read draws
                // it).
              })
              .catch(() => undefined);
          }
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    async fill(entries: readonly string[], guessing: boolean) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "asking" || !isFill(ask.question)) return;
      const question = ask.question;
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("asking", async (t) => {
        try {
          const result = checkFill(question, entries);
          // An entry that is not a number is not an answer: nothing is written, and the screen says what to write.
          if (result.unreadable) return;
          const given = await give(on, question, fillAnswer(entries), [tapGrade(question, result)], guessing);
          if (!given) return;
          const { done } = given;
          t.wrote();
          await settleAnswer(
            on,
            t,
            done,
            (now, settled) => (now.form === "fill" ? { ...now, ...settled, fill: result } : now),
            result.right,
            question,
          );
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    async typed(text: string, guessing: boolean) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "asking" || !isTyped(ask.question)) return;
      const question = ask.question;
      // The first guess goes to the grader beside an Explain it, as data; taken now, before Next forgets it.
      const guess = on.explain ? (screen.session?.guess ?? "") : "";
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("asking", async (t) => {
        try {
          // The answer is written the moment it is sent, before its good answer is shown: leaving keeps it, and the
          // question has been answered (a cold one cannot follow a look at the reference).
          const given = await give(on, question, { text }, [], guessing);
          if (!given) return;
          const { r, done } = given;
          t.wrote();
          if (on.where === "step") await asks.clearDraft(on.idea);
          // The state read before the write stands in if the read after it fails: the answer is written, so it must
          // show.
          const after = (await screen.read(on).catch(() => null)) ?? r;
          // An Explain it's words start the idea's note when it has none.
          if (on.explain && (await startNoteFrom(on.handle, on.idea, after.view.title, text).catch(() => false)))
            deps.noteStarted(on.space);
          const fb = feedback(after.view, question, done.attempt, on.w.lesson?.cards ?? []);
          // Answered at once: the learner's words beside a good answer, Next live, the marks drawn in as the model's
          // grade lands.
          await settleAnswer(
            on,
            t,
            done,
            (now, settled) =>
              now.form === "typed"
                ? {
                    ...now,
                    ...settled,
                    sent: text,
                    markPoints: markPointsOf(after.view, question),
                    typed: fb.typed,
                    pending: true,
                    reading: true,
                    summary: null,
                    word: null,
                  }
                : now,
            { sent: text },
            question,
          );
          void deps.grading
            .answered(on.space, done.attempt, guess.trim() ? { guess } : undefined)
            .then(async (graded) => {
              const now = await screen.read(on).catch(() => null);
              const still = now ? feedback(now.view, question, done.attempt, on.w.lesson?.cards ?? []) : null;
              // No model could grade it now (none, or the call failed): the learner marks it, as long as it is still on
              // screen.
              if (!graded && still?.pending)
                setAsk(
                  t,
                  (a) =>
                    a.form === "typed" && a.attempt === done.attempt && a.stage === "answered"
                      ? { ...a, stage: "marking", sent: text, attempt: done.attempt, reading: false }
                      : a,
                  on.where,
                );
              else await redraw(done.attempt, false);
              // The answer is written; a grade that cannot be drawn in is drawn at the next read, and a grader that
              // failed is the learner's marks.
            })
            .catch(() => undefined);
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    async marked(grade: Grade) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "marking") return;
      const { question, attempt } = ask;
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("marking", async (t) => {
        try {
          await screen.land(on.idea, on.handle.evidence.addGrade(attempt, grade));
          t.wrote();
          // A read that fails after the marks are written still moves on from what was written (as an answer's own read
          // does): the marks are in the record and this stage is claimed for good, so the learner must have a way on
          // (Next), with the error said. The round is not tallied then: it counts the answer when its grade is next
          // read (`tallyLate`).
          let after: Read | null;
          try {
            after = await screen.read(on);
          } catch (e) {
            setAsk(
              t,
              (now) => (now.form === "typed" ? { ...now, stage: "answered", pending: false, reading: false } : now),
              on.where,
            );
            failOn(t, e);
            deps.settle();
            return;
          }
          if (!after) return;
          const fb = feedback(after.view, question, attempt, on.w.lesson?.cards ?? []);
          // The model could not read it just now: the learner's marks stand, and the next flush has it graded. The
          // round counts them now (it took the answer as not known yet when it was sent).
          on.w.round.graded(attempt, fb.verdict === "right");
          setAsk(
            t,
            (now) =>
              now.form === "typed"
                ? {
                    ...now,
                    stage: "answered",
                    typed: fb.typed,
                    pending: fb.pending,
                    reading: false,
                    summary: fb.summary,
                    word: fb.word,
                  }
                : now,
            on.where,
          );
          deps.settle();
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    dispute: (point: KeyPointId, attempt?: EventId) =>
      screen.intent(async (c) => {
        const on = attempt ?? askOf()?.attempt;
        if (!on) return;
        await screen.requireSpace().evidence.dispute(on, point);
        screen.publish(c.g, { notice: { kind: "disputed", text: "Noted. We'll look at this again." } });
        // The notice is already said; a redraw that fails leaves the answer as it was until the next grade.
        void redraw(on, null).catch(() => undefined);
        deps.settle();
      }),
  };
}
