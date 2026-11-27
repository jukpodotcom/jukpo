/**
 * The study/ folder owns the learner's work on ideas as sessions the pages
 * draw: free study of one idea (this module and the modules it is made of), where the learner is in a
 * lesson and where each press takes them (reading, over draft: the lesson read
 * while it is written), what to ask next and when the lesson is offered again (practice), one
 * answer's claim (answers), the question on screen as one turn (turns), the
 * lesson cache and when owed lesson work is asked for (lessons, lesson-work),
 * the model's grading of typed answers (grader) and sittings (sittings). What counts as learning is asked of
 * learning/; what a model is asked, of teaching/ and grading/.
 *
 * Free study of one idea: where it stands, the lesson, practice, and "I already
 * know this", as one session the idea page draws (`state()`) and drives with
 * intents. The page decides nothing: which step is next, which question, what
 * an answer counts for and what to say about it are all here.
 *
 * This module is the public face and the orchestration: the types the page draws (`Step`, `Ask`, `IdeaSession`,
 * `Head`, `Study`), and the intents that move the session between its walks (open, leave, sit, practice, "I already know this",
 * Next, the offer, reports, highlights, the plan's looks). The decisions each hides live in its own module, which this one
 * wires together:
 * - screen.ts: the session on screen, whose it is (the generation) and who may change it;
 * - head.ts: what the idea's head offers;
 * - asking.ts: the question on screen, its tag and its unsent draft;
 * - answering.ts: an answer from the press to its grade, and the practice round's tally of it;
 * - walk.ts: the lesson walk drawn from what reading.ts says, and what it writes of where the learner is.
 *
 * Hides: the walk (the lesson as reading.ts moves through it, each card drawn
 * with its checks, none to two, asked in order under it, Explain it, one quick
 * question on each key point the explanation missed (wrap-up.ts), and the
 * lesson's end; or the question practice.ts says is next, and, after
 * misses in a row, the lesson offered again; or a run of questions that could make the idea
 * Holding, drawn as practice.ts says; with no unseen case yet it asks nothing
 * and says so, while the rest of the bank is written); the tag before an answer
 * (`claim`) and the claim in it (`answer`); that the lesson remembers its card
 * (`progress`, written as each card is shown; a write that fails is the page's error, never silent) and the unsent draft is kept in
 * the device folder, and so is the learner's first guess at the opening problem (never in the record; sending it goes
 * straight to the first card, it is pinned above the cards and Explain it, and the grader reads it as data beside the
 * explanation); that the lesson's cards on screen are told to reads.ts (the 30-minute rule's one module); the
 * misses in a row of a practice round that offer the lesson again and never end it (kept here, counted and judged by practice.ts); that an Explain it's words start
 * the idea's note when it has none; that a typed answer is the model's to grade: sent, it is answered at once (the
 * learner's words beside a good answer, Next live) and the grade is drawn in as it lands; the learner marks it
 * themselves only when no model can grade it now (none, or the call failed), and an answer left unmarked is offered
 * for marking again at the next Practice; and how the model's late grade reaches an answer already on screen, and counts
 * toward the round's misses in a row from the record, wherever the learner is by then. Nothing is computed here that a
 * learning/ module decides: levels, readiness, cold, marks and grading are
 * asked of them, and a grader failure is never the learner's wait.
 *
 * The walk's plan (plan.ts: its steps, done, here or ahead, for the rail) is worked out with every change; a step of
 * it can be looked at again (`look`) over the step the learner is at, which stays as it was, and a question looked at
 * can be tried again, as practice with a turn of its own, so the step's question and its answer underneath are never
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
import { type MarkPoint, type PointResult } from "./answers";
import { type FillResult } from "../learning/fill";
import { type TapLayout, type TapResult } from "../learning/taps";
import { report, type Objection } from "../grading";
import { newId, type CardId, type EventId, type IdeaId, type KeyPointId, type OptionId, type QuestionId, type SittingId, type SpaceId } from "../ids";
import { cleanNote } from "../record/note";
import { createReading } from "./reading";
import { recallPoints } from "./wrap-up";
import { writeGuess } from "../grading";
import type { Level } from "../learning/levels";
import { ask as askOn, keepOn, knowNext, knowRun, NEW_TALLY, runResult, type PracticeAt } from "./practice";
import type { Waiting } from "./draft";
import { bankShort, pointsShort } from "../learning/bank";
import type { ColdWhy } from "../learning/cold";
import { asked, type Offer } from "../learning/size";
import type { OverallWord } from "../learning/marks";
import type { Rules } from "../learning/rules";
import type { Lessons, LessonState } from "./lessons";
import type { Recent } from "../notes/reads";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { Hash } from "../record/sha256";
import { ideaIn } from "../record/replay";
import type { Grade, HighlightPlace, LessonRead, Opener, Question } from "../types";
import type { Grader } from "./grader";
import { along, lookAt, NO_TRAIL, type LessonShape, type Look, type Place, type Plan } from "./plan";
import { createScreen } from "./screen";
import { createHead } from "./head";
import { createAsking, bankOf } from "./asking";
import { createAnswering } from "./answering";
import { createWalk } from "./walk";
// ---- what the page draws ------------------------------------------------------------------

/** What "I already know this" says when the idea has no unseen case to ask yet. */
export const KNOW_IT_WAITS = "The new situation this asks about has not been written yet. It is asked for now; try again in a little while.";
/** "I already know this" with nothing left to ask and nothing that can be written: every question here has been answered. */
export const KNOW_IT_ANSWERED = "Every question here has been answered already, so there is nothing new to ask. Practice is the way on.";
/** Said in KNOW_IT_WAITS's place once the case it waited for is written. */
export const KNOW_IT_READY = "The new situation is written: I already know this can be taken now.";

