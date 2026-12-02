/**
 * The study/ folder owns the learner's work on ideas as sessions the pages draw: free study of one idea (this module
 * and the modules it is made of), where the learner is in a lesson and where each press takes them (reading, over
 * draft: the lesson read while it is written), what to ask next and when the lesson is offered again (practice), one
 * answer's claim (answers), the question on screen as one turn (turns), the lesson cache and when owed lesson work is
 * asked for (lessons, lesson-work), the model's grading of typed answers (grader) and sittings (sittings). What counts
 * as learning is asked of learning/; what a model is asked, of teaching/ and grading/.
 *
 * Free study of one idea: where it stands, the lesson, practice, and "I already know this", as one session the idea
 * page draws (`state()`) and drives with intents. The page decides nothing: which step is next, which question, what an
 * answer counts for and what to say about it are all here.
 *
 * This module is the public face and the orchestration: `Study`, and the intents that move the session between its
 * walks (open, leave, sit, practice, "I already know this", Next, the offer, the plan's looks). The decisions each
 * hides live in its own module, which this one wires together:
 * - session.ts: the types the page draws (`IdeaSession`, `Step`, `Ask`, `Head`, the plan's), declared once for all of
 *   them;
 * - screen.ts: the session on screen, whose it is (the generation) and who may change it;
 * - head.ts: what the idea's head offers;
 * - asking.ts: the question on screen, its tag and its unsent draft;
 * - answering.ts: an answer from the press to its grade, and the practice round's tally of it;
 * - round.ts: the practice round: what the session asked and in what order, its tally, and its one top-up;
 * - walk.ts: the lesson walk drawn from what reading.ts says, and what it writes of where the learner is;
 * - reporting.ts: a report on a question, a card or the lesson, and what the learner is told after;
 * - highlighting.ts: highlights and margin notes on the card on screen, and a note box's words until they are written.
 *
 * Hides: the walk (the lesson as reading.ts moves through it, each card drawn with its checks, none to two, asked in
 * order under it, Explain it, one quick question on each key point the explanation missed (wrap-up.ts), and the
 * lesson's end; or the question practice.ts says is next, and, after misses in a row, the lesson offered again; or a
 * run of questions that could make the idea Holding, drawn as practice.ts says; with no unseen case yet it asks nothing
 * and says so, while the rest of the bank is written); the tag before an answer (`claim`) and the claim in it
 * (`answer`); that the lesson remembers its card (`progress`, written as each card is shown; a write that fails is the
 * page's error, never silent) and the unsent draft is kept in the device folder, and so is the learner's first guess at
 * the opening problem (never in the record; sending it goes straight to the first card, it is pinned above the cards
 * and Explain it, and the grader reads it as data beside the explanation); that the lesson's cards on screen are told
 * to reads.ts (the 30-minute rule's one module); the misses in a row of a practice round that offer the lesson again
 * and never end it (kept in round.ts, counted and judged by practice.ts); that an Explain it's words start the idea's
 * note when it has none; that a typed answer is the model's to grade: sent, it is answered at once (the learner's words
 * beside a good answer, Next live) and the grade is drawn in as it lands; the learner marks it themselves only when no
 * model can grade it now (none, or the call failed), and an answer left unmarked is offered for marking again at the
 * next Practice; and how the model's late grade reaches an answer already on screen, and counts toward the round's
 * misses in a row from the record, wherever the learner is by then. Nothing is computed here that a learning/ module
 * decides: levels, readiness, cold, marks and grading are asked of them, and a grader failure is never the learner's
 * wait.
 *
 * The walk's plan (plan.ts: its steps, done, here or ahead, for the rail) is worked out with every change; a step of it
 * can be looked at again (`look`) over the step the learner is at, which stays as it was, and a question looked at can
 * be tried again, as practice with a turn of its own, so the step's question and its answer underneath are never
 * touched.
 *
 * What a caller may rely on:
 * - `state()` is null when no idea is open; otherwise one `IdeaSession`, a new
 *   object after every change, and `subscribe` is told;
 * - no intent throws: a failure is `session.error`, and the record is as it
 *   was (an answer is written once, when it is given);
 * - an intent made for an idea that is no longer open does nothing;
 * - of several ideas opened one after another, the last one opened is open,
 *   whatever order their reads finish in;
 * - leaving an idea (`leave`) ends what was on screen at once, keeps the card
 *   and the draft, and asks for the grading of what waits without waiting for
 *   it (so opening the next idea never waits on a model);
 * - a sitting drives the session through `sit` (one question on chosen points)
 *   and `sitLesson` (an idea's lesson): the answers carry the sitting's id, no
 *   page-level stop or "that's what counts" speaks, and moving between ideas
 *   does not ask for grading (the sitting's close does).
 */
