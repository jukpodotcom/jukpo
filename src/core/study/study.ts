/**
 * Free study of one idea: where it stands, the lesson, practice and "I already know this", as one session the idea page
 * draws (`state()`) and drives with intents. The page decides nothing: which step is next, which question, and what an
 * answer counts for are all here, though what counts as learning is asked of learning/.
 *
 * This module is the public face and the orchestration: `Study` and the intents that move the session between its
 * walks. The decisions each part hides live in its own module (session, screen, head, asking, answering, round, walk,
 * reporting, highlighting), which this one wires together.
 *
 * The unsent draft and the learner's first guess are kept in the device folder, never in the record. A typed answer is
 * the model's to grade: it is answered at once and the grade is drawn in as it lands, and the learner marks it only
 * when no model can. A grader failure is never the learner's wait.
 *
 * `state()` is null when no idea is open, else a new `IdeaSession` after every change. No intent throws: a failure is
 * `session.error`, and the record is as it was. An intent for an idea no longer open does nothing, and of several
 * ideas opened in a row the last wins. `leave` ends what was on screen at once and asks for grading without waiting,
 * so opening the next idea never waits on a model. A sitting drives the session through `sitting.question` and
 * `sitting.lesson`: its answers carry the sitting's id, and its close, not moving between ideas, asks for grading.
 */
import { newId, type IdeaId, type QuestionId, type SittingId, type SpaceId } from "../ids";
import { createReading } from "./reading";
import { writeGuess } from "../grading";
import { ask as askOn, knowNext, knowRun, runResult, type PracticeAt } from "./practice";
import { bankShort, isAnswerTo, pointsShort } from "../learning/bank";
import type { Offer } from "../learning/size";
import type { Rules } from "../learning/rules";
import type { Lessons, LessonState } from "./lessons";
import type { Recent } from "../notes/reads";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { LessonRead } from "../types";
import type { Grader } from "./grader";
import { learnerMessage } from "../learner-message";
import { along, type LessonShape } from "./plan";
import type { IdeaSession, Notice, Sit, Step } from "./session";
import { createScreen, type Current, type Read, type Work } from "./screen";
import { createHead } from "./head";
import { createAsking, bankOf } from "./asking";
import { createAnswering, type StudyAnswer } from "./answering";
import { createHighlighting, type StudyHighlights } from "./highlighting";
import { createReporting, type StudyObjections } from "./reporting";
import { createWalk } from "./walk";
// ---- what the page draws ------------------------------------------------------------------

/**
 * What "I already know this" says when the idea has no unseen case to ask yet, once it is written, and when there is
 * nothing new.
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
 * The lesson being written waits for the learner's Start: prepared ahead and not begun while Prepare ahead is off, so
 * no wait is promised.
 */
export const lessonParked = (lesson: LessonState | null, prepareAhead: boolean | null): boolean =>
  lesson?.phase === "writing" && prepareAhead === false && !lesson.preview && !lesson.status;

/** What came of opening a sitting's question (`StudySitting.question`). */
export type Sat =
  { readonly to: "ready" } | { readonly to: "unavailable" } | { readonly to: "failed"; readonly error: string };

/** The idea session: opening and leaving it, and the presses that move it whatever the step. */
export interface Study {
  state(): IdeaSession | null;
  subscribe(listener: () => void): () => void;
  /** An idea's page was opened. */
  open(space: SpaceId, idea: IdeaId): Promise<void>;
  /** The page was left (or the window is going): the session ends at once, and grading is asked for, not waited on. */
  leave(): Promise<void>;
  /** After an error: begins the page again. */
  retry(): Promise<void>;
  /** On to the next card, the next question, or the end of the lesson. */
  next(): Promise<void>;
  /** Back to the idea's head. */
  toHead(): Promise<void>;
  readonly sitting: StudySitting;
  readonly lesson: StudyLesson;
  readonly practice: StudyPractice;
  readonly answer: StudyAnswer;
  readonly look: StudyLook;
  readonly objections: StudyObjections;
  readonly highlights: StudyHighlights;
  readonly outside: StudyOutside;
}

