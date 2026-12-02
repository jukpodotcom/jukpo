/**
 * The lesson walk, drawn: each press reading.ts says is taken, put on screen through the lesson kept or the one being
 * written, with what it counts for written to the record.
 *
 * A card shown is a card read. A lesson still being written is drawn as drafts, and once kept is settled against where
 * the learner is, never pulling them back. A write of where the learner is never stops the walk; its failure is the
 * page's error, said once the step is drawn. Nothing here throws to the page, and work for an idea no longer open
 * (`live(g)`) changes nothing. `settled()` resolves once a settling under way has put the kept lesson on screen.
 */
import { readGuess, writeGuess } from "../grading";
import type { CardId, KeyPointId, QuestionId } from "../ids";
import { isAnswerTo } from "../learning/bank";
import type { Rules } from "../learning/rules";
import type { DeviceFiles } from "../port";
import type { IdeaView } from "../record/replay";
import type { LessonRead } from "../types";
import { recallPoints, recallQuestion } from "./wrap-up";
import { openerAsks, type At, type CardMove, type DraftMove, type Reading, type Walk } from "./reading";
import type { Lessons } from "./lessons";
import { bankOf, isTyped, type Asking } from "./asking";
import type { HeadOf } from "./head";
import type { Current, Read, Screen, Work } from "./screen";
import type { IdeaSession, Notice, Step } from "./session";
import type { StudyReads } from "./study";

/** The lesson kept reads differently from what was read as it was written: said once instead of a silent swap. */
const SET_OUT_AGAIN: Notice = {
  kind: "setOutAgain",
  text: "This lesson was set out again since you read it; the cards that changed are shown again.",
};

const cardAt = (lesson: LessonRead, index: number): CardId => {
  const card = lesson.cards[index];
  if (!card) throw new Error("A card the learner read is not in the lesson.");
  return card.card;
};

export interface WalkDeps {
  rules(): Rules;
  now(): number;
  device: DeviceFiles;
  lessons: Pick<Lessons, "ensure" | "lessonState" | "subscribe">;
  reads: Pick<StudyReads, "show" | "hide">;
  /** The record changed: tell the page's readers (never fails, never waited on). */
  settle(): void;
}

/**
 * A write of where the learner is: the failure, or null. The walk goes on either way; the caller says it once its step
 * is drawn.
 */
const keep = (write: Promise<unknown>): Promise<unknown> =>
  write.then(
    () => null,
    (e: unknown) => e ?? new Error("write failed"),
  );

/**
 * After Explain it: the key points still to get their quick question (`at`, the next), and the explanation's question.
 */
interface Recall {
  readonly points: readonly KeyPointId[];
  at: number;
  readonly explained: QuestionId;
}