import {
  newId,
  type CardId,
  type EventId,
  type IdeaId,
  type KeyPointId,
  type OptionId,
  type QuestionId,
  type SittingId,
  type SpaceId,
} from "../ids";
import { createReading } from "./reading";
import { writeGuess } from "../grading";
import { ask as askOn, knowNext, knowRun, runResult, type PracticeAt } from "./practice";
import { bankShort, isAnswerTo, pointsShort } from "../learning/bank";
import { asked, type Offer } from "../learning/size";
import type { Rules } from "../learning/rules";
import type { Lessons, LessonState } from "./lessons";
import type { Recent } from "../notes/reads";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import { ideaIn } from "../record/replay";
import type { Grade, HighlightPlace, LessonRead } from "../types";
import type { Grader } from "./grader";
import { learnerMessage } from "../learner-message";
import { along, type LessonShape } from "./plan";
import type { IdeaSession, Notice, Sit, Step } from "./session";
import { createScreen, type Current, type Read, type Work } from "./screen";
import { createHead } from "./head";
import { createAsking, bankOf } from "./asking";
import { createAnswering } from "./answering";
import { createHighlighting, type MarginNote } from "./highlighting";
import { createReporting } from "./reporting";
import { createWalk } from "./walk";
// ---- what the page draws ------------------------------------------------------------------

/**
 * What "I already know this" says when the idea has no unseen case to ask yet, once it is written, and when there is
 * nothing new to ask.
 */
const KNOW_IT = {
  waits: {
    kind: "knowItWaits",
    text:
      "The new situation this asks about has not been written yet. " +
      "It is asked for now; try again in a little while.",
  },
  ready: { kind: "knowItReady", text: "The new situation is written: I already know this can be taken now." },
  answered: {
    kind: "knowItAnswered",
    text: "Every question here has been answered already, so there is nothing new to ask. Practice is the way on.",
  },
} as const satisfies Record<string, Notice>;

/**
 * The lesson being written waits for the learner's Start: prepared ahead and not begun (nothing of it said yet, the
 * model not at work on it) while Prepare ahead is off (`prepareAhead`, the device's setting; null until it is read), so
 * no wait is promised.
 */
export const lessonParked = (lesson: LessonState | null, prepareAhead: boolean | null): boolean =>
  lesson?.phase === "writing" && prepareAhead === false && !lesson.preview && !lesson.status;

/** What came of opening a sitting's question (`Study.sit`). */
export type Sat =
  { readonly to: "ready" } | { readonly to: "unavailable" } | { readonly to: "failed"; readonly error: string };