/** A sitting drives the session through these: its answers carry the sitting's id. */
export interface StudySitting {
  /** A sitting's question: opens the idea at one question on `ask.points`. Only "ready" puts a question on screen. */
  question(space: SpaceId, idea: IdeaId, ask: Sit): Promise<Sat>;
  /** A sitting's lesson: opens the idea for the sitting and starts or goes on from its card. */
  lesson(space: SpaceId, idea: IdeaId, sitting: SittingId): Promise<void>;
}

/** The lesson walk: its opening problem, its cards, and reading it again. */
export interface StudyLesson {
  /** Starts the lesson, or goes on from the card it was left at. */
  continue(): Promise<void>;
  /** The lesson once more, in full, with no questions. */
  read(): Promise<void>;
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
   * After a run that was not passed, or the offer after misses: the lesson, opened at the card that teaches the key
   * point missed.
   */
  atMissed(): Promise<void>;
}

/** The walks of questions: free practice, and a run of "I already know this". */
export interface StudyPractice {
  start(): Promise<void>;
  /**
   * Coming back to the idea: shows the question the learner was left at, the same one, with its unsent draft. Nothing
   * is written. True if it is shown; a question that is gone or was answered leaves the idea at its head.
   */
  resume(question: QuestionId): Promise<boolean>;
  knowIt(): Promise<void>;
}

/** A step of the plan looked at again, over the step the learner is at, which is kept as it was. */
export interface StudyLook {
  /**
   * A step of the plan is shown again, read only, over the step the learner is at, which is kept as it was. Nothing is
   * written. A step that cannot be shown does nothing.
   */
  at(key: string): void;
  /** Back to the step the learner is at, as it was left. */
  back(): void;
  /** Alt+↑ (-1) or Alt+↓ (1): the step before or after the one on screen that can be shown. */
  move(dir: -1 | 1): void;
  /**
   * "Try again" on a question looked at again: asked once more as practice, never moving a level, the round's tally or
   * the first answer.
   */
  again(): Promise<void>;
}

/** What the session is told of changes outside it, so what is on screen is worked out again. */
export interface StudyOutside {
  /**
   * A minute has passed: material on screen is still on screen, and the tag of the question being asked is worked out
   * again.
   */
  minute(): void;
  /** What is read changed (a note opened or closed): the tag of the question being asked is worked out again. */
  readsChanged(): Promise<void>;
  /**
   * The record changed (the bank may have grown): the notice that "I already know this" is waiting says so once it is
   * written.
   */
  recordChanged(): Promise<void>;
}

/** What study asks of reads.ts, through the workspace that owns the device's file. */
export interface StudyReads {
  /** The idea's lesson cards are on screen (again: the heartbeat). Says how the opening line is shown, if at all. */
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
   * The model's reading of typed answers: an answer is sent as it is marked, and what waits is flushed on leaving
   * outside a sitting.
   */
  grading: Pick<Grader, "answered" | "flush" | "subscribe">;
  /**
   * The 30-minute rule's one record (reads.ts): the lesson cards on screen are a source beside the note and the
   * notebook.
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
  /** The lesson as far as it can be read now, for the plan: the kept one, or what is written of the one being read. */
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
  /** Tells the page's readers the record changed. A courtesy: one missed read costs nothing. */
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
    // The bank short of what would be asked, or the round going round it again with the bank short: the rest of it is
    // asked for now, once a round. At the cap nothing can be written, so no line promises more.
    const short =
      next.to === "write" || (next.to === "question" && next.again && bankShort(r.view, deps.now(), deps.rules()));
    const over = short ? w.round.topUp() : null;
    if (over) {
      // The line "more are being written" holds until that upkeep is over.
      publish(g, { moreComing: true });
      void Promise.resolve()
        .then(() => deps.lessons.maintain(space, idea, "asked"))
        // More questions are a courtesy: the round goes on with the bank it has.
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
    // Last in the round's order.
    w.round.put(q.id);
    deps.reads.hide(idea);
    const ask = await asking(r.state, idea, q, false);
    if (!live(g)) return "unavailable";
    setStep(g, { kind: "practice", ask });
    return "ready";
  };