export function createWalk(screen: Screen, asks: Asking, head: HeadOf, reading: Reading, deps: WalkDeps) {
  const { asking } = asks;
  const { publish, setStep, live } = screen;
  /** Each session's recall after Explain it, until the lesson's end is drawn or the lesson begins again. */
  const recalls = new WeakMap<Work, Recall>();

  const atOf = (s: IdeaSession, w: Work): At => ({
    step: s.step,
    kept: w.lesson,
    job: deps.lessons.lessonState(s.idea),
    guess: s.guess,
  });

  /** Where the lesson stands as the record has it: the lesson to show, if there is one for this idea. */
  const lessonOf = async (): Promise<LessonRead | null> => {
    const handle = screen.spaceOf();
    if (!handle || !screen.session) return null;
    // A lesson that cannot be read is the same as none kept: it is written again.
    return handle.teaching.lesson(screen.session.idea).catch(() => null);
  };

  /** The session keeps a lesson from now on: the one it keeps already, or the record's, if any. */
  const ensureKept = async ({ w, g }: Current): Promise<void> => {
    if (w.lesson) return;
    const lesson = await lessonOf();
    if (lesson) screen.keepLesson(g, lesson);
  };

  /**
   * The idea's lesson cards are on screen: the notes rule is told, and the opening line is shown if some point is
   * ready. Only while generation `g` is the screen's, so a stale step shows no material.
   */
  const shownCards = (g: number, r: Read): void => {
    if (!live(g)) return;
    const ready = r.learning.ready.some((x) => x.idea === r.view.id);
    publish(g, { hint: deps.reads.show(r.view.id, ready) });
  };

  /** A card's checks (none to two, a tap or a fill of any shape) that the learner has not answered, in order. */
  const checksOf = (view: IdeaView, card: CardId) =>
    bankOf(view).filter(
      (q) => q.card === card && !isTyped(q) && !view.keyPoints.some((k) => k.evidence.some((a) => isAnswerTo(a, q.id))),
    );

  /** A card of the kept lesson, with its quick check. */
  const showCard = async (g: number, m: CardMove): Promise<void> => {
    const r = await screen.read();
    const session = screen.session;
    if (!screen.work || !live(g) || !r || !session) return;
    const lesson = m.kept;
    const card = lesson.cards[m.index];
    if (!card) return;
    const handle = screen.requireSpace();
    // The lesson remembers it, and the notes rule sees it on screen.
    const lost = m.read
      ? await keep(handle.outline.set(session.idea, { progress: { lesson: lesson.id, card: card.card } }))
      : null;
    shownCards(g, r);
    const checks = m.check ? checksOf(r.view, card.card) : [];
    const ask = checks[0] ? await asking(r.state, session.idea, checks[0], true) : null;
    if (!live(g)) return;
    // A hook or worked example is no step of its own: it tops the first card.
    const opener = m.index === 0 && !openerAsks(lesson.opener.kind) ? lesson.opener : null;
    setStep(g, {
      kind: "card",
      index: m.index,
      of: lesson.cards.length,
      about: false,
      text: card.text,
      id: card.card,
      lesson: lesson.id,
      ask,
      answered: [],
      more: Math.max(0, checks.length - 1),
      opener,
      coming: false,
      draft: false,
      owed: m.owed,
      then: m.then,
    });
    if (lost) screen.fail(g, lost);
    deps.settle();
  };

  /** The kept lesson's opener, whole. */
  const showOpener = (g: number, lesson: LessonRead, extra: Partial<IdeaSession>): void =>
    setStep(g, { kind: "opener", opener: lesson.opener, cards: lesson.cards.length, draft: false, whole: true }, extra);

  /** The lesson being written, at the learner's place in it. */
  const showDraft = (g: number, m: DraftMove): void => {
    const session = screen.session;
    if (!live(g) || !session) return;
    // On screen is read: the 30-minute rule sees the idea's material.
    const hint = m.shown ? { hint: deps.reads.show(session.idea, m.shown.ready) } : {};
    const opener = m.opener ? { guess: m.opener.guess, problem: m.opener.problem } : {};
    const d = m.step;
    const step: Step =
      d.kind === "writing"
        ? d
        : d.kind === "opener"
          ? { ...d, draft: true }
          : { ...d, id: null, lesson: null, ask: null, answered: [], more: 0, draft: true, owed: null };
    setStep(g, step, { lesson: m.job, writing: m.progress, ...hint, ...opener });
  };

  /** Draws a step through the lesson that reading said to take. */
  const go = async (g: number, m: Walk): Promise<void> => {
    switch (m.to) {
      case "card":
        return showCard(g, m);
      case "draft":
        return showDraft(g, m);
      case "explain":
        return toExplain(g);
      case "stay":
        return;
      default: {
        const never: never = m;
        return never;
      }
    }
  };

  /**
   * Explain it, with the idea's whole-idea typed question; the head if there is none, or the wait for the first bank.
   */
  const toExplain = async (g: number): Promise<void> => {
    const r = await screen.read();
    const session = screen.session;
    if (!live(g) || !r || !session) return;
    const typed = bankOf(r.view)
      .filter(isTyped)
      .filter((q) => q.type !== "transfer");
    const q = typed.find((x) => x.keyPoints.length > 1) ?? typed[0];
    if (!q && head.firstBankComing(session.idea))
      return setStep(
        g,
        { kind: "writing", waiting: { for: "questions" }, read: [] },
        { lesson: head.lessonStateOf(), writing: null },
      );
    if (!q) return head.toHeadNow(g);
    // The prompt and its reference were written as one contract: keep them together.
    const ask = await asking(r.state, session.idea, q, true);
    if (!live(g)) return;
    setStep(g, { kind: "explain", ask });
  };

  /**
   * The lesson is kept while it was read as it was written: reading.ts says what counts as read, here the writes are
   * made.
   */
  let settling: Promise<void> = Promise.resolve();
  const settleReading = (g: number, lesson: LessonRead): Promise<void> => {
    const now = settleNow(g, lesson);
    // The failure is the caller's; this only lets a waiting press go on after either end.
    settling = now.catch(() => undefined);
    return now;
  };
  const settleNow = async (g: number, lesson: LessonRead): Promise<void> => {
    const { session, work } = screen;
    if (!session || !work) return;
    const { idea, space } = session;
    const s = reading.settle(idea, session.step, lesson);
    if (!s) return;
    const handle = screen.spaceOf();
    const r = await screen.read();
    if (!handle || !r || !live(g)) return;
    screen.keepLesson(g, lesson);
    // The first write that fails is the one said; the rest are still tried (each card read is its own fact).
    let lost: unknown = r.view.opened ? null : await keep(handle.outline.set(idea, { opened: true }));
    for (const i of s.read)
      lost ??= await keep(handle.outline.set(idea, { progress: { lesson: lesson.id, card: cardAt(lesson, i) } }));
    if (s.guess.trim() !== "") await writeGuess(deps.device, idea, lesson.id, s.guess, space);
    if (!live(g)) return;
    const job = head.lessonStateOf();
    publish(g, {
      guess: s.guess,
      problem: lesson.opener.kind === "problem" ? lesson.opener.text : null,
      writing: reading.progress(idea, job, lesson),
      lesson: job,
    });
    const m = s.owe((i) => checksOf(r.view, cardAt(lesson, i)).length > 0);
    const notice = s.changed ? { notice: SET_OUT_AGAIN } : {};
    if (m.to === "stay") {
      publish(g, notice);
    } else if (m.to === "opener") {
      showOpener(g, m.kept, notice);
    } else {
      await go(g, m);
      publish(g, notice);
    }
    if (lost) screen.fail(g, lost);
    deps.settle();
  };

  /** Starts or goes on with the lesson (`release` lets go of the press while it is waited for). */
  const beginLesson = async (g: number, release: () => void = () => undefined): Promise<void> => {
    const r = await screen.read();
    if (!live(g) || !r || !screen.session) return;
    const lesson = await lessonOf();
    const c = screen.current();
    if (!c || c.g !== g) return;
    const { s: session, w } = c;
    const idea = session.idea;
    const m = reading.begin(idea, {
      kept: lesson && !lesson.stale ? lesson : null,
      job: head.lessonStateOf(),
      progress: r.view.progress,
      kind: r.view.kind,
      points: r.view.keyPoints.length,
      ready: r.learning.ready.some((x) => x.idea === idea),
    });
    if (m.to === "write") {
      if (m.show.to === "draft") showDraft(g, m.show);
      release();
      await deps.lessons.ensure(session.space, idea);
      return;
    }
    if (m.to === "settle") return settleReading(g, m.kept);
    const kept = m.kept;
    screen.keepLesson(g, kept);
    recalls.delete(w);
    const lost = r.view.opened ? null : await keep(screen.requireSpace().outline.set(idea, { opened: true }));
    const problem = kept.opener.kind === "problem" ? kept.opener.text : null;
    const job = head.lessonStateOf();
    // Started while its first questions are still being written: they are the learner's now.
    if (job?.step === "questions") void deps.lessons.ensure(session.space, idea);
    const writing = reading.progress(idea, job, kept);
    if (m.to === "card") {
      publish(g, { guess: await readGuess(deps.device, idea, kept.id), problem, writing });
      await showCard(g, m);
      if (lost) screen.fail(g, lost);
      return;
    }
    shownCards(g, r);
    showOpener(g, kept, { lesson: job, guess: await readGuess(deps.device, idea, kept.id), problem, writing });
    if (lost) screen.fail(g, lost);
    deps.settle();
  };

  /** "Read the lesson" after a miss: the kept lesson, opened at the card that teaches the key point missed. */
  const teach = async ({ s: { idea }, g }: Current, lesson: LessonRead, missed: KeyPointId, r: Read): Promise<void> => {
    screen.keepLesson(g, lesson);
    const lost = r.view.opened ? null : await keep(screen.requireSpace().outline.set(idea, { opened: true }));
    await go(g, reading.teaching(idea, lesson, missed));
    if (lost) screen.fail(g, lost);
  };

  /** The card's next check, under it, the one answered kept above. */
  const nextCheck = async (g: number, step: Extract<Step, { kind: "card" }>): Promise<void> => {
    const r = await screen.read();
    const c = screen.current();
    if (!c || c.g !== g || !r || !step.id || !step.ask) return;
    const answeredAsk = step.ask;
    const checks = checksOf(r.view, step.id).filter((q) => q.id !== answeredAsk.question.id);
    if (!checks[0]) return go(g, reading.next(c.s.idea, atOf(c.s, c.w)));
    const ask = await asking(r.state, c.s.idea, checks[0], true);
    if (!live(g)) return;
    setStep(g, { ...step, answered: [...step.answered, answeredAsk], ask, more: Math.max(0, checks.length - 1) });
  };

  /** Next on Explain it, once answered: each key point it missed gets one quick question, then the lesson's end. */
  const explained = async (c: Current, step: Extract<Step, { kind: "explain" }>): Promise<void> => {
    if (step.ask.stage !== "answered") return;
    deps.reads.hide(c.s.idea);
    const lesson = c.w.lesson;
    if (lesson) await writeGuess(deps.device, c.s.idea, lesson.id, "");
    publish(c.g, { guess: "" });
    // Pressing Next agrees with the marks as they stand: a grade still to come asks nothing more.
    recalls.set(c.w, { points: recallPoints(step.ask.typed ?? []), at: 0, explained: step.ask.question.id });
    return recallNext(c.g);
  };

  /** After Explain it: the next quick question on a point it missed, or, with none left, the lesson's end. */
  const recallNext = async (g: number): Promise<void> => {
    const r = await screen.read();
    const c = screen.current();
    if (!c || c.g !== g || !r) return;
    const { s: session, w } = c;
    const rc = recalls.get(w);
    while (rc) {
      const point = rc.points[rc.at++];
      if (!point) break;
      const q = recallQuestion(r.view, point, deps.now(), deps.rules(), [...w.round.asked, rc.explained]);
      if (!q) continue;
      w.round.put(q.id);
      const ask = await asking(r.state, session.idea, q, true);
      if (!live(g)) return;
      setStep(g, { kind: "recall", ask, n: rc.at, of: rc.points.length });
      return;
    }
    recalls.delete(w);
    // Never in a sitting: its way on is the sitting's own.
    const offers = head.headOf(r);
    setStep(g, {
      kind: "end",
      level: r.learning.ideas.get(r.view.id)?.level ?? "learning",
      next: head.nextTitle(r.state, r.learning, r.view.id),
      ...(session.sitting !== null
        ? { practise: false, readAgain: false }
        : { practise: offers.practise, readAgain: offers.readLesson }),
    });
    deps.settle();
  };

  // The lesson being written moves on: reading says what becomes of the step on screen, never a jump.
  deps.lessons.subscribe(() => {
    const c = screen.current();
    if (!c) return;
    const m = reading.moved(c.s.idea, atOf(c.s, c.w));
    if (m.to === "settle") {
      void screen.intent(async () => {
        const lesson = await lessonOf();
        if (lesson && !lesson.stale && live(c.g)) await settleReading(c.g, lesson);
      });
      return;
    }
    // The job is gone: stopped, or the idea was split. If the idea is gone too, the page goes back to its head.
    if (m.to === "gone") {
      void screen
        .read()
        .then((r) => {
          if (r || !live(c.g)) return;
          reading.drop(c.s.idea);
          return head.toHeadNow(c.g);
        })
        .catch(() => undefined);
      return;
    }
    if (m.to === "draft") return showDraft(c.g, m);
    if (m.to !== "news") return;
    publish(c.g, { lesson: m.job, writing: m.progress });
    const step = c.s.step;
    // The first bank is in: the wait for it becomes Explain it, and the head offers Practice.
    if (head.firstBankComing(c.s.idea)) return;
    if (step.kind === "writing" && step.waiting.for === "questions" && c.w.lesson)
      void screen.intent(() => toExplain(c.g));
    else if (step.kind === "head") {
      void screen
        .read()
        .then((r) => {
          if (r && live(c.g) && screen.session?.step.kind === "head") publish(c.g, { head: head.headOf(r) });
        })
        .catch(() => undefined);
    }
  });

  return {
    atOf,
    lessonOf,
    ensureKept,
    shownCards,
    checksOf,
    go,
    toExplain,
    beginLesson,
    teach,
    nextCheck,
    explained,
    recallNext,
    /** Resolves once a settling under way has put the kept lesson on screen. */
    settled: (): Promise<void> => settling,
  };
}

export type Walker = ReturnType<typeof createWalk>;