/** What an answer to a question would count for, said before it is given ("Practice · …"). */
export interface Tag {
  readonly counts: boolean;
  readonly why: ColdWhy | null;
  /** When it would count again (ms), when the rule can say. */
  readonly again: number | null;
  /** For `notesOpen`: how many minutes ago the material was on screen. */
  readonly minutes: number | null;
  /** For `notesOpen`: in how many minutes it would count again. */
  readonly inMinutes: number | null;
}

/** One question being asked, and, once it is answered, what came of it. */
export interface Ask {
  readonly question: Question;
  /** A tap question's layout, made once for this showing. */
  readonly layout: TapLayout | null;
  readonly tag: Tag;
  /** A typed question's unsent text. */
  readonly draft: string;
  /** "asking"; "answered" (a typed one from the moment it is sent, its grade drawn in as it lands); "marking" (typed, sent, no model could grade it now: the learner ticks what it said). */
  readonly stage: "asking" | "marking" | "answered";
  readonly sent: string | null;
  readonly markPoints: readonly MarkPoint[];
  readonly tap: TapResult | null;
  /** A fill question's result, once answered. */
  readonly fill: FillResult | null;
  readonly typed: readonly PointResult[] | null;
  readonly attempt: EventId | null;
  /** What the answer counted for. */
  readonly counted: { readonly counts: boolean; readonly why: ColdWhy | null } | null;
  /** The answer just given used up what is due today: "That's everything due today." */
  readonly thatsToday: boolean;
  /** The model has not read it yet. */
  readonly pending: boolean;
  /** The model is reading it now (it was sent for grading and has not come back): the screen says so. Not reading and pending is "later". */
  readonly reading: boolean;
  /** The model's one sentence on the whole answer, once it has read it. */
  readonly summary: string | null;
  readonly word: OverallWord | null;
}

export type Step =
  | { readonly kind: "head" }
  /**
   * The lesson is being written and the learner has reached the end of what is written: the wait for the opener,
   * for a card (0-based), or for the questions after the last card. Or it could not be written (`lesson.phase` is
   * "failed"): `read` is what the learner read of it, in order, kept on screen.
   */
  | { readonly kind: "writing"; readonly waiting: Waiting; readonly read: readonly string[] }
  /**
   * An opener that asks for something: the opening problem (the learner's first guess) or a viewpoint (their take). A hook
   * or a worked example asks nothing and is no step: it tops the first card. `draft`: of a lesson still being written;
   * until it is `whole` its text may still grow, and nothing can be answered or passed.
   */
  | { readonly kind: "opener"; readonly opener: { readonly kind: Opener; readonly text: string }; readonly cards: number; readonly draft: boolean; readonly whole: boolean }
  /**
   * A card. `draft`: of a lesson still being written, so it has no id, no file and no check yet, and `of` is a guess
   * when `about`. `owed`: the card comes back after it was read while being written, for the quick check it did not
   * have then: "folded" when the learner read these very words (the page tucks the text away), "open" when the
   * lesson was set out again since. `opener`: the hook or worked example the first card begins with; `coming`: only
   * that is written yet (the card's text is "" and Next waits for it).
   *
   * Its checks (none to two) are asked in order under it: `ask` is the one on screen, `answered` those answered before
   * it in this showing, `more` how many are still to come after it. Next is for once `ask` is answered (at once with
   * none), and goes to the next check while `more`, then where `then` says.
   */
  | { readonly kind: "card"; readonly index: number; readonly of: number; readonly about: boolean; readonly text: string; readonly id: CardId | null; readonly file: Hash | null; readonly ask: Ask | null; readonly answered: readonly Ask[]; readonly more: number; readonly opener: { readonly kind: Opener; readonly text: string } | null; readonly coming: boolean; readonly draft: boolean; readonly owed: "folded" | "open" | null; /** Where Next goes after the card's checks: the next card, an owed check, or the end of the cards (Explain it, or the wait for the questions). */ readonly then: "card" | "check" | "end" }
  /** Explain it, the lesson's wrap-up: its prompt is made for the kind of idea, and the model grades it on every key point. */
  | { readonly kind: "explain"; readonly ask: Ask }
  /** After Explain it: one quick question on a key point it got Partly or Not yet, or left out (`n` of `of`); practice. */
  | { readonly kind: "recall"; readonly ask: Ask; readonly n: number; readonly of: number }
  /**
   * The lesson is over: where the idea stands, and the next idea. `practise` and `readAgain` are what the head would offer
   * besides (Practice, "Read lesson"): both false in a sitting, whose way on is the sitting's own.
   */
  | { readonly kind: "end"; readonly level: Level; readonly next: { readonly idea: IdeaId; readonly title: string } | null; readonly practise: boolean; readonly readAgain: boolean }
  /** The lesson read through again, with no questions. */
  | { readonly kind: "reading"; readonly cards: readonly { readonly id: CardId; readonly text: string }[]; readonly file: Hash; readonly opener: string }
  /** `ask` is null when there is nothing to give: nothing is written or due yet. A round never runs out: it goes round the bank again. */
  | { readonly kind: "practice"; readonly ask: Ask | null }
  /** "I already know this": a run of questions that could make the idea Holding. */
  | { readonly kind: "know"; readonly index: number; readonly of: number; readonly ask: Ask | null; readonly result: "passed" | "reading" | "missed" | null; /** For "missed": the first key point the run missed, where the lesson opens. */ readonly missed: KeyPointId | null }
  /**
   * After misses in a row in free study: the lesson is offered again, never forced. `missed` is the key point last missed,
   * whose card "Read the lesson" opens at; "Keep practising" goes on.
   */
  | { readonly kind: "offer"; readonly missed: KeyPointId | null; readonly next: { readonly idea: IdeaId; readonly title: string } | null };