  const study: Study = {
    state: () => screen.session,
    subscribe: screen.subscribe,

    async open(space, idea) {
      await enter(space, idea, null);
    },

    async leave() {
      close();
    },

    retry: () =>
      intent(async ({ s: { space, idea } }) => {
        screen.end();
        await study.open(space, idea);
      }),

    async next() {
      // A settling under way has let go of the reading as written but not yet put the kept lesson on screen: a press on
      // the lesson as written waits for it, so it is not lost between the two.
      const on = screen.session?.step;
      if ((on?.kind === "opener" || on?.kind === "card") && on.draft) await walk.settled();
      await once(async (c) => {
        const step = c.s.step;
        if (step.kind === "card") {
          // A check on screen is answered before Next; the card's next check comes before the next card.
          if (step.ask && step.ask.stage !== "answered") return;
          if (step.ask && step.more > 0) return nextCheck(c.g, step);
        }
        if (step.kind === "opener" || step.kind === "card")
          return go(c.g, lessonReading.next(c.s.idea, atOf(c.s, c.w)));
        if (step.kind === "explain") return walk.explained(c, step);
        if (step.kind === "recall") return recallNext(c.g);
        if (step.kind === "end") return toHeadNow(c.g);
        if (step.kind === "practice") {
          // Misses in a row: the lesson is offered, not forced (a sitting has its own re-teach).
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
        if (step.kind === "offer") {
          c.w.round.keepOn();
          await askNext(c);
          return;
        }
      });
    },

    toHead: () =>
      intent(async (c) => {
        deps.reads.hide(c.s.idea);
        await toHeadNow(c.g);
      }),

    sitting: {
      async question(space, idea, ask) {
        const g = await enter(space, idea, ask.sitting);
        return intent<Sat>(
          async (c) => {
            if (c.g !== g) return { to: "unavailable" };
            // Each of the sitting's questions is a walk of its own.
            screen.sitQuestion(c.g, ask);
            try {
              await ensureKept(c);
              return { to: await askNext(c) };
            } catch (e) {
              // The sitting shows the failure, with its Try again.
              return { to: "failed", error: learnerMessage(e) };
            }
          },
          { to: "unavailable" },
        );
      },

      async lesson(space, idea, sitting) {
        const g = await enter(space, idea, sitting);
        const c = current();
        if (g === null || !c || c.g !== g) return;
        screen.sitLesson(c.g);
        await study.lesson.continue();
      },
    },

    lesson: {
      continue: () => starting((c, release) => beginLesson(c.g, release)),

      read: () =>
        once(async (c) => {
          const lesson = await lessonOf();
          if (!live(c.g) || !lesson) return;
          screen.keepLesson(c.g, lesson);
          const r = await read();
          if (!live(c.g)) return;
          if (r) shownCards(c.g, r);
          // With the head as the record has it now, so the reading offers Practice as the head does.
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

      async startCards() {
        // A settling under way has not yet put the kept lesson on screen: the press waits for it.
        await walk.settled();
        await intent((c) => go(c.g, lessonReading.start(c.s.idea, atOf(c.s, c.w))));
      },

      submitGuess: () =>
        intent(async (c) => {
          if (c.s.step.kind !== "opener" || !c.s.step.whole || c.s.guess.trim() === "") return;
          // Kept as typed: sending it goes on to the first card, where it stays pinned.
          await study.lesson.startCards();
        }),

      saveTake: (text) =>
        intent(async (c) => {
          if (c.s.step.kind === "opener" && !c.s.step.whole) return;
          if (text.trim() !== "") await requireSpace().outline.set(c.s.idea, { take: text.trim() });
          // Another idea opened meanwhile: the take is kept, and that page is not moved on.
          if (!live(c.g)) return;
          publish(c.g, { take: text.trim() || c.s.take });
          await study.lesson.startCards();
          settle();
        }),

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
          study.lesson.guess("");
          await study.lesson.startCards();
        }),

      atMissed: () =>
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
    },

    practice: {
      start: () =>
        once(async (c) => {
          c.w.round.begin();
          publish(c.g, { moreComing: false });
          await ensureKept(c);
          // An answer left unmarked (no model could read it) is marked first.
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
          // A run with a key point whose every question was answered, or no unused transfer case, could never be
          // passed: ask for the rest of the bank if it can still be written.
          if (run.to === "wait") {
            if (!pointsShort(r.view, deps.now(), deps.rules())) {
              publish(c.g, { notice: KNOW_IT.answered });
              return;
            }
            publish(c.g, { notice: KNOW_IT.waits });
            // Asked for, not waited on: if it cannot be asked, the learner asks again later.
            void Promise.resolve()
              .then(() => deps.lessons.maintain(c.s.space, c.s.idea, "asked"))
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
    },

    answer: answering,

    look: {
      at(key) {
        const c = current();
        const dot = c?.s.plan?.groups.flatMap((g) => g.dots).find((d) => d.key === key);
        if (!c || !dot?.visitable) return;
        if (dot.state === "here") return study.look.back();
        const look = screen.lookAt(key);
        if (!look) return;
        screen.lookTurns.moved();
        emit({ look });
        // The model's grade may have come since it was on screen.
        const attempt = look.kind === "question" ? look.answered.attempt : null;
        // A look that cannot be refreshed shows the answer as it was.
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
        if (key) study.look.at(key);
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
    },

    objections: createReporting(screen, asks, head, { ...deps, settle }),
    highlights: createHighlighting(screen, deps),

    outside: {
      minute() {
        const k = screen.session?.step.kind;
        // A wait that keeps what was read on screen is the idea's material too.
        const reading = screen.session?.step.kind === "writing" && screen.session.step.read.length > 0;
        if (screen.session && (k === "opener" || k === "card" || k === "reading" || k === "explain" || reading))
          deps.reads.show(screen.session.idea, screen.session.hint !== null);
        void study.outside.readsChanged();
      },

      readsChanged: asks.retag,

      recordChanged: () =>
        intent(async (c) => {
          // "I already know this" waited for its unseen case: once written, the notice says so.
          if (c.s.notice?.kind !== "knowItWaits") return;
          const r = await read().catch(() => null);
          if (
            live(c.g) &&
            r &&
            screen.session?.notice?.kind === "knowItWaits" &&
            knowRun(r.view, deps.rules(), deps.now()).to === "run"
          )
            publish(c.g, { notice: KNOW_IT.ready });
        }),
    },
  };

  /** Ends the session on screen, at once: navigation never waits on a model. */
  function close(): void {
    const c = current();
    if (!c) return;
    const { s } = c;
    screen.end();
    screen.notify();
    deps.lessons.focus(null);
    deps.reads.hide(s.idea);
    // A sitting's answers are read when it closes, in batches. What the model could not read waits for the next flush.
    if (s.sitting === null) void deps.grading.flush(s.space).catch(() => undefined);
  }

  /** Opens the idea's session (for a sitting, if given), unless already open that way. The last open wins. */
  async function enter(space: SpaceId, idea: IdeaId, sitting: SittingId | null): Promise<number | null> {
    const open = current();
    if (open && open.s.space === space && open.s.idea === idea && open.s.sitting === sitting) return open.g;
    close();
    const g = screen.start(space, idea, sitting);
    // The idea on screen goes first in the waiting line; the ideas after it are prepared ahead.
    deps.lessons.focus(idea);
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
    // The run's answers count as any others do, and the lesson opens at the first point missed.
    const end = runResult(r.view, r.learning, screen.work.run.attempts);
    setStep(
      g,
      end.result === "missed" ? { ...step, result: "missed", missed: end.missed } : { ...step, result: end.result },
    );
    settle();
  }

  // The model's grade arrives later and finds an answer on screen: it is drawn again. A run in "reading" is judged
  // again.
  deps.grading.subscribe(() => {
    const c = current();
    if (!c) return;
    void (async () => {
      if (c.s.step.kind === "know" && c.s.step.result === "reading") return finishRun(c.g);
      for (const ask of [stepAsk(), lookAsk()])
        if (ask?.attempt && ask.stage === "answered" && ask.typed) await answering.redraw(ask.attempt, null);
    })().catch(() => undefined);
  });

  return study;
}