export interface Study {
  state(): IdeaSession | null;
  subscribe(listener: () => void): () => void;
  /** An idea's page was opened. */
  open(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * The page was left (or the window is going): the session ends at once, and the grading of what waits is asked for,
   * not waited on.
   */
  leave(): Promise<void>;
  /**
   * A sitting's question: opens the idea (if it is not open for this sitting) at one question on `ask.points`. Only
   * "ready" puts a question on screen; "unavailable" has none to give, and "failed" could not load one (`error` says
   * why, for the sitting to show).
   */
  sit(space: SpaceId, idea: IdeaId, ask: Sit): Promise<Sat>;
  /** A sitting's lesson: opens the idea for the sitting and starts or goes on from its card. */
  sitLesson(space: SpaceId, idea: IdeaId, sitting: SittingId): Promise<void>;
  /** Starts the lesson, or goes on from the card it was left at. */
  continueLesson(): Promise<void>;
  /** The lesson once more, in full, with no questions. */
  readLesson(): Promise<void>;
  practice(): Promise<void>;
  /**
   * Coming back to the idea: shows the question the learner was left at, the same one and not a new one, with its
   * unsent draft. Nothing is asked, answered or written. True if it is shown; a question that is gone or was answered
   * leaves the idea at its head.
   */
  resume(question: QuestionId): Promise<boolean>;
  knowIt(): Promise<void>;
  /** From the opener on to the first card. */
  startCards(): Promise<void>;
  /** The guess is given: the first card is shown, the guess pinned above it. Nothing if there is no guess. */
  submitGuess(): Promise<void>;
  saveTake(text: string): Promise<void>;
  /** The guess at the opening problem changed (kept on this device, not in the record). */
  guess(text: string): void;
  /** Skips the problem: the guess is dropped and the first card shown. */
  skipProblem(): Promise<void>;
  /**
   * The step's current question is answered with a tap; `reason` is the learner's line of why, for a choice that asks
   * for one (without it, such a choice is not answered).
   */
  answerTap(options: readonly OptionId[], guessing: boolean, reason?: string): Promise<void>;
  /** The step's current fill question is answered: the entries, one per gap. */
  answerFill(entries: readonly string[], guessing: boolean): Promise<void>;
  /**
   * A typed answer is sent: it is answered at once and the model grades it (the learner marks it only if no model can
   * now).
   */
  sendTyped(text: string, guessing: boolean): Promise<void>;
  /** The typed draft changed. */
  draft(text: string): void;
  /** The learner's marks are in (only where no model could grade the answer). */
  marked(grade: Grade): Promise<void>;
  /** On to the next card, the next question, or the end of the lesson. */
  next(): Promise<void>;
  /** Back to the idea's head. */
  toHead(): Promise<void>;
  /**
   * After a run that was not passed, or at the offer after misses in a row: the lesson, opened at the card that teaches
   * the key point missed.
   */
  lessonAtMissed(): Promise<void>;
  /** "I did say that" on one key point of an answer: `attempt`, or, without it, the answer on screen. */
  dispute(point: KeyPointId, attempt?: EventId): Promise<void>;
  /**
   * "This wasn't taught" or "Report an error": on the question on screen, the card, or the lesson as a whole, with what
   * the learner said (optional; one line of plain text, kept as data). A question reported as wrong is withdrawn and
   * replaced; one that was not taught stays and the lesson is written again to teach it; a card or the lesson is
   * written again. `about` names the question (and the answer to it, if it was answered) a report on a question is
   * about, which is not always the one on screen (a card draws its answered checks above the one asked); without it, it
   * is the question on screen. Once the report is written the page is at the head, with the notice it gives back (what
   * the learner is told); null when nothing was written.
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
  /**
   * Highlights a passage of the card on screen, with a margin note if the learner wrote one, at `place` (which
   * appearance of the words; none: the first). Kept with the idea and the lesson it was made on. Says which highlight
   * holds the words (the one already there, if the same words at the same place are highlighted with nothing beside
   * them), or null if nothing was kept (no card on screen, no words, or the write failed: the page's error says so).
   */
  highlight(card: CardId, quote: string, note?: string, place?: HighlightPlace): Promise<EventId | null>;
  /** Takes a highlight (or margin note) off. */
  unhighlight(highlight: EventId): Promise<void>;
  /**
   * The note box of a highlight of `space`, whose words the record holds as `saved`: it holds the words a box put away
   * before could not write, if there are any (they stay the session's, kept by Space and highlight), else `saved`. Its
   * saves go to `space` whichever idea is on screen by then (a box closing as the learner leaves saves too); longer is
   * cut, like a margin note made with the highlight.
   */
  marginNote(space: SpaceId, highlight: EventId, saved: string): MarginNote;
  /**
   * Tries again to write every margin note's words not saved yet (the window is going); resolves when every try is
   * done.
   */
  saveMargins(): Promise<void>;
  /**
   * A step of the plan is shown again: a card (its words, without its check; how far the lesson was read is not
   * changed) or a question answered (the answer and its feedback, read only), over the step the learner is at, which
   * is kept as it was. Nothing is written. The dot here is `back`; a step that cannot be shown does nothing.
   */
  visit(key: string): void;
  /** Back to the step the learner is at, as it was left. */
  back(): void;
  /** Alt+↑ (-1) or Alt+↓ (1): the step before or after the one on screen that can be shown. */
  move(dir: -1 | 1): void;
  /**
   * "Try again" on a question looked at again: it is asked once more, as practice (a re-ask), whatever it would count
   * for: the answer is written as any other, and never moves a level, the round's tally or the answer given before.
   */
  again(): Promise<void>;
  /** After an error: begins the page again. */
  retry(): Promise<void>;
  /**
   * A minute has passed: material on screen is still on screen (the rule's heartbeat), and the tag of the question
   * being asked is worked out again.
   */
  beat(): void;
  /** What is read changed (a note opened or closed): the tag of the question being asked is worked out again. */
  retag(): Promise<void>;
  /**
   * The record changed (the bank may have grown): the notice that "I already know this" is waiting for its unseen case
   * says so once it is written. The lesson's end is never drawn again: it only exists once the bank holds what Practice
   * asks.
   */
  recordChanged(): Promise<void>;
}

/** What study asks of reads.ts, through the workspace that owns the device's file. */
export interface StudyReads {
  /**
   * The idea's lesson cards are on screen (again: the heartbeat). Says how the opening line is shown: the line, the
   * icon, or nothing (no point is ready).
   */
  show(idea: IdeaId, ready: boolean): "line" | "icon" | null;
  hide(idea: IdeaId): void;
  /** Whether the idea's cards, its note or the Space's notebook were read in the window; null if not. */
  recent(space: SpaceId, idea: IdeaId): Recent | null;
}

export interface StudyDeps {
  record(): LearningRecord | null;
  rules(): Rules;
  now(): number;
  random: RandomPort;
  device: DeviceFiles;
  lessons: Pick<Lessons, "ensure" | "answerReport" | "maintain" | "prepare" | "focus" | "lessonState" | "subscribe">;
  /** The proposal the learner reads before a split or a join is written (splits.ts). */
  splits: {
    propose(space: SpaceId, offer: Offer): Promise<void>;
    /** Whether a proposal is being worked out or written, which a second one must wait for. */ busy(): boolean;
  };
  /**
   * The model's reading of typed answers: an answer is sent as it is marked, and what waits is flushed when the learner
   * leaves the idea outside a sitting.
   */
  grading: Pick<Grader, "answered" | "flush" | "subscribe">;
  /**
   * The 30-minute rule's one record (reads.ts): the idea's lesson cards on screen are a source beside its note and the
   * Space's notebook.
   */
  reads: StudyReads;
  /** An idea's note was started from an Explain it, in this Space: its notes panel reads the notes again. */
  noteStarted(space: SpaceId): void;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
}

export function createStudy(deps: StudyDeps): Study {
  /** Where the learner is in each idea's lesson and where each press takes them (reading.ts). */
  const lessonReading = createReading();
  /**
   * The lesson as far as it can be read now, for the plan: the one kept in the session, or what is written of the one
   * being read as it is written.
   */
  const shapeOf = (s: IdeaSession, kept: LessonRead | null): LessonShape | null => {
    if (kept)
      return {
        opener: kept.opener,
        cards: kept.cards.map((c) => ({ text: c.text, id: c.card, lesson: kept.id })),
        done: true,
      };
    const r = lessonReading.sofar(s.idea, deps.lessons.lessonState(s.idea));
    return r
      ? { opener: r.opener, cards: r.cards.map((text) => ({ text, id: null, lesson: null })), done: r.done }
      : null;
  };
  const screen = createScreen(deps, shapeOf);
  /**
   * Tells the page's readers the record changed. A courtesy: the page reads the record again on its next change, so one
   * missed read costs nothing.
   */
  const settle = (): void => void deps.changed().catch(() => undefined);
  const head = createHead(screen, deps, lessonReading);
  const asks = createAsking(screen, deps);
  const answering = createAnswering(screen, asks, { ...deps, settle });
  const walk = createWalk(screen, asks, head, lessonReading, { ...deps, settle });
  const { live, publish, setStep, emit, current, requireSpace, read, intent, once, starting } = screen;
  const { headOf, toHeadNow, nextTitle } = head;
  const { asking, stepAsk, lookAsk, unmarkedAsk } = asks;
  const { go, lessonOf, ensureKept, atOf, shownCards, beginLesson, nextCheck, recallNext } = walk;

  // ---- the walks: free practice, and a run of "I already know this" ----------------------------

  /** What practice.ts is told: the idea and the Space as they stand, what this session asked, and the sitting's ask. */
  const practiceAt = (r: Read, w: Work): PracticeAt => ({
    view: r.view,
    learning: r.learning,
    rules: deps.rules(),
    now: deps.now(),
    asked: w.round.asked,
    sit: w.sit,
  });

  /** Puts the next question on screen: "unavailable" when there is none to ask (or the idea is no longer open). */
  const askNext = async ({ s: { space, idea }, w, g }: Current): Promise<"ready" | "unavailable"> => {
    const r = await read();
    if (!live(g) || !r) return "unavailable";
    const next = askOn(practiceAt(r, w));
    // The bank short of what would be asked (none to give until more is written), or the round going round it again:
    // the rest of it is asked for now, once a round, and its new questions are taken as they land. Going round again,
    // only when the bank is short (a key point, or the whole-idea question): at the cap nothing can be written, so no
    // line promises more.
    const short =
      next.to === "write" || (next.to === "question" && next.again && bankShort(r.view, deps.now(), deps.rules()));
    const over = short ? w.round.topUp() : null;
    if (over) {
      // The line "more are being written" holds until that upkeep is over, whatever came of it.
      publish(g, { moreComing: true });
      void Promise.resolve()
        .then(() => deps.lessons.maintain(space, idea, true))
        // Asking for more questions is a courtesy of the round: the round goes on with the bank it has.
        .catch(() => undefined)
        .then(() => {
          if (over()) publish(g, { moreComing: false });
        });
    }
    if (next.to !== "question") {
      setStep(g, { kind: "practice", ask: null });
      return "unavailable";
    }
    const q = next.question;
    // Last in the round's order: the next time round, it comes after the others.
    w.round.put(q.id);
    deps.reads.hide(idea);
    const ask = await asking(r.state, idea, q, false);
    if (!live(g)) return "unavailable";
    setStep(g, { kind: "practice", ask });
    return "ready";
  };

  const study: Study = {
    ...answering,
    ...createHighlighting(screen, deps),
    ...createReporting(screen, asks, head, { ...deps, settle }),
    draft: asks.draft,
    retag: asks.retag,
    state: () => screen.session,
    subscribe: screen.subscribe,

    async open(space, idea) {
      await enter(space, idea, null);
    },

    async sit(space, idea, ask) {
      const g = await enter(space, idea, ask.sitting);
      return intent<Sat>(
        async (c) => {
          if (c.g !== g) return { to: "unavailable" };
          // Each of the sitting's questions is a walk of its own, even on the idea the last one asked about.
          screen.sitQuestion(c.g, ask);
          try {
            await ensureKept(c);
            return { to: await askNext(c) };
          } catch (e) {
            // The sitting shows the failure, with its Try again: the idea session's own page is not the sitting's.
            return { to: "failed", error: learnerMessage(e) };
          }
        },
        { to: "unavailable" },
      );
    },

    async sitLesson(space, idea, sitting) {
      const g = await enter(space, idea, sitting);
      const c = current();
      if (g === null || !c || c.g !== g) return;
      screen.sitLesson(c.g);
      await study.continueLesson();
    },

    async leave() {
      close();
    },

    continueLesson: () => starting((c, release) => beginLesson(c.g, release)),

    readLesson: () =>
      once(async (c) => {
        const lesson = await lessonOf();
        if (!live(c.g) || !lesson) return;
        screen.keepLesson(c.g, lesson);
        const r = await read();
        if (!live(c.g)) return;
        if (r) shownCards(c.g, r);
        // With the head as the record has it now: the reading offers Practice as the head does, not as the head stood
        // when the idea opened.
        setStep(
          c.g,
          {
            kind: "reading",
            opener: lesson.opener.text,
            lesson: lesson.id,
            cards: lesson.cards.map((x) => ({ id: x.card, text: x.text })),
          },
          r ? { head: headOf(r) } : {},
        );
      }),

    practice: () =>
      once(async (c) => {
        c.w.round.begin();
        publish(c.g, { moreComing: false });
        await ensureKept(c);
        // An answer sent and left unmarked (no model could read it) is marked first: the learner's marks are its only
        // grade.
        const r = await read();
        const device = deps.record()?.device;
        const left = r && device ? unmarkedAsk(r.view, device) : null;
        if (left && live(c.g)) {
          c.w.round.put(left.question.id);
          setStep(c.g, { kind: "practice", ask: left });
          return;
        }
        await askNext(c);
      }),

    resume: (question) =>
      intent(async (c) => {
        const r = await read();
        if (!live(c.g) || !r) return false;
        const q = bankOf(r.view).find((b) => b.id === question);
        if (!q || r.view.keyPoints.some((k) => k.evidence.some((a) => isAnswerTo(a, q.id)))) return false;
        await ensureKept(c);
        c.w.round.put(q.id);
        const ask = await asking(r.state, c.s.idea, q, false);
        if (!live(c.g)) return false;
        setStep(c.g, { kind: "practice", ask });
        return true;
      }, false),

    knowIt: () =>
      intent(async (c) => {
        const r = await read();
        if (!live(c.g) || !r) return;
        const run = knowRun(r.view, deps.rules(), deps.now());
        // A run with a key point whose every question was answered, or with no unused transfer case, could never be
        // passed: say so, and, if the bank can still be written, ask for the rest of it rather than ask for nothing; at
        // its cap nothing can be.
        if (run.to === "wait") {
          if (!pointsShort(r.view, deps.now(), deps.rules())) {
            publish(c.g, { notice: KNOW_IT.answered });
            return;
          }
          publish(c.g, { notice: KNOW_IT.waits });
          // Asked for, not waited on: if it cannot be asked, the notice stays and the learner asks again later.
          void Promise.resolve()
            .then(() => deps.lessons.maintain(c.s.space, c.s.idea, true))
            .catch(() => undefined);
          return;
        }
        const id = newId("t", deps.random);
        const ask = await asking(r.state, c.s.idea, run.questions[0], false);
        if (!live(c.g)) return;
        screen.startRun(
          c.g,
          { id, questions: run.questions },
          { kind: "know", index: 0, of: run.questions.length, ask, result: null, missed: null },
        );
      }),

    lessonAtMissed: () =>
      starting(async (c, release) => {
        const step = c.s.step;
        const missed = step.kind === "know" || step.kind === "offer" ? step.missed : null;
        if (missed === null) return;
        const lesson = await lessonOf();
        const r = await read();
        if (!live(c.g) || !r) return;
        if (!lesson || lesson.stale) return beginLesson(c.g, release);
        await walk.teach(c, lesson, missed, r);
      }),

    submitGuess: () =>
      intent(async (c) => {
        if (c.s.step.kind !== "opener" || !c.s.step.whole || c.s.guess.trim() === "") return;
        // Kept as it was typed (`guess`): sending it is going on to the first card, where it stays pinned.
        await study.startCards();
      }),

    async startCards() {
      // A settling under way has already let go of the reading as written but not yet put the kept lesson on screen:
      // the press waits for it, so it is not lost between the two.
      await walk.settled();
      await intent((c) => go(c.g, lessonReading.start(c.s.idea, atOf(c.s, c.w))));
    },

    guess(text) {
      const c = current();
      if (!c || c.s.step.kind !== "opener") return;
      const {
        g,
        s: { idea, space },
        w: { lesson },
      } = c;
      // A lesson still being written has no file to keep the guess with: it is held until the lesson is kept.
      if (!lesson && lessonReading.guess(idea, text)) {
        publish(g, { guess: text });
        return;
      }
      if (!lesson) return;
      asks.later(() => writeGuess(deps.device, idea, lesson.id, text, space));
      publish(g, { guess: text });
    },

    skipProblem: () =>
      intent(async () => {
        study.guess("");
        await study.startCards();
      }),

    saveTake: (text) =>
      intent(async (c) => {
        if (c.s.step.kind === "opener" && !c.s.step.whole) return;
        if (text.trim() !== "") await requireSpace().outline.set(c.s.idea, { take: text.trim() });
        // Another idea opened while the take was written: the take is kept, and that idea's page is not moved on.
        if (!live(c.g)) return;
        publish(c.g, { take: text.trim() || c.s.take });
        await study.startCards();
        settle();
      }),

    async next() {
      // As at startCards: a settling under way has let go of the reading as written but not yet put the kept lesson on
      // screen. A press on the lesson as written waits for it and is taken on what it put there, so it is not lost
      // between the two; any other press is taken at once.
      const on = screen.session?.step;
      if ((on?.kind === "opener" || on?.kind === "card") && on.draft) await walk.settled();
      await once(async (c) => {
        const step = c.s.step;
        if (step.kind === "card") {
          // A check on screen is answered before Next (none: at once); the card's next check comes before the next
          // card.
          if (step.ask && step.ask.stage !== "answered") return;
          if (step.ask && step.more > 0) return nextCheck(c.g, step);
        }
        // In the lesson, reading says where Next goes: the next card, an owed check, the end of the cards, or a wait.
        if (step.kind === "opener" || step.kind === "card")
          return go(c.g, lessonReading.next(c.s.idea, atOf(c.s, c.w)));
        if (step.kind === "explain") return walk.explained(c, step);
        if (step.kind === "recall") return recallNext(c.g);
        if (step.kind === "end") return toHeadNow(c.g);
        if (step.kind === "practice") {
          // Misses in a row: the lesson is offered, not forced (a sitting has its own re-teach, and offers nothing
          // here).
          if (c.w.round.offer && !c.s.sitting) {
            const r = await read();
            if (!live(c.g) || !r) return;
            setStep(c.g, {
              kind: "offer",
              missed: c.w.round.lastMissed,
              next: nextTitle(r.state, r.learning, c.s.idea),
            });
            return;
          }
          await askNext(c);
          return;
        }
        if (step.kind === "know") return nextKnow(c, step);
        if (step.kind === "reading") {
          deps.reads.hide(c.s.idea);
          return toHeadNow(c.g);
        }
        // "Keep practising": the round goes on, and the offer comes again only after as many misses again.
        if (step.kind === "offer") {
          c.w.round.keepOn();
          await askNext(c);
          return;
        }
      });
    },

    recordChanged: () =>
      intent(async (c) => {
        // "I already know this" waited for its unseen case: once it is written, the notice says so.
        if (c.s.notice?.kind !== "knowItWaits") return;
        // A read that fails leaves the notice as it is; the next change of the record asks again.
        const r = await read().catch(() => null);
        if (
          live(c.g) &&
          r &&
          screen.session?.notice?.kind === "knowItWaits" &&
          knowRun(r.view, deps.rules(), deps.now()).to === "run"
        )
          publish(c.g, { notice: KNOW_IT.ready });
      }),

    toHead: () =>
      intent(async (c) => {
        deps.reads.hide(c.s.idea);
        await toHeadNow(c.g);
      }),

    size: (size) =>
      intent(async (c) => {
        // Nothing is written: the proposal is shown and the learner says yes there. When there is none, the page says
        // why.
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

    beat() {
      const k = screen.session?.step.kind;
      // A wait that keeps what was read on screen (to look back at) is the idea's material too.
      const reading = screen.session?.step.kind === "writing" && screen.session.step.read.length > 0;
      if (screen.session && (k === "opener" || k === "card" || k === "reading" || k === "explain" || reading))
        deps.reads.show(screen.session.idea, screen.session.hint !== null);
      // The tag of a question on screen counts down, and says so when the window ends.
      void study.retag();
    },

    visit(key) {
      const c = current();
      const dot = c?.s.plan?.groups.flatMap((g) => g.dots).find((d) => d.key === key);
      if (!c || !dot?.visitable) return;
      if (dot.state === "here") return study.back();
      const look = screen.lookAt(key);
      if (!look) return;
      screen.lookTurns.moved();
      emit({ look });
      // The answer as the record has it now: the model's grade may have come since it was on screen.
      const attempt = look.kind === "question" ? look.answered.attempt : null;
      // A look that cannot be refreshed shows the answer as it was kept on screen.
      if (attempt && look.kind === "question" && look.answered.typed)
        void answering.redraw(attempt, null).catch(() => undefined);
    },

    back() {
      if (!screen.session?.look) return;
      emit({ look: null });
    },

    move(dir) {
      const plan = screen.session?.plan;
      const key = plan ? along(plan, dir) : null;
      if (key) study.visit(key);
    },

    again: () =>
      intent(async (c) => {
        const look = c.s.look;
        if (look?.kind !== "question") return;
        const r = await read();
        if (!r || !live(c.g)) return;
        const ask = await asking(r.state, c.s.idea, look.answered.question, false, true);
        const now = screen.session?.look;
        if (!live(c.g) || now?.kind !== "question" || now.key !== look.key) return;
        screen.lookTurns.moved();
        emit({ look: { ...now, again: ask } });
      }),

    retry: () =>
      intent(async ({ s: { space, idea } }) => {
        screen.end();
        await study.open(space, idea);
      }),
  };

  /**
   * Ends the session on screen, at once. Its grading is asked for and not waited on: navigation never waits on a model.
   */
  function close(): void {
    const c = current();
    if (!c) return;
    const { s } = c;
    screen.end();
    screen.notify();
    deps.lessons.focus(null);
    deps.reads.hide(s.idea);
    // A sitting's answers are read when it closes, in batches, not each time it moves to another idea.
    // Grading is the model's and asked for, not waited on: what it could not read waits for the next flush.
    if (s.sitting === null) void deps.grading.flush(s.space).catch(() => undefined);
  }

  /**
   * Opens the idea's session (for a sitting, if one is given), unless it is already open that way; the work's
   * generation, or null if nothing was opened. The old session is closed and the new one's generation taken before the
   * first await, so the last open wins.
   */
  async function enter(space: SpaceId, idea: IdeaId, sitting: SittingId | null): Promise<number | null> {
    const open = current();
    if (open && open.s.space === space && open.s.idea === idea && open.s.sitting === sitting) return open.g;
    close();
    const g = screen.start(space, idea, sitting);
    // The idea on screen goes first in the waiting line; the ideas after it are prepared ahead, quietly, so the next
    // one is ready when the learner gets there.
    deps.lessons.focus(idea);
    // Preparing ahead is a guess at what is wanted next: the lesson is asked for when it is opened if this did not.
    void Promise.resolve()
      .then(() => deps.lessons.prepare(space, { idea }))
      .catch(() => undefined);
    if (sitting !== null) return g;
    await intent((c) => toHeadNow(c.g));
    return g;
  }

  /** A run of "I already know this": the next of its questions, or its end. */
  async function nextKnow(c: Current, step: Extract<Step, { kind: "know" }>): Promise<void> {
    const run = c.w.run;
    if (!run) return;
    if (step.ask?.attempt) run.answered(step.ask.attempt);
    const next = knowNext(run.questions, step.index);
    if (next.to === "question") {
      const r = await read();
      if (!live(c.g) || !r) return;
      const ask = await asking(r.state, c.s.idea, next.question, false);
      if (!live(c.g)) return;
      setStep(c.g, { kind: "know", index: next.index, of: step.of, ask, result: null, missed: null });
      return;
    }
    // The run is over: its typed answers are read, and then it has passed or it has not.
    setStep(c.g, { kind: "know", index: step.index, of: step.of, ask: null, result: "reading", missed: null });
    // The run closes like a sitting: whatever waits is read now.
    await deps.grading.flush(c.s.space);
    await finishRun(c.g);
  }

  async function finishRun(g: number): Promise<void> {
    const r = await read();
    if (!live(g) || !r || !screen.work?.run || !screen.session) return;
    const step = screen.session.step;
    if (step.kind !== "know") return;
    // Passed, still being read, or missed (the run's answers count as any others do, and the lesson opens at the first
    // point missed).
    const end = runResult(r.view, r.learning, screen.work.run.attempts);
    setStep(
      g,
      end.result === "missed" ? { ...step, result: "missed", missed: end.missed } : { ...step, result: end.result },
    );
    settle();
  }

  // The model's grade arrives later and finds an answer on screen: it is drawn again from the record. A run in
  // "reading" is judged again.
  deps.grading.subscribe(() => {
    const c = current();
    if (!c) return;
    void (async () => {
      if (c.s.step.kind === "know" && c.s.step.result === "reading") return finishRun(c.g);
      for (const ask of [stepAsk(), lookAsk()])
        if (ask?.attempt && ask.stage === "answered" && ask.typed) await answering.redraw(ask.attempt, null);
    })().catch(() => undefined); // a grade that cannot be drawn in is drawn at the next one
  });

  return study;
}