/** What the head offers, decided here: the one action, what else is offered, and what the idea builds on that is not Learned yet. */
export interface Head {
  /** The one action: the lesson (not begun, or left halfway) or practice (the lesson is done). */
  readonly action: "start" | "continue" | "practice";
  /** Practice is offered too, beside a lesson that was left halfway. */
  readonly alsoPractice: boolean;
  /** Whether the head offers Practice at all (the action, or beside the lesson left halfway): the one answer the head, the lesson's end and the lesson read again all draw. */
  readonly practise: boolean;
  readonly readLesson: boolean;
  readonly knowIt: boolean;
  readonly buildsOn: readonly string[];
}

export interface IdeaSession {
  readonly space: SpaceId;
  readonly idea: IdeaId;
  readonly step: Step;
  /** The lesson's writing, for the waiting screen and its Retry. */
  readonly lesson: LessonState | null;
  /**
   * While the learner reads a lesson that is still being written: how far it has got, for the quiet line above the
   * step ("card 3 of about 4", then "lesson complete, getting your questions ready", which a first lesson still is once
   * it is kept, until its first bank is written). Null otherwise.
   */
  readonly writing: { readonly cards: number; readonly of: number; readonly done: boolean } | null;
  readonly head: Head | null;
  /**
   * A round of questions on the idea (a practice round, or a sitting's questions on it, which carry the same `asked`) has asked every
   * question the bank holds and goes round again, while more are being written (asked for once a round): true until they have landed
   * or the writing has failed. For one quiet line on the question; a sitting's page draws none.
   */
  readonly moreComing: boolean;
  /** The next idea to work on, for "Next: …". */
  readonly next: { readonly idea: IdeaId; readonly title: string } | null;
  /** A sentence to say once, plainly (a report was taken, a size was noted). */
  readonly notice: string | null;
  /** Something went wrong, for the error state; null if not. */
  readonly error: string | null;
  /** The learner's take on a viewpoint, if they gave one. */
  readonly take: string | null;
  /** The learner's first guess at the lesson's opening problem, kept on this device; "" if none. Never graded, never evidence. */
  readonly guess: string;
  /** The opening problem the guess answers, shown with it wherever the guess is shown back; null when the lesson opens otherwise. */
  readonly problem: string | null;
  /** The two rules the answer boxes draw (the box's limit and the marks the ticks propose), as `rules.json` has them. */
  readonly rules: Pick<Rules, "selfMark" | "answerMaxChars">;
  /** How to say that reading the lesson makes answers practice for a while: "line" (the first three times), "icon", or nothing. */
  readonly hint: "line" | "icon" | null;
  /** The walk's steps, for the rail (plan.ts); null when there is no walk (the head, the lesson read through). */
  readonly plan: Plan | null;
  /** Where the learner is, for the head's line during a walk (plan.ts); null at the head. */
  readonly where: Place | null;
  /** A past step shown in place of `step`, which is kept as it was underneath; null when `step` is on screen. */
  readonly look: Look | null;
}

/** What a sitting asks of an idea: one question on these key points, with a reason it is practice if only this device knows one (asked again after a miss). */
export interface Sit {
  readonly sitting: SittingId;
  readonly points: readonly KeyPointId[];
  readonly practice?: "reAsk";
}

export interface Study {
  state(): IdeaSession | null;
  subscribe(listener: () => void): () => void;
  /** An idea's page was opened. */
  open(space: SpaceId, idea: IdeaId): Promise<void>;
  /** The page was left (or the window is going): the session ends at once, and the grading of what waits is asked for, not waited on. */
  leave(): Promise<void>;
  /** A sitting's question: opens the idea (if it is not open for this sitting) at one question on `ask.points`. */
  sit(space: SpaceId, idea: IdeaId, ask: Sit): Promise<void>;
  /** A sitting's lesson: opens the idea for the sitting and starts or goes on from its card. */
  sitLesson(space: SpaceId, idea: IdeaId, sitting: SittingId): Promise<void>;
  /** Starts the lesson, or goes on from the card it was left at. */
  continueLesson(): Promise<void>;
  /** The lesson once more, in full, with no questions. */
  readLesson(): Promise<void>;
  practice(): Promise<void>;
  /**
   * Coming back to the idea: shows the question the learner was left at, the same one and not a new one, with its unsent draft.
   * Nothing is asked, answered or written. True if it is shown; a question that is gone or was answered leaves the idea at its head.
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
  /** The step's current question is answered with a tap; `reason` is the learner's line of why, for a choice that asks for one (without it, such a choice is not answered). */
  answerTap(options: readonly OptionId[], guessing: boolean, reason?: string): Promise<void>;
  /** The step's current fill question is answered: the entries, one per gap. */
  answerFill(entries: readonly string[], guessing: boolean): Promise<void>;
  /** A typed answer is sent: it is answered at once and the model grades it (the learner marks it only if no model can now). */
  sendTyped(text: string, guessing: boolean): Promise<void>;
  /** The typed draft changed. */
  draft(text: string): void;
  /** The learner's marks are in (only where no model could grade the answer). */
  marked(grade: Grade): Promise<void>;
  /** On to the next card, the next question, or the end of the lesson. */
  next(): Promise<void>;
  /** Back to the idea's head. */
  toHead(): Promise<void>;
  /** After a run that was not passed, or at the offer after misses in a row: the lesson, opened at the card that teaches the key point missed. */
  lessonAtMissed(): Promise<void>;
  /** "I did say that" on one key point of an answer: `attempt`, or, without it, the answer on screen. */
  dispute(point: KeyPointId, attempt?: EventId): Promise<void>;
  /**
   * "This wasn't taught" or "Report an error": on the question on screen, the card, or the lesson as a whole, with what the learner said
   * (optional; one line of plain text, kept as data). A question reported as wrong is withdrawn and replaced; one that was not taught
   * stays and the lesson is written again to teach it; a card or the lesson is written again. `about` names the question (and the answer
   * to it, if it was answered) a report on a question is about, which is not always the one on screen (a card draws its answered checks
   * above the one asked); without it, it is the question on screen.
   */
  report(what: "notTaught" | "error", on: "question" | "card" | "lesson", note?: string, about?: { readonly question: QuestionId; readonly attempt?: EventId }): Promise<void>;
  /** "Too big" or "Too small": shows the split or the join that says so, for the learner to accept, or says in the page why there is none. Writes nothing itself. */
  size(size: "tooBig" | "tooSmall"): Promise<void>;
  /**
   * Highlights a passage of the card on screen, with a margin note if the learner wrote one, at `place` (which appearance of the
   * words; none: the first). Kept with the idea and the lesson it was made on. Says which highlight holds the words (the one already
   * there, if the same words at the same place are highlighted with nothing beside them), or null if nothing was kept (no card on
   * screen, no words, or the write failed: the page's error says so).
   */
  highlight(card: CardId, quote: string, note?: string, place?: HighlightPlace): Promise<EventId | null>;
  /** Takes a highlight (or margin note) off. */
  unhighlight(highlight: EventId): Promise<void>;
  /**
   * Sets the words beside a highlight of `space` (blank: none), whichever idea is on screen by then (a note box closing
   * as the learner leaves saves too). Longer is cut, like a margin note made with the highlight. True once written (or
   * nothing needed writing); false if it could not be, so the caller keeps the words and tries again.
   */
  margin(space: SpaceId, highlight: EventId, note: string): Promise<boolean>;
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
  /** A minute has passed: material on screen is still on screen (the rule's heartbeat), and the tag of the question being asked is worked out again. */
  beat(): void;
  /** What is read changed (a note opened or closed): the tag of the question being asked is worked out again. */
  retag(): Promise<void>;
  /** The record changed (the bank may have grown): the notice that "I already know this" is waiting for its unseen case says so once it is written. The lesson's end is never drawn again: it only exists once the bank holds what Practice asks. */
  recordChanged(): Promise<void>;
}

/** What study asks of reads.ts, through the workspace that owns the device's file. */
export interface StudyReads {
  /** The idea's lesson cards are on screen (again: the heartbeat). Says how the opening line is shown: the line, the icon, or nothing (no point is ready). */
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
  splits: { propose(space: SpaceId, offer: Offer): Promise<void>; /** Whether a proposal is being worked out or written, which a second one must wait for. */ busy(): boolean };
  /** The model's reading of typed answers: an answer is sent as it is marked, and what waits is flushed when the learner leaves the idea outside a sitting. */
  grading: Pick<Grader, "answered" | "flush" | "subscribe">;
  /** The 30-minute rule's one record (reads.ts): the idea's lesson cards on screen are a source beside its note and the Space's notebook. */
  reads: StudyReads;
  /** An idea's note was started from an Explain it, in this Space: its notes panel reads the notes again. */
  noteStarted(space: SpaceId): void;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
}

/** What a highlight keeps: a sentence or two, and the words written beside it. Longer is cut, not refused. */
export const MAX_QUOTE = 600;
export const MAX_MARGIN_NOTE = 1000;

/** A report on a question an earlier report has already taken out of its bank. */
const QUESTION_GONE = "That question has already been taken out, so there is nothing more to report on it.";

/** A report is in, and this idea's lesson has been written again as often as a day allows: it waits for the next one. */
const CAPPED = "Thank you. This lesson has already been written again several times today, so what you said is kept and goes into the next time it is written, later. Until then it stays as it is. Carry on meanwhile.";

/** What the learner is told once a report is in: what will happen, about how long, and what to do meanwhile. */
const NOTICE = {
  error: {
    question: "Thank you. That answer was set aside and we won't ask that question again. A new question is being written to take its place, usually about a minute; carry on meanwhile.",
    card: "Thank you. The lesson is being written again with what you said, usually about a minute. Answers until then were set aside. Carry on or go back: it carries on.",
    lesson: "Thank you. The lesson is being written again with what you said, usually about a minute. Answers until then were set aside. Carry on or go back: it carries on.",
  },
  notTaught: {
    question: "Thank you. That answer was set aside. The lesson is being written again so that it teaches this, usually about a minute; read it when it is ready and the question comes back after it.",
    card: "Thank you. The lesson is being written again to teach what was missing, usually about a minute. Answers until then were set aside. Carry on or go back: it carries on.",
    lesson: "Thank you. The lesson is being written again to teach what was missing, usually about a minute. Answers until then were set aside. Carry on or go back: it carries on.",
  },
} as const;



export function createStudy(deps: StudyDeps): Study {
  /** Where the learner is in each idea's lesson and where each press takes them (reading.ts). */
  const lessonReading = createReading();
  /** The lesson as far as it can be read now, for the plan: the one kept in the session, or what is written of the one being read as it is written. */
  const shapeOf = (s: IdeaSession, kept: LessonRead | null): LessonShape | null => {
    if (kept) return { opener: kept.opener, cards: kept.cards.map((c) => ({ text: c.text, id: c.card, file: kept.file })), done: true };
    const r = lessonReading.sofar(s.idea, deps.lessons.lessonState(s.idea));
    return r ? { opener: r.opener, cards: r.cards.map((text) => ({ text, id: null, file: null })), done: r.done } : null;
  };
  const screen = createScreen(deps, shapeOf);
  /** Tells the page's readers the record changed. A courtesy: the page reads the record again on its next change, so one missed read costs nothing. */
  const settle = (): void => void deps.changed().catch(() => undefined);
  const head = createHead(screen, deps, lessonReading);
  const asks = createAsking(screen, deps);
  const answering = createAnswering(screen, asks, { ...deps, settle });
  const walk = createWalk(screen, asks, head, lessonReading, { ...deps, settle });
  const { live, publish, setStep, fail, emit, current, spaceOf, read, once, starting } = screen;
  const { headOf, toHeadNow, nextTitle } = head;
  const { asking, askOf, stepAsk, lookAsk, screenAsks, unmarkedAsk } = asks;
  const { go, lessonOf, atOf, shownCards, beginLesson, nextCheck, recallNext } = walk;

  // ---- the walks: free practice, and a run of "I already know this" ----------------------------

  /** What practice.ts is told: the idea and the Space as they stand, what this session asked, and the sitting's ask. */
  const practiceAt = (r: NonNullable<Awaited<ReturnType<typeof read>>>): PracticeAt => ({ view: r.view, learning: r.learning, rules: deps.rules(), now: deps.now(), asked: screen.work!.asked, sit: screen.work!.sit });

  const askNext = async (g: number): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !screen.session) return;
    const next = askOn(practiceAt(r));
    if (next.to === "nothing") {
      setStep(g, { kind: "practice", ask: null });
      return;
    }
    // Only when the bank is short (a key point, or the whole-idea question): at the cap nothing can be written, so no line promises more.
    if (next.again && !screen.work!.toppedUp && bankShort(r.view, deps.now(), deps.rules())) {
      // Round the bank again: the rest of it is asked for now, once a round, and its new questions are taken as they land.
      screen.work!.toppedUp = true;
      const space = screen.session.space;
      const idea = screen.session.idea;
      // The line "more are being written" holds until that upkeep is over, whatever came of it.
      const w = screen.work!;
      const mine = {};
      w.topUp = mine;
      publish(g, { moreComing: true });
      void Promise.resolve()
        .then(() => deps.lessons.maintain(space, idea, true))
        // Asking for more questions is a courtesy of the round: the round goes on with the bank it has.
        .catch(() => undefined)
        .then(() => {
          if (screen.work === w && w.topUp === mine) {
            w.topUp = null;
            publish(g, { moreComing: false });
          }
        });
    }
    const q = next.question;
    // Last in the round's order: the next time round, it comes after the others.
    screen.work!.asked.delete(q.id);
    screen.work!.asked.add(q.id);
    deps.reads.hide(screen.session.idea);
    const ask = await asking(r.state, screen.session.idea, q, false);
    if (!live(g)) return;
    setStep(g, { kind: "practice", ask });
  };

  const study: Study = {
    ...answering,
    draft: asks.draft,
    retag: asks.retag,
    state: () => screen.session,
    subscribe: screen.subscribe,

    async open(space, idea) {
      await enter(space, idea, null);
    },

    async sit(space, idea, ask) {
      const g = await enter(space, idea, ask.sitting);
      if (g === null || !screen.work || !live(g)) return;
      screen.work.sit = ask;
      screen.work.run = null;
      // Each of the sitting's questions is a walk of its own, even on the idea the last one asked about.
      screen.work.trail = NO_TRAIL;
      if (screen.session?.look) emit({ look: null });
      try {
        screen.work.lesson ??= await lessonOf();
        await askNext(g);
      } catch (e) {
        fail(g, e);
      }
    },

    async sitLesson(space, idea, sitting) {
      const g = await enter(space, idea, sitting);
      if (g === null || !screen.work || !live(g)) return;
      screen.work.sit = null;
      await study.continueLesson();
    },

    async leave() {
      close();
    },

    continueLesson: () => starting(async (release) => {
      const c = current();
      if (!c) return;
      try {
        c.w.run = null;
        await beginLesson(c.g, release);
      } catch (e) {
        fail(c.g, e);
      }
    }),

    readLesson: () => once(async () => {
      const c = current();
      if (!c) return;
      try {
        const lesson = await lessonOf();
        if (!live(c.g) || !lesson) return;
        c.w.lesson = lesson;
        const r = await read();
        if (!live(c.g)) return;
        if (r) shownCards(c.g, r);
        // With the head as the record has it now: the reading offers Practice as the head does, not as the head stood when the idea opened.
        setStep(c.g, { kind: "reading", opener: lesson.opener.text, file: lesson.file, cards: lesson.cards.map((x) => ({ id: x.card, text: x.text })) }, r ? { head: headOf(r) } : {});
      } catch (e) {
        fail(c.g, e);
      }
    }),

    practice: () => once(async () => {
      const c = current();
      if (!c) return;
      try {
        c.w.run = null;
        c.w.round = NEW_TALLY;
        c.w.toppedUp = false;
        c.w.topUp = null;
        publish(c.g, { moreComing: false });
        c.w.lesson ??= await lessonOf();
        // An answer sent and left unmarked (no model could read it) is marked first: the learner's marks are its only grade.
        const r = await read();
        const device = deps.record()?.device;
        const left = r && device ? unmarkedAsk(r.view, device) : null;
        if (left && live(c.g)) {
          c.w.asked.add(left.question.id);
          setStep(c.g, { kind: "practice", ask: left });
          return;
        }
        await askNext(c.g);
      } catch (e) {
        fail(c.g, e);
      }
    }),

    async resume(question) {
      const c = current();
      if (!c) return false;
      try {
        const r = await read();
        if (!live(c.g) || !r) return false;
        const q = bankOf(r.view).find((b) => b.id === question);
        if (!q || r.view.keyPoints.some((k) => k.evidence.some((a) => a.question === q.id && !a.cancelled))) return false;
        c.w.lesson ??= await lessonOf();
        c.w.asked.add(q.id);
        const ask = await asking(r.state, c.s.idea, q, false);
        if (!live(c.g)) return false;
        setStep(c.g, { kind: "practice", ask });
        return true;
      } catch (e) {
        fail(c.g, e);
        return false;
      }
    },

    async knowIt() {
      const c = current();
      if (!c) return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        const run = knowRun(r.view, deps.rules(), deps.now());
        // A run with a key point whose every question was answered, or with no unused transfer case, could never be passed: say so,
        // and, if the bank can still be written, ask for the rest of it rather than ask for nothing; at its cap nothing can be.
        if (run.to === "wait") {
          if (!pointsShort(r.view, deps.now(), deps.rules())) {
            publish(c.g, { notice: KNOW_IT_ANSWERED });
            return;
          }
          publish(c.g, { notice: KNOW_IT_WAITS });
          // Asked for, not waited on: if it cannot be asked, the notice stays and the learner asks again later.
          void Promise.resolve().then(() => deps.lessons.maintain(c.s.space, c.s.idea, true)).catch(() => undefined);
          return;
        }
        c.w.run = { id: newId("t", deps.random), questions: run.questions, attempts: [] };
        const ask = await asking(r.state, c.s.idea, run.questions[0]!, false);
        if (!live(c.g)) return;
        setStep(c.g, { kind: "know", index: 0, of: run.questions.length, ask, result: null, missed: null });
      } catch (e) {
        fail(c.g, e);
      }
    },

    lessonAtMissed: () => starting(async (release) => {
      const c = current();
      const step = c?.s.step;
      const missed = step?.kind === "know" || step?.kind === "offer" ? step.missed : null;
      if (!c || missed === null) return;
      try {
        c.w.run = null;
        const lesson = await lessonOf();
        const r = await read();
        if (!live(c.g) || !r) return;
        if (!lesson || lesson.stale) return beginLesson(c.g, release);
        await walk.teach(c.g, lesson, missed, r);
      } catch (e) {
        fail(c.g, e);
      }
    }),

    async submitGuess() {
      const c = current();
      if (!c || c.s.step.kind !== "opener" || !c.s.step.whole || c.s.guess.trim() === "") return;
      // Kept as it was typed (`guess`): sending it is going on to the first card, where it stays pinned.
      await study.startCards();
    },

    async startCards() {
      // A settling under way has already let go of the reading as written but not yet put the kept lesson on screen:
      // the press waits for it, so it is not lost between the two.
      await walk.settled();
      const c = current();
      if (!c) return;
      try {
        await go(c.g, lessonReading.start(c.s.idea, atOf(c.s, c.w)));
      } catch (e) {
        fail(c.g, e);
      }
    },

    guess(text) {
      const lesson = screen.work?.lesson;
      if (!screen.session || !screen.work || screen.session.step.kind !== "opener") return;
      const g = screen.work.gen;
      const idea = screen.session.idea;
      // A lesson still being written has no file to keep the guess with: it is held until the lesson is kept.
      if (!lesson && lessonReading.guess(idea, text)) {
        publish(g, { guess: text });
        return;
      }
      if (!lesson) return;
      const space = screen.session.space;
      asks.later(() => writeGuess(deps.device, idea, lesson.file, text, space));
      publish(g, { guess: text });
    },

    async skipProblem() {
      const c = current();
      if (!c) return;
      study.guess("");
      await study.startCards();
    },

    async saveTake(text) {
      const c = current();
      if (!c || (c.s.step.kind === "opener" && !c.s.step.whole)) return;
      try {
        if (text.trim() !== "") await spaceOf()!.set(c.s.idea, { take: text.trim() });
        // Another idea opened while the take was written: the take is kept, and that idea's page is not moved on.
        if (!live(c.g)) return;
        publish(c.g, { take: text.trim() || c.s.take });
        await study.startCards();
        settle();
      } catch (e) {
        fail(c.g, e);
      }
    },

    next: () => once(async () => {
      const c = current();
      if (!c) return;
      try {
        const step = c.s.step;
        if (step.kind === "card") {
          // A check on screen is answered before Next (none: at once); the card's next check comes before the next card.
          if (step.ask && step.ask.stage !== "answered") return;
          if (step.ask && step.more > 0) return nextCheck(c.g, step);
        }
        // In the lesson, reading says where Next goes: the next card, an owed check, the end of the cards, or a wait.
        if (step.kind === "opener" || step.kind === "card") return go(c.g, lessonReading.next(c.s.idea, atOf(c.s, c.w)));
        if (step.kind === "explain") {
          if (step.ask.stage !== "answered") return;
          deps.reads.hide(c.s.idea);
          const lesson = c.w.lesson;
          if (lesson) await writeGuess(deps.device, c.s.idea, lesson.file, "");
          publish(c.g, { guess: "" });
          // Pressing Next is agreeing with the marks as they stand: what the explanation missed is asked once now; a grade
          // still to come asks nothing more (the visit re-teaches and re-asks once it lands).
          c.w.recall = { points: recallPoints(step.ask.typed ?? []), at: 0, explained: step.ask.question.id };
          return recallNext(c.g);
        }
        if (step.kind === "recall") return recallNext(c.g);
        if (step.kind === "end") return toHeadNow(c.g);
        if (step.kind === "practice") {
          // Misses in a row: the lesson is offered, not forced (a sitting has its own re-teach, and offers nothing here).
          if (c.w.round.offer && !c.w.sitting) {
            const r = await read();
            if (!live(c.g) || !r) return;
            setStep(c.g, { kind: "offer", missed: c.w.lastMissed, next: nextTitle(r.state, r.learning, c.s.idea) });
            return;
          }
          return askNext(c.g);
        }
        if (step.kind === "know") return nextKnow(c, step);
        if (step.kind === "reading") {
          deps.reads.hide(c.s.idea);
          return toHeadNow(c.g);
        }
        // "Keep practising": the round goes on, and the offer comes again only after as many misses again.
        if (step.kind === "offer") {
          c.w.round = keepOn(c.w.round);
          return askNext(c.g);
        }
      } catch (e) {
        fail(c.g, e);
      }
    }),

    async recordChanged() {
      const c = current();
      if (!c) return;
      // "I already know this" waited for its unseen case: once it is written, the notice says so.
      if (screen.session?.notice === KNOW_IT_WAITS) {
        // A read that fails leaves the notice as it is; the next change of the record asks again.
        const r = await read().catch(() => null);
        if (live(c.g) && r && screen.session?.notice === KNOW_IT_WAITS && knowRun(r.view, deps.rules(), deps.now()).to === "run") publish(c.g, { notice: KNOW_IT_READY });
      }
    },

    async highlight(card, quote, note, place) {
      const c = current();
      const step = c?.s.step;
      // A card looked at again is a card on screen.
      const look = c?.s.look?.kind === "card" ? c.s.look : null;
      const file = look ? look.file : step && (step.kind === "card" || step.kind === "reading") ? step.file : null;
      const there = look ? look.id === card : step?.kind === "card" ? step.id === card : step?.kind === "reading" ? step.cards.some((x) => x.id === card) : false;
      const words = quote.replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE);
      // The Space it is made in, taken now: another idea may be open by the time it is written.
      const handle = spaceOf();
      if (!c || !handle || !file || !there || words === "") return null;
      try {
        const margin = note?.trim().slice(0, MAX_MARGIN_NOTE);
        // The same words at the same place are already highlighted: with nothing new to write beside them, that highlight is the
        // one. In one lesson the text is the same, so the appearance alone says the place; one without a place is at the first.
        const had = ideaIn(await handle.state(), c.s.idea)?.highlights ?? [];
        const same = margin ? undefined : had.find((h) => h.card === card && h.lesson === file && h.quote === words && (h.place?.n ?? 0) === (place?.n ?? 0));
        if (same) return same.id;
        const id = await handle.highlight({ idea: c.s.idea, lesson: file, card, quote: words, ...(margin ? { note: margin } : {}), ...(place ? { place: { n: place.n, before: place.before, after: place.after } } : {}) });
        await deps.changed();
        return id;
      } catch (e) {
        fail(c.g, e);
        return null;
      }
    },

    async margin(space, highlight, note) {
      const handle = deps.record()?.space(space);
      if (!handle) return false;
      try {
        // Nothing changed is nothing written (the record decides, in one step with the write).
        await handle.margin(highlight, note.trim().slice(0, MAX_MARGIN_NOTE));
        await deps.changed();
        return true;
      } catch {
        // The box keeps the words and says they are not saved; its next save tries again.
        return false;
      }
    },

    async unhighlight(highlight) {
      const c = current();
      if (!c) return;
      try {
        await spaceOf()!.unhighlight(highlight);
        await deps.changed();
      } catch (e) {
        fail(c.g, e);
      }
    },

    async toHead() {
      const c = current();
      if (!c) return;
      deps.reads.hide(c.s.idea);
      c.w.run = null;
      try {
        await toHeadNow(c.g);
      } catch (e) {
        fail(c.g, e);
      }
    },

    async report(what, on, note, about) {
      const c = current();
      if (!c || c.w.reporting) return;
      // One report per press: a second press (or Enter) while the first is being written would otherwise be a second report, about the lesson.
      c.w.reporting = true;
      try {
        const step = c.s.step;
        // What is on screen is what is reported on: a past step looked at, else the step.
        const look = c.s.look;
        const idea = c.s.idea;
        // The question the report is about: the one it is told of (on screen above the one asked, or still in the bank), else the one on screen.
        const named = about ? screenAsks().find((a) => a.question.id === about.question) : askOf();
        const bank = about && !named ? await read() : null;
        const question = named?.question ?? (about && bank ? bankOf(bank.view).find((q) => q.id === about.question) : undefined);
        const attempt = about ? (about.attempt ?? named?.attempt ?? null) : (named?.attempt ?? null);
        // A question that is gone (told of, and in neither place) is nothing to report on.
        if (on === "question" && about && !question) return void publish(c.g, { notice: QUESTION_GONE });
        const card = look ? (look.kind === "card" ? (look.id ?? undefined) : undefined) : step.kind === "card" ? c.w.lesson?.cards[step.index]?.card : undefined;
        const objection: Objection =
          on === "question" && question ? { on: "question", idea, question: question.id, ...(attempt ? { attempt } : {}) }
          : on === "card" && card ? { on: "card", idea, card }
          : { on: "lesson", idea };
        const retired = await report(spaceOf()!, what, objection, note);
        // A question reported as wrong is retired and its answer cancelled; a card or the lesson freezes the idea until a new lesson
        // is written; a question that was not taught stays. What work answers it is the lesson cache's (lessons.ts).
        const q = objection.on === "question" ? question! : null;
        const answered = deps.lessons.answerReport(c.s.space, idea, { what, on: objection.on, ...(q ? { question: { keyPoints: q.keyPoints, type: q.type, prompt: q.prompt } } : {}), retired, note: cleanNote(note) });
        const notice = answered === "capped" ? CAPPED : NOTICE[what][objection.on];
        await toHeadNow(c.g, { notice });
        settle();
      } catch (e) {
        fail(c.g, e);
      } finally {
        c.w.reporting = false;
      }
    },

    async size(size) {
      const c = current();
      if (!c) return;
      try {
        // Nothing is written: the proposal is shown and the learner says yes there. When there is none, the page says why.
        const state = await spaceOf()!.state();
        const idea = ideaIn(state, c.s.idea);
        if (!idea) return;
        const answer = asked(state, idea, size);
        if ("cannot" in answer) publish(c.g, { notice: answer.cannot });
        else if (deps.lessons.lessonState(idea.id)?.phase === "writing") publish(c.g, { notice: `The lesson for “${idea.title}” is being written, and dividing or joining the idea now would lose it. Try again when it is ready.` });
        else if (deps.splits.busy()) publish(c.g, { notice: "Another split or join is open or being worked out. Finish or cancel it first, then try again." });
        else {
          publish(c.g, { notice: null });
          void deps.splits.propose(c.s.space, answer.offer);
        }
      } catch (e) {
        fail(c.g, e);
      }
    },

    beat() {
      const k = screen.session?.step.kind;
      // A wait that keeps what was read on screen (to look back at) is the idea's material too.
      const reading = screen.session?.step.kind === "writing" && screen.session.step.read.length > 0;
      if (screen.session && (k === "opener" || k === "card" || k === "reading" || k === "explain" || reading)) deps.reads.show(screen.session.idea, screen.session.hint !== null);
      // The tag of a question on screen counts down, and says so when the window ends.
      void study.retag();
    },

    visit(key) {
      const c = current();
      const dot = c?.s.plan?.groups.flatMap((g) => g.dots).find((d) => d.key === key);
      if (!c || !dot?.visitable) return;
      if (dot.state === "here") return study.back();
      const look = lookAt(c.w.trail, key, shapeOf(c.s, c.w.lesson));
      if (!look) return;
      screen.lookTurns.moved();
      emit({ look });
      // The answer as the record has it now: the model's grade may have come since it was on screen.
      const attempt = look.kind === "question" ? look.answered.attempt : null;
      // A look that cannot be refreshed shows the answer as it was kept on screen.
      if (attempt && look.kind === "question" && look.answered.typed) void answering.redraw(attempt, null).catch(() => undefined);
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

    async again() {
      const c = current();
      const look = c?.s.look;
      if (!c || look?.kind !== "question") return;
      try {
        const r = await read();
        if (!r || !live(c.g)) return;
        const ask = await asking(r.state, c.s.idea, look.answered.question, false, true);
        const now = screen.session?.look;
        if (!live(c.g) || now?.kind !== "question" || now.key !== look.key) return;
        screen.lookTurns.moved();
        emit({ look: { ...now, again: ask } });
      } catch (e) {
        fail(c.g, e);
      }
    },

    async retry() {
      const c = current();
      if (!c) return;
      const { space, idea } = c.s;
      screen.end();
      await study.open(space, idea);
    },
  };

  /** Ends the session on screen, at once. Its grading is asked for and not waited on: navigation never waits on a model. */
  function close(): void {
    const s = screen.session;
    if (!s) return;
    const sitting = screen.work?.sitting ?? null;
    screen.end();
    screen.notify();
    deps.lessons.focus(null);
    deps.reads.hide(s.idea);
    // A sitting's answers are read when it closes, in batches, not each time it moves to another idea.
    // Grading is the model's and asked for, not waited on: what it could not read waits for the next flush.
    if (sitting === null) void deps.grading.flush(s.space).catch(() => undefined);
  }

  /**
   * Opens the idea's session (for a sitting, if one is given), unless it is already open that way; the work's generation, or null if
   * nothing was opened. The old session is closed and the new one's generation taken before the first await, so the last open wins.
   */
  async function enter(space: SpaceId, idea: IdeaId, sitting: SittingId | null): Promise<number | null> {
    if (screen.session && screen.session.space === space && screen.session.idea === idea && (screen.work?.sitting ?? null) === sitting) return screen.work!.gen;
    close();
    const g = screen.start(space, idea, sitting);
    // The idea on screen goes first in the waiting line; the ideas after it are prepared ahead, quietly, so the next one is
    // ready when the learner gets there.
    deps.lessons.focus(idea);
    // Preparing ahead is a guess at what is wanted next: the lesson is asked for when it is opened if this did not.
    void Promise.resolve().then(() => deps.lessons.prepare(space, { idea })).catch(() => undefined);
    if (sitting !== null) return g;
    try {
      await toHeadNow(g);
    } catch (e) {
      fail(g, e);
    }
    return g;
  }

  /** A run of "I already know this": the next of its questions, or its end. */
  async function nextKnow(c: NonNullable<ReturnType<typeof current>>, step: Extract<Step, { kind: "know" }>): Promise<void> {
    const run = c.w.run;
    if (!run) return;
    if (step.ask?.attempt) run.attempts.push(step.ask.attempt);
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
    // Passed, still being read, or missed (the run's answers count as any others do, and the lesson opens at the first point missed).
    const end = runResult(r.view, r.learning, screen.work.run.attempts);
    setStep(g, end.result === "missed" ? { ...step, result: "missed", missed: end.missed } : { ...step, result: end.result });
    settle();
  }

  // The model's grade arrives later and finds an answer on screen: it is drawn again from the record. A run in "reading" is judged again.
  deps.grading.subscribe(() => {
    const c = current();
    if (!c) return;
    void (async () => {
      if (c.s.step.kind === "know" && c.s.step.result === "reading") return finishRun(c.g);
      for (const ask of [stepAsk(), lookAsk()]) if (ask?.attempt && ask.stage === "answered" && ask.typed) await answering.redraw(ask.attempt, null);
    })().catch(() => undefined); // a grade that cannot be drawn in is drawn at the next one
  });

  return study;
}

/** The words for a tag, so every screen says one thing. */
export type { Tag as StudyTag };

