/**
 * The study/ folder owns the learner's work on ideas as sessions the pages
 * draw: free study of one idea (this module), where the learner is in a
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
 * Hides: the walk (the lesson as reading.ts moves through it, each card drawn
 * with its checks, none to two, asked in order under it, Explain it, one quick
 * question on each key point the explanation missed (wrap-up.ts), and the
 * lesson's end; or the question practice.ts says is next, and, after
 * misses in a row, the lesson offered again; or a run of questions that could make the idea
 * Holding, drawn as practice.ts says; with no unseen case yet it asks nothing
 * and says so, while the rest of the bank is written); the tag before an answer
 * (`claim`) and the claim in it (`answer`); that the lesson remembers its card
 * (`progress`, written as each card is shown) and the unsent draft is kept in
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
 * The adapters to other modules are the few functions marked "seam" below, so
 * a change in one of them is a change in one place.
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
import { answer, claim, feedback, type AnswerOptions, type Answered, markPointsOf, unmarked, type MarkPoint, type PointResult } from "./answers";
import { clearDraft, dispute, readDraft, readGuess, report, writeDraft, writeGuess, type Objection } from "../grading";
import { newId, type CardId, type EventId, type IdeaId, type KeyPointId, type OptionId, type QuestionId, type SittingId, type SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import { startNoteFrom } from "../notes/idea-note";
import { createReading, openerAsks, type At, type CardMove, type DraftMove, type Walk } from "./reading";
import { recallPoints, recallQuestion } from "./wrap-up";
import type { Level } from "../learning/levels";
import { ask as askOn, keepOn, marked as markedLate, knowNext, knowRun, NEW_TALLY, runResult, tally, type PracticeAt, type Tally } from "./practice";
import type { Waiting } from "./draft";
import { learningOf, type SpaceLearning } from "../learning";
import { bankShort, pointsShort } from "../learning/bank";
import type { ColdWhy } from "../learning/cold";
import { cleanNote } from "../record/note";
import { asked, type Offer } from "../learning/size";
import type { OverallWord } from "../learning/marks";
import type { Rules } from "../learning/rules";
import { checkFill, fillAnswer, type FillResult } from "../learning/fill";
import { checkTap, layoutTap, tapAnswer, tapGrade, type TapLayout, type TapResult } from "../learning/taps";
import type { Lessons, LessonState } from "./lessons";
import type { Recent } from "../notes/reads";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { Hash } from "../record/sha256";
import { ideaIn, type IdeaView, type SpaceState } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { AttemptAnswer, FillQuestion, Grade, LessonRead, Opener, Question, TapQuestion, TypedQuestion } from "../types";
import type { Grader } from "./grader";
import { createTurns, type Ticket } from "./turns";
import { along, lookAt, note, NO_TRAIL, placeOf, planOf, type LessonShape, type Look, type Place, type Plan, type Trail } from "./plan";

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
   * Highlights a passage of the card on screen, with a margin note if the learner wrote one. Kept with the idea and the lesson it
   * was made on. Says which highlight holds the words (the one already there, if the same words are highlighted with nothing beside
   * them), or null if nothing was kept (no card on screen, no words, or the write failed: the page's error says so).
   */
  highlight(card: CardId, quote: string, note?: string): Promise<EventId | null>;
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

// ---- the work ---------------------------------------------------------------------------------

/** The lesson kept reads differently from what was read as it was written: said once, plainly, instead of a silent swap. */
const SET_OUT_AGAIN = "This lesson was set out again since you read it; the cards that changed are shown again.";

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


const isTap = (q: Question): q is TapQuestion => q.form === "tap";
const isTyped = (q: Question): q is TypedQuestion => q.form === "typed";
const isFill = (q: Question): q is FillQuestion => q.form === "fill";

/** The questions of an idea's bank, once each. */
const bankOf = (idea: IdeaView): Question[] => idea.keyPoints.flatMap((k) => k.bank).filter((q, i, all) => all.findIndex((o) => o.id === q.id) === i);

/** What a session holds that the page does not draw. */
interface Work {
  gen: number; lesson: LessonRead | null; asked: Set<QuestionId>; /** The practice round's answers (see `inRound`). */ round: Tally; run: { id: SittingId; questions: readonly Question[]; attempts: EventId[] } | null; sitting: SittingId | null; sit: Sit | null;
  /** An intent that moves the page on is under way in this session (see `once`). */
  busy: boolean;
  /** The lesson is being started (see `starting`). */
  starting: boolean;
  /** A report is being written in this session: a second press is not a second report. */
  reporting: boolean;
  /** What the walk on screen has kept of its steps, for its plan. */
  trail: Trail;
  /** After Explain it: the key points still to get their quick question, and the explanation's question (never asked again). */
  recall: { points: KeyPointId[]; at: number; explained: QuestionId } | null;
  /** The key point of the last question missed in this round, for the offer's "Read the lesson". */
  lastMissed: KeyPointId | null;
  /** This round has gone round the bank and asked for the rest of it once. */
  toppedUp: boolean;
  /** The upkeep asked for by the round on screen, while it is under way: only the one that holds this token puts the line "more are being written" down (a round before it may still be in flight). */
  topUp: object | null;
  /** Typed answers of this round tallied as not known yet, with what the tally needs of them: their grade, when it lands, counts toward the misses in a row (`tallyLate`), wherever the learner is by then. */
  untallied: Map<EventId, { question: Question; sent: string }>;
}

/**
 * What an answer is given on, taken at the press: its later steps write to this idea and read it again, whatever is on
 * screen by then, so an answer the learner gave is never lost; what they show goes through the turn's ticket.
 */
interface Given {
  readonly space: SpaceId;
  readonly idea: IdeaId;
  readonly handle: SpaceHandle;
  /** The session it was given in: its round counts the answer even if the screen has moved on. */
  readonly w: Work;
  readonly inLesson: boolean;
  readonly explain: boolean;
  /** How it is written: where it was given, the run or sitting it belongs to, and the reason for practice only this device knows. */
  readonly how: How;
  /** The question on screen it answers: the step's, or a past one asked again (`look`), whose answer is practice and leaves the round alone. */
  readonly where: Where;
}
type Where = "step" | "look";
/** `AnswerOptions` but for what each answer adds (its grades, whether it was a guess), kept one kind of `via` at a time. */
type How<O = AnswerOptions> = O extends AnswerOptions ? Omit<O, "guessing" | "grades"> : never;

export function createStudy(deps: StudyDeps): Study {
  let session: IdeaSession | null = null;
  let work: Work | null = null;
  /** The question on screen, as one turn: an answer's later steps change it only while it is still there (turns.ts). */
  const turns = createTurns();
  /** The question looked at again and asked once more, as a turn of its own: the step's question keeps its turn underneath. */
  const lookTurns = createTurns();
  const turnsOf = (where: Where) => (where === "look" ? lookTurns : turns);
  /** Where the learner is in each idea's lesson and where each press takes them (reading.ts). */
  const lessonReading = createReading();
  /**
   * Three lifetimes, each for one kind of work: a ticket of `turns` for a change to the question on screen; `live(g)` (and
   * `publish(g, …)`) for steps and the session's other work; `once` and `reporting` on the session's `Work` for a press.
   */
  let gen = 0;
  /** Draft writes go one after another, so an older text cannot land last. */
  let drafts: Promise<void> = Promise.resolve();
  /**
   * An intent that moves the page on is ignored while one is under way in the same session: a double press is one press. Another
   * idea opened meanwhile is a session of its own, never held by a wait (a run's grading) in the one left.
   */
  const once = async (run: () => Promise<void>): Promise<void> => {
    const w = work;
    if (!w || w.busy || w.starting) return;
    w.busy = true;
    try {
      await run();
    } finally {
      w.busy = false;
    }
  };
  /**
   * Starting or re-teaching the lesson: a double press is one press, and Next or another intent that moves the page on is ignored
   * while one is under way. Unlike `once` it lets go (`release`) before the wait for a lesson to be written (`lessons.ensure`
   * returns when the whole lesson is), so that the learner reads the draft's cards, presses Next, leaves and comes back meanwhile.
   */
  const starting = async (run: (release: () => void) => Promise<void>): Promise<void> => {
    const w = work;
    if (!w || w.busy || w.starting) return;
    w.starting = true;
    let held = true;
    const release = (): void => {
      if (held) w.starting = false;
      held = false;
    };
    try {
      await run(release);
    } finally {
      release();
    }
  };
  const listeners = new Set<() => void>();

  const emit = (change: Partial<IdeaSession>): void => {
    if (!session) return;
    let next = { ...session, ...change };
    if (work) {
      const trail = note(work.trail, next.step);
      // Out of the walk (back at the head), a look at its past ends with it.
      if (trail.walk !== work.trail.walk) next = { ...next, look: null };
      if (next.look === null && session.look !== null) lookTurns.moved();
      work.trail = trail;
      next = { ...next, plan: planOf(trail, next.step, shapeOf(next), next.look?.key ?? null), where: placeOf(next.step) };
    }
    session = next;
    for (const l of listeners) l();
  };
  /** The lesson as far as it can be read now: the one kept in this session, or what is written of the one being read as it is written. */
  const shapeOf = (s: IdeaSession): LessonShape | null => {
    const kept = work?.lesson;
    if (kept) return { opener: kept.opener, cards: kept.cards.map((c) => ({ text: c.text, id: c.card, file: kept.file })), done: true };
    const r = lessonReading.sofar(s.idea, deps.lessons.lessonState(s.idea));
    return r ? { opener: r.opener, cards: r.cards.map((text) => ({ text, id: null, file: null })), done: r.done } : null;
  };
  /**
   * Every change the page draws but a question's own (`setAsk`), for the session of generation `g`: nothing if another is open
   * by now (work that outlived its session cannot reach the next one's page). A step put on screen is a move of the turn.
   */
  const publish = (g: number, change: Partial<IdeaSession>): void => {
    if (!live(g)) return;
    if (change.step !== undefined) turns.moved();
    emit(change);
  };
  /** The session ends (nothing is on screen until another is opened): every ticket to it is stale. */
  const end = (): void => {
    session = null;
    work = null;
    turns.moved();
    lookTurns.moved();
  };
  const spaceOf = (): SpaceHandle | null => (session ? (deps.record()?.space(session.space) ?? null) : null);
  const current = (): { s: IdeaSession; w: Work; g: number } | null => (session && work ? { s: session, w: work, g: work.gen } : null);
  /** True while the idea the work began for is still the one open. */
  const live = (g: number): boolean => work !== null && work.gen === g;

  // ---- seams: what other modules say, adapted in one place --------------------------------------

  /**
   * Each idea's answers from the press until they are in the record. A read of the idea open now waits for them, so an idea
   * left and opened again (at the question it was left on) sees what was given and does not ask it again. The wait is bounded
   * by the write: it never waits on a model. A record write that never settles holds that idea's page (no other's): accepted,
   * because the write is the record and cannot be skipped.
   */
  const landing = new Map<IdeaId, Set<Promise<unknown>>>();
  const land = <T>(idea: IdeaId, p: Promise<T>): Promise<T> => {
    const set = landing.get(idea) ?? new Set<Promise<unknown>>();
    landing.set(idea, set);
    set.add(p);
    p.then(() => undefined, () => undefined).then(() => {
      set.delete(p);
      if (set.size === 0 && landing.get(idea) === set) landing.delete(idea);
    });
    return p;
  };

  /** The idea open now, and its Space. */
  const scope = (): { handle: SpaceHandle; idea: IdeaId } | null => {
    const handle = spaceOf();
    return handle && session ? { handle, idea: session.idea } : null;
  };

  /**
   * Seam (levels, schedule): the Space as it stands now. Of the idea open now, after its answers still being written (see
   * `landing`); or of the idea `on` names, at once (an answer's own steps, which must not wait on themselves).
   */
  const read = async (on?: { handle: SpaceHandle; idea: IdeaId }): Promise<{ state: SpaceState; learning: SpaceLearning; view: IdeaView } | null> => {
    const at = on ?? scope();
    if (!at) return null;
    const waiting = on ? undefined : landing.get(at.idea);
    if (waiting) await Promise.allSettled(waiting);
    const state = await at.handle.state();
    const view = ideaIn(state, at.idea);
    return view ? { state, learning: learningOf(state, deps.rules(), deps.now()), view } : null;
  };

  /** Seam (reads): the one place the device's own reason for practice is worked out, for the tag and for the claim written. */
  const deviceReason = (space: SpaceId, idea: IdeaId, inLesson: boolean, again = false): { practice: AnswerOptions["practice"]; until: number | null; minutes: number | null } => {
    // Try again on a question already answered: a re-ask, practice whatever else holds.
    if (again) return { practice: "reAsk", until: null, minutes: null };
    if (inLesson) return { practice: "inLesson", until: null, minutes: null };
    // A sitting's own reason (a re-ask, a recall right after the lesson) comes before what was read.
    if (work?.sit?.practice) return { practice: work.sit.practice, until: null, minutes: null };
    const recent = deps.reads.recent(space, idea);
    if (!recent) return { practice: undefined, until: null, minutes: null };
    return { practice: "notesOpen", until: recent.until, minutes: Math.floor((deps.now() - recent.at) / 60_000) };
  };

  /** Seam (cold): what an answer to `question` would count for now. */
  const tagOf = (state: SpaceState, idea: IdeaId, question: Question, inLesson: boolean, again = false): Tag => {
    const d = deviceReason(session!.space, idea, inLesson, again);
    const c = claim(state, deps.rules(), deps.now(), idea, question, d.practice ? { practice: d.practice } : {});
    return { counts: c.counts === "cold", why: c.why, again: c.why === "notesOpen" ? d.until : c.again, minutes: c.why === "notesOpen" ? d.minutes : null, inMinutes: c.why === "notesOpen" && d.until !== null ? Math.max(1, Math.ceil((d.until - deps.now()) / 60_000)) : null };
  };

  const nextTitle = (state: SpaceState, learning: SpaceLearning, idea: IdeaId): IdeaSession["next"] => {
    const next = learning.nextNew && learning.nextNew !== idea ? ideaIn(state, learning.nextNew) : undefined;
    return next ? { idea: next.id, title: next.title } : null;
  };

  const blank = (question: Question, tag: Tag, layout: TapLayout | null, draft: string): Ask => ({
    question, layout, tag, draft, stage: "asking", sent: null, markPoints: [], tap: null, fill: null, typed: null, attempt: null, counted: null, thatsToday: false, pending: false, reading: false, summary: null, word: null,
  });

  /** A question put to the learner: laid out once, with its tag and, for a typed one, the draft kept for it. */
  const asking = async (state: SpaceState, idea: IdeaId, question: Question, inLesson: boolean, again = false): Promise<Ask> => {
    const tag = tagOf(state, idea, question, inLesson, again);
    if (isTap(question)) return blank(question, tag, layoutTap(question, deps.random), "");
    if (isFill(question)) return blank(question, tag, null, "");
    // Asked again: the unsent words of the step's own question are not these.
    if (again) return blank(question, tag, null, "");
    // After the drafts still being written: a learner who leaves as they type and comes straight back finds every word.
    await drafts;
    return blank(question, tag, null, await readDraft(deps.device, idea, question.id));
  };

  /** The idea's lesson cards are on screen: the rule's source is told, and the opening line (or its icon) is shown if some point of the idea is ready. */
  const shownCards = (g: number, r: NonNullable<Awaited<ReturnType<typeof read>>>): void => {
    const ready = r.learning.ready.some((x) => x.idea === r.view.id);
    publish(g, { hint: deps.reads.show(r.view.id, ready) });
  };

  const setStep = (g: number, step: Step, extra: Partial<IdeaSession> = {}): void => publish(g, { step, notice: null, error: null, ...extra });

  const fail = (g: number, e: unknown): void => {
    publish(g, { error: learnerMessage(e) });
  };

  /**
   * A write of where the learner is (`opened`, a card's `progress`) that the screen goes on without: it never stops the
   * walk, but a failure is not hidden. It is the failure, or null; the caller says it with `fail` once its step is
   * drawn (drawing a step clears the error).
   */
  const keep = (write: Promise<unknown>): Promise<unknown> => write.then(() => null, (e: unknown) => e ?? new Error("write failed"));

  const settle = async (): Promise<void> => {
    // A courtesy: the page reads the record again on its next change; one missed read costs nothing.
    await deps.changed().catch(() => undefined);
  };

  // ---- the head ---------------------------------------------------------------------------------

  const lessonStateOf = () => (session ? deps.lessons.lessonState(session.idea) : null);
  /** The idea's first lesson is kept and its first bank is still being written. */
  const firstBankComing = (idea: IdeaId): boolean => deps.lessons.lessonState(idea)?.step === "questions";

  /** Where the lesson stands as the record has it: the lesson to show, if there is one for this idea. */
  const lessonOf = async (): Promise<LessonRead | null> => {
    const handle = spaceOf();
    if (!handle || !session) return null;
    // A lesson that cannot be read is the same as none kept: it is written again.
    return handle.lesson(session.idea).catch(() => null);
  };

  /** The head's one action (Start, Continue or Practice) and what is offered besides. */
  const headOf = (r: NonNullable<Awaited<ReturnType<typeof read>>>): Head => {
    const standing = r.learning.ideas.get(r.view.id);
    // A lesson's quick checks are not a bank to practise from: Practice waits for a question that is not a card's own, as the
    // record has it (a first bank still being written here, lost to a restart, or written on another device).
    const hasBank = r.view.keyPoints.some((k) => k.bank.some((q) => q.card === undefined));
    const readSome = r.view.lesson ? r.view.cardReads.some((c) => c.lesson === r.view.lesson!.file) : false;
    const lessonFirst = !readSome || !!standing?.lesson || !hasBank;
    const level = standing?.level ?? "new";
    const titles = new Map(r.state.areas.flatMap((a) => a.ideas).map((i) => [i.id, i.title] as const));
    const buildsOn = r.view.buildsOn.filter((b) => ["new", "learning"].includes(r.learning.ideas.get(b)?.level ?? "new")).flatMap((b) => titles.get(b) ?? []);
    if (lessonReading.midway(r.view.id)) return { action: "continue", alsoPractice: false, practise: false, readLesson: false, knowIt: false, buildsOn };
    const action = lessonFirst ? (readSome ? "continue" : "start") : "practice";
    const alsoPractice = lessonFirst && hasBank && readSome;
    return { action, alsoPractice, practise: action === "practice" || alsoPractice, readLesson: readSome, knowIt: hasBank && (level === "new" || level === "learning") && (pointsShort(r.view, deps.now(), deps.rules()) || knowRun(r.view, deps.rules(), deps.now()).to === "run"), buildsOn };
  };

  const toHeadNow = async (g: number, extra: Partial<IdeaSession> = {}): Promise<void> => {
    const r = await read();
    if (!live(g)) return;
    publish(g, { step: { kind: "head" }, lesson: lessonStateOf(), head: r ? headOf(r) : null, next: r ? nextTitle(r.state, r.learning, session!.idea) : null, take: r?.view.take ?? null, notice: null, error: null, ...extra });
  };

  // ---- lessons: reading.ts says where to go; here it is drawn, and what it counts for written --------

  /** What reading is told: the step on screen, the lesson being read, the writing, the guess. */
  const atOf = (s: IdeaSession, w: Work): At => ({ step: s.step, kept: w.lesson, job: deps.lessons.lessonState(s.idea), guess: s.guess });

  /** A card's checks (none to two, a tap or a fill of any shape) that the learner has not answered, in order. */
  const checksOf = (view: IdeaView, card: CardId): Question[] =>
    bankOf(view).filter((q) => q.card === card && !isTyped(q) && !view.keyPoints.some((k) => k.evidence.some((a) => a.question === q.id && !a.cancelled)));

  /** A card of the kept lesson: a card shown is a card read (unless reading says it counts nothing more), with its quick check. */
  const showCard = async (g: number, m: CardMove): Promise<void> => {
    const r = await read();
    if (!work || !live(g) || !r || !session) return;
    const lesson = m.kept;
    const card = lesson.cards[m.index];
    if (!card) return;
    const handle = spaceOf()!;
    // The lesson remembers it, and the notes rule sees it on screen.
    const lost = m.read ? await keep(handle.set(session.idea, { progress: { lesson: lesson.file, card: card.card } })) : null;
    shownCards(g, r);
    const checks = m.check ? checksOf(r.view, card.card) : [];
    const ask = checks[0] ? await asking(r.state, session.idea, checks[0], true) : null;
    if (!live(g)) return;
    // A hook or worked example is no step of its own: it tops the first card.
    const opener = m.index === 0 && !openerAsks(lesson.opener.kind) ? lesson.opener : null;
    setStep(g, { kind: "card", index: m.index, of: lesson.cards.length, about: false, text: card.text, id: card.card, file: lesson.file, ask, answered: [], more: Math.max(0, checks.length - 1), opener, coming: false, draft: false, owed: m.owed, then: m.then });
    if (lost) fail(g, lost);
    void settle();
  };

  /** The kept lesson's opener, whole. */
  const showOpener = (g: number, lesson: LessonRead, extra: Partial<IdeaSession>): void =>
    setStep(g, { kind: "opener", opener: lesson.opener, cards: lesson.cards.length, draft: false, whole: true }, extra);

  /** The lesson being written, at the learner's place in it: a step of a lesson still being written has no id, file or check yet. */
  const showDraft = (g: number, m: DraftMove): void => {
    if (!live(g) || !session) return;
    // On screen is read: the 30-minute rule sees the idea's material.
    const hint = m.shown ? { hint: deps.reads.show(session.idea, m.shown.ready) } : {};
    const opener = m.opener ? { guess: m.opener.guess, problem: m.opener.problem } : {};
    const d = m.step;
    const step: Step = d.kind === "writing" ? d : d.kind === "opener" ? { ...d, draft: true } : { ...d, id: null, file: null, ask: null, answered: [], more: 0, draft: true, owed: null };
    setStep(g, step, { lesson: m.job, writing: m.progress, ...hint, ...opener });
  };

  /** Draws a step through the lesson that reading said to take. */
  const go = async (g: number, m: Walk): Promise<void> => {
    switch (m.to) {
      case "card": return showCard(g, m);
      case "draft": return showDraft(g, m);
      case "explain": return toExplain(g);
      case "stay": return;
      default: {
        const never: never = m;
        return never;
      }
    }
  };

  /**
   * Explain it, with the idea's whole-idea typed question if it has one; the head if there is none. Before the first bank that
   * brings it is written, the wait for the questions, which the news of the bank turns into Explain it.
   */
  const toExplain = async (g: number): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !session) return;
    const typed = bankOf(r.view).filter(isTyped).filter((q) => q.type !== "transfer");
    const q = typed.find((x) => x.keyPoints.length > 1) ?? typed[0];
    if (!q && firstBankComing(session.idea)) return setStep(g, { kind: "writing", waiting: { for: "questions" }, read: [] }, { lesson: lessonStateOf(), writing: null });
    if (!q) return toHeadNow(g);
    // The bank wrote this prompt and its reference as one contract: keep them together so the answer is graded only on what was asked.
    const ask = await asking(r.state, session.idea, q, true);
    if (!live(g)) return;
    setStep(g, { kind: "explain", ask });
  };

  const beginLesson = async (g: number, release: () => void = () => undefined): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !session) return;
    const lesson = await lessonOf();
    if (!live(g) || !session) return;
    const idea = session.idea;
    const m = lessonReading.begin(idea, {
      kept: lesson && !lesson.stale ? lesson : null, job: lessonStateOf(), progress: r.view.progress,
      kind: r.view.kind, points: r.view.keyPoints.length, ready: r.learning.ready.some((x) => x.idea === idea),
    });
    if (m.to === "write") {
      if (m.show.to === "draft") showDraft(g, m.show);
      release();
      await deps.lessons.ensure(session.space, idea);
      return;
    }
    if (m.to === "settle") return settleReading(g, m.kept);
    const kept = m.kept;
    work!.lesson = kept;
    work!.recall = null;
    const lost = r.view.opened ? null : await keep(spaceOf()!.set(idea, { opened: true }));
    const problem = kept.opener.kind === "problem" ? kept.opener.text : null;
    const job = lessonStateOf();
    // Started while its first questions are still being written (prepared ahead): they are the learner's now.
    if (job?.step === "questions" && session) void deps.lessons.ensure(session.space, idea);
    const writing = lessonReading.progress(idea, job, kept);
    if (m.to === "card") {
      publish(g, { guess: await readGuess(deps.device, idea, kept.file), problem, writing });
      await showCard(g, m);
      if (lost) fail(g, lost);
      return;
    }
    shownCards(g, r);
    showOpener(g, kept, { lesson: job, guess: await readGuess(deps.device, idea, kept.file), problem, writing });
    if (lost) fail(g, lost);
    void settle();
  };

  /**
   * The lesson is kept while it was read as it was written: reading.ts says which cards count as read, whether it
   * was set out again, and where the learner goes on (never pulled back); here the reads and the guess are written.
   */
  let settling: Promise<void> = Promise.resolve();
  const settleReading = (g: number, lesson: LessonRead): Promise<void> => {
    const now = settleNow(g, lesson);
    // The failure is the caller's (`now` is returned to it); this only lets a waiting press go on after either end.
    settling = now.catch(() => undefined);
    return now;
  };
  const settleNow = async (g: number, lesson: LessonRead): Promise<void> => {
    if (!session || !work) return;
    const { idea, space } = session;
    const s = lessonReading.settle(idea, session.step, lesson);
    if (!s) return;
    const handle = spaceOf();
    const r = await read();
    if (!handle || !r || !live(g)) return;
    work.lesson = lesson;
    // The first write that fails is the one said; the rest are still tried (each card read is its own fact).
    let lost: unknown = r.view.opened ? null : await keep(handle.set(idea, { opened: true }));
    for (const i of s.read) lost ??= await keep(handle.set(idea, { progress: { lesson: lesson.file, card: lesson.cards[i]!.card } }));
    if (s.guess.trim() !== "") await writeGuess(deps.device, idea, lesson.file, s.guess, space);
    if (!live(g)) return;
    const job = lessonStateOf();
    publish(g, { guess: s.guess, problem: lesson.opener.kind === "problem" ? lesson.opener.text : null, writing: lessonReading.progress(idea, job, lesson), lesson: job });
    const m = s.owe((i) => checksOf(r.view, lesson.cards[i]!.card).length > 0);
    const notice = s.changed ? { notice: SET_OUT_AGAIN } : {};
    if (m.to === "stay") {
      publish(g, notice);
    } else if (m.to === "opener") {
      showOpener(g, m.kept, notice);
    } else {
      await go(g, m);
      publish(g, notice);
    }
    if (lost) fail(g, lost);
    void settle();
  };

  // ---- questions -------------------------------------------------------------------------------

  /** What practice.ts is told: the idea and the Space as they stand, what this session asked, and the sitting's ask. */
  const practiceAt = (r: NonNullable<Awaited<ReturnType<typeof read>>>): PracticeAt => ({ view: r.view, learning: r.learning, rules: deps.rules(), now: deps.now(), asked: work!.asked, sit: work!.sit });

  const askNext = async (g: number): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !session) return;
    const next = askOn(practiceAt(r));
    if (next.to === "nothing") {
      setStep(g, { kind: "practice", ask: null });
      return;
    }
    // Only when the bank is short (a key point, or the whole-idea question): at the cap nothing can be written, so no line promises more.
    if (next.again && !work!.toppedUp && bankShort(r.view, deps.now(), deps.rules())) {
      // Round the bank again: the rest of it is asked for now, once a round, and its new questions are taken as they land.
      work!.toppedUp = true;
      const space = session.space;
      const idea = session.idea;
      // The line "more are being written" holds until that upkeep is over, whatever came of it.
      const w = work!;
      const mine = {};
      w.topUp = mine;
      publish(g, { moreComing: true });
      void Promise.resolve()
        .then(() => deps.lessons.maintain(space, idea, true))
        // Asking for more questions is a courtesy of the round: the round goes on with the bank it has.
        .catch(() => undefined)
        .then(() => {
          if (work === w && w.topUp === mine) {
            w.topUp = null;
            publish(g, { moreComing: false });
          }
        });
    }
    const q = next.question;
    // Last in the round's order: the next time round, it comes after the others.
    work!.asked.delete(q.id);
    work!.asked.add(q.id);
    deps.reads.hide(session.idea);
    const ask = await asking(r.state, session.idea, q, false);
    if (!live(g)) return;
    setStep(g, { kind: "practice", ask });
  };

  /** Puts an Ask back into the step that holds it. */
  const withAsk = (ask: Ask): Step | null => {
    const step = session?.step;
    if (!step) return null;
    switch (step.kind) {
      case "card": return { ...step, ask };
      case "explain": return { ...step, ask };
      case "recall": return { ...step, ask };
      case "practice": return { ...step, ask };
      case "know": return { ...step, ask };
      default: return null;
    }
  };
  const stepAsk = (): Ask | null => {
    const step = session?.step;
    return step && "ask" in step ? step.ask : null;
  };
  /** Every question the page draws: the step's, the checks answered above it, and a past one looked at. */
  const screenAsks = (): Ask[] => {
    const step = session?.step;
    return [...(step && "ask" in step && step.ask ? [step.ask] : []), ...(step?.kind === "card" ? step.answered : []), ...(session?.look?.kind === "question" ? [session.look.again, session.look.answered].flatMap((a) => a ?? []) : [])];
  };
  /** The question looked at again: asked once more, or as it was answered. */
  const lookAsk = (): Ask | null => {
    const look = session?.look;
    return look?.kind === "question" ? (look.again ?? look.answered) : null;
  };
  /** The question on screen: the one looked at, while a past step is. */
  const askOf = (): Ask | null => (session?.look ? lookAsk() : stepAsk());
  const inLessonStep = (): boolean => session?.step.kind === "card" || session?.step.kind === "explain" || session?.step.kind === "recall";
  /** Changes the question on screen, if `t` is still its turn: `change` is given the Ask as it is now and returns it unchanged to change nothing. */
  const setAsk = (t: Ticket, change: (now: Ask) => Ask, where: Where = "step"): void => {
    const now = where === "look" ? lookAsk() : stepAsk();
    if (!t.live() || !now) return;
    const next = change(now);
    if (next === now) return;
    const look = session?.look;
    if (where === "look") {
      if (look?.kind === "question") emit({ look: look.again ? { ...look, again: next } : { ...look, answered: next } });
      return;
    }
    const step = withAsk(next);
    if (step) emit({ step });
  };

  /** The answer about to be given to the question on screen: what it is given on, taken now (see `Given`). */
  const given = (): Given | null => {
    const handle = spaceOf();
    if (!session || !work || !handle) return null;
    if (session.look) {
      // A past question asked again: practice, outside any run, and of the sitting it is in.
      const how: How = work.sitting ? { practice: "reAsk", via: "sitting", sitting: work.sitting } : { practice: "reAsk", via: "free" };
      return { space: session.space, idea: session.idea, handle, w: work, inLesson: false, explain: false, how, where: "look" };
    }
    const inLesson = inLessonStep();
    const { practice } = deviceReason(session.space, session.idea, inLesson);
    const reason = practice ? { practice } : {};
    const via = inLesson ? ("lesson" as const) : work.sitting ? ("sitting" as const) : ("free" as const);
    const how = work.run ? { ...reason, via: "knowIt" as const, sitting: work.run.id } : work.sitting ? { ...reason, via, sitting: work.sitting } : { ...reason, via };
    return { space: session.space, idea: session.idea, handle, w: work, inLesson, explain: session.step.kind === "explain", how, where: "step" };
  };

  /** Reads the idea an answer is given on and writes the answer, through `answers`, as one landing: null if the idea is gone. */
  const give = (on: Given, question: Question, given: AttemptAnswer, grades: Grade[], guessing: boolean): Promise<{ r: NonNullable<Awaited<ReturnType<typeof read>>>; done: Answered } | null> =>
    land(on.idea, (async () => {
      const r = await read(on);
      return r ? { r, done: await answer(on.handle, r.state, deps.rules(), deps.now(), on.idea, question, given, { ...on.how, guessing, grades }) } : null;
    })());

  /** The answer on screen's feedback, as the record has it now (the model's grade may have come since). */
  const feedbackOf = (view: IdeaView, ask: Ask, attempt: EventId) => feedback(view, ask.question, attempt, ask.sent, work?.lesson?.cards ?? []);

  /**
   * Whether an answer counts in the practice round's tally (`Work.round`: the misses in a row that offer the lesson again): only an
   * answer to the practice step's question. A question asked again is outside it, and so are a lesson's own questions (a card's
   * checks, Explain it, the recall) and a run of "I already know this".
   */
  const inRound = (on: Given): boolean => on.where === "step" && !on.inLesson && on.how.via !== "knowIt";

  /** After an answer: what it counted for, whether it used up today, and the next miss count (`missed` null: not known yet); shown only while its question is. */
  const settleAnswer = async (on: Given, t: Ticket, done: Answered, extra: Partial<Ask>, missed: boolean | null, question: Question): Promise<void> => {
    // A read that fails after the answer is written still shows it answered, from what was written: the question is claimed for
    // good by then, and the learner must have a way on (Next). Only "that's everything due today" needs the read.
    const r = await read(on).catch(() => null);
    if (inRound(on)) on.w.round = tally(on.w.round, missed === null ? null : !missed, deps.rules());
    if (inRound(on) && missed) on.w.lastMissed = question.keyPoints[0] ?? null;
    const standing = r?.learning.ideas.get(r.view.id);
    const thatsToday = done.counts === "cold" && standing?.countsToday === false && !on.inLesson && !on.w.sitting;
    setAsk(t, (now) => ({ ...now, ...extra, stage: "answered", attempt: done.attempt, counted: { counts: done.counts === "cold", why: done.why }, thatsToday }), on.where);
    void settle();
  };

  /**
   * The grade of an answer tallied as not known yet has landed (`view` is the record now): once it is read it counts toward the misses in a
   * row, from what the record settled on and not from what is on screen. Nothing while the model has still to read it.
   */
  const tallyLate = (w: Work, view: IdeaView, attempt: EventId): void => {
    const u = w.untallied.get(attempt);
    if (!u) return;
    const fb = feedback(view, u.question, attempt, u.sent, []);
    if (fb.pending || fb.word === null) return;
    tallyAs(w, attempt, fb.word !== "Incorrect");
  };

  /** An answer tallied as not known yet counts after all, `right` or a miss in the row, as if known then; once. */
  const tallyAs = (w: Work, attempt: EventId, right: boolean): void => {
    const u = w.untallied.get(attempt);
    if (!u) return;
    w.untallied.delete(attempt);
    w.round = markedLate(w.round, right, deps.rules());
    if (!right) w.lastMissed = u.question.keyPoints[0] ?? null;
  };

  /** The typed answer this device sent in practice and the learner left unmarked (no model could read it): marking goes on where it stopped. */
  const unmarkedAsk = (view: IdeaView, device: string): Ask | null => {
    const u = unmarked(view, device);
    if (!u) return null;
    const counted = { counts: u.counts === "cold", why: u.why };
    return { ...blank(u.question, { ...counted, again: null, minutes: null, inMinutes: null }, null, ""), stage: "marking", sent: u.sent, markPoints: markPointsOf(view, u.question), attempt: u.attempt, counted };
  };

  /** An answer's failure, said only while its question is on screen. */
  const failOn = (t: Ticket, e: unknown): void => {
    if (t.live()) emit({ error: learnerMessage(e) });
  };

  // ---- the intents ------------------------------------------------------------------------------

  const study: Study = {
    state: () => session,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },

    async open(space, idea) {
      await enter(space, idea, null);
    },

    async sit(space, idea, ask) {
      const g = await enter(space, idea, ask.sitting);
      if (g === null || !work || !live(g)) return;
      work.sit = ask;
      work.run = null;
      // Each of the sitting's questions is a walk of its own, even on the idea the last one asked about.
      work.trail = NO_TRAIL;
      if (session?.look) emit({ look: null });
      try {
        work.lesson ??= await lessonOf();
        await askNext(g);
      } catch (e) {
        fail(g, e);
      }
    },

    async sitLesson(space, idea, sitting) {
      const g = await enter(space, idea, sitting);
      if (g === null || !work || !live(g)) return;
      work.sit = null;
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
        c.w.lesson = lesson;
        const lost = r.view.opened ? null : await keep(spaceOf()!.set(c.s.idea, { opened: true }));
        await go(c.g, lessonReading.teaching(c.s.idea, lesson, missed));
        if (lost) fail(c.g, lost);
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
      await settling;
      const c = current();
      if (!c) return;
      try {
        await go(c.g, lessonReading.start(c.s.idea, atOf(c.s, c.w)));
      } catch (e) {
        fail(c.g, e);
      }
    },

    guess(text) {
      const lesson = work?.lesson;
      if (!session || !work || session.step.kind !== "opener") return;
      const g = work.gen;
      const idea = session.idea;
      // A lesson still being written has no file to keep the guess with: it is held until the lesson is kept.
      if (!lesson && lessonReading.guess(idea, text)) {
        publish(g, { guess: text });
        return;
      }
      if (!lesson) return;
      const space = session.space;
      drafts = drafts.then(() => writeGuess(deps.device, idea, lesson.file, text, space));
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
        void settle();
      } catch (e) {
        fail(c.g, e);
      }
    },

    async answerTap(options, guessing, reason) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "asking" || !isTap(ask.question)) return;
      const question = ask.question;
      // A choice that asks for a reason is answered with one: the pick is checked now, the reason is read by the grader.
      const said = question.reason !== undefined ? (reason ?? "").trim() : "";
      if (question.reason !== undefined && said === "") return;
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("asking", async (t) => {
        try {
          const result = checkTap(question, options);
          const given = await give(on, question, tapAnswer(options, said === "" ? undefined : said), [tapGrade(question, result)], guessing);
          if (!given) return;
          const { done } = given;
          t.wrote();
          // A reason is read by the grader, who may lower the pick: the round counts the answer when it is read, from what the record settles on.
          await settleAnswer(on, t, done, said === "" ? { tap: result } : { tap: result, sent: said, typed: [], pending: true, reading: true }, said === "" ? !result.right : null, question);
          if (said !== "" && inRound(on)) on.w.untallied.set(done.attempt, { question, sent: said });
          // Started after the screen shows the result, so a grader that gives up at once cannot be seen before it.
          if (said !== "") {
            void deps.grading.answered(on.space, done.attempt).then(async (graded) => {
              await redraw(done.attempt, false);
              // No model could read the reason: the pick stands, as the record has it for timing.
              if (!graded) tallyAs(on.w, done.attempt, result.right);
              // The answer is written; a grade that cannot be drawn in leaves the pick as it is (the next read draws it).
            }).catch(() => undefined);
          }
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    async answerFill(entries, guessing) {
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
          await settleAnswer(on, t, done, { fill: result }, !result.right, question);
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    async sendTyped(text, guessing) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "asking" || !isTyped(ask.question)) return;
      const question = ask.question;
      // The first guess goes to the grader beside an Explain it, as data; taken now, before Next forgets it.
      const guess = on.explain ? (session?.guess ?? "") : "";
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("asking", async (t) => {
        try {
          // The answer is written the moment it is sent, before its good answer is shown: leaving keeps it, and the question has been answered (a cold one cannot follow a look at the reference).
          const given = await give(on, question, { text }, [], guessing);
          if (!given) return;
          const { r, done } = given;
          t.wrote();
          if (on.where === "step") await clearDraft(deps.device, on.idea);
          // The state read before the write stands in if the read after it fails: the answer is written, so it must show.
          const after = (await read(on).catch(() => null)) ?? r;
          // An Explain it's words start the idea's note when it has none.
          if (on.explain && (await startNoteFrom(on.handle, on.idea, after.view.title, text).catch(() => false))) deps.noteStarted(on.space);
          const fb = feedback(after.view, question, done.attempt, text, on.w.lesson?.cards ?? []);
          // Answered at once: the learner's words beside a good answer, Next live, the marks drawn in as the model's grade lands.
          await settleAnswer(on, t, done, { sent: text, markPoints: markPointsOf(after.view, question), typed: fb.typed, pending: true, reading: true, summary: null, word: null }, null, question);
          if (inRound(on)) on.w.untallied.set(done.attempt, { question, sent: text });
          void deps.grading.answered(on.space, done.attempt, guess.trim() ? { guess } : undefined).then(async (graded) => {
            const now = await read(on).catch(() => null);
            const still = now ? feedback(now.view, question, done.attempt, text, on.w.lesson?.cards ?? []) : null;
            // No model could grade it now (none, or the call failed): the learner marks it, as long as it is still on screen.
            if (!graded && still?.pending) setAsk(t, (a) => (a.attempt === done.attempt && a.stage === "answered" ? { ...a, stage: "marking", reading: false } : a), on.where);
            else await redraw(done.attempt, false);
            // The answer is written; a grade that cannot be drawn in is drawn at the next read, and a grader that failed is the learner's marks.
          }).catch(() => undefined);
        } catch (e) {
          failOn(t, e);
        }
      });
    },

    draft(text) {
      const ask = askOf();
      if (!session || !ask || ask.stage !== "asking") return;
      // A question asked again keeps its words on screen only: the device's draft is the step's own question's.
      if (session.look) return setAsk(lookTurns.here(), (now) => ({ ...now, draft: text }), "look");
      const { idea, space } = session;
      drafts = drafts.then(() => writeDraft(deps.device, idea, ask.question.id, text, space));
      setAsk(turns.here(), (now) => ({ ...now, draft: text }));
    },

    async marked(grade) {
      const on = given();
      const ask = askOf();
      if (!on || !ask || ask.stage !== "marking" || ask.sent === null || !ask.attempt) return;
      const { question, sent, attempt } = ask;
      // Claimed before the first await: a second press while this one is under way does nothing.
      await turnsOf(on.where).answer("marking", async (t) => {
        try {
          await land(on.idea, on.handle.addGrade(attempt, grade));
          t.wrote();
          const after = await read(on);
          if (!after) return;
          const fb = feedback(after.view, question, attempt, sent, on.w.lesson?.cards ?? []);
          // The model could not read it just now: the learner's marks stand, and the next flush has it graded. The round
          // counts them now (it took the answer as not known yet when it was sent).
          tallyAs(on.w, attempt, fb.word !== "Incorrect");
          setAsk(t, (now) => ({ ...now, stage: "answered", typed: fb.typed, pending: fb.pending, reading: false, summary: fb.summary, word: fb.word }), on.where);
          void settle();
        } catch (e) {
          failOn(t, e);
        }
      });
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
      if (session?.notice === KNOW_IT_WAITS) {
        // A read that fails leaves the notice as it is; the next change of the record asks again.
        const r = await read().catch(() => null);
        if (live(c.g) && r && session?.notice === KNOW_IT_WAITS && knowRun(r.view, deps.rules(), deps.now()).to === "run") publish(c.g, { notice: KNOW_IT_READY });
      }
    },

    async retag() {
      const c = current();
      const ask = stepAsk();
      if (!c || !ask || ask.stage !== "asking") return;
      const t = turns.here();
      try {
        const r = await read();
        if (!r || !t.live()) return;
        const tag = tagOf(r.state, c.s.idea, ask.question, inLessonStep());
        // Answered while the tag was worked out: the tag it was answered with stays.
        setAsk(t, (now) => (now.stage !== "asking" || JSON.stringify(tag) === JSON.stringify(now.tag) ? now : { ...now, tag }));
      } catch {
        // A tag that cannot be worked out stays as it was; answering works it out again.
      }
    },

    async highlight(card, quote, note) {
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
        // The same words are already highlighted: with nothing new to write beside them, that highlight is the one.
        const had = ideaIn(await handle.state(), c.s.idea)?.highlights ?? [];
        const same = margin ? undefined : had.find((h) => h.card === card && h.lesson === file && h.quote === words);
        if (same) return same.id;
        const id = await handle.highlight({ idea: c.s.idea, lesson: file, card, quote: words, ...(margin ? { note: margin } : {}) });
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

    async dispute(point, attempt) {
      const c = current();
      const on = attempt ?? askOf()?.attempt;
      if (!c || !on) return;
      try {
        await dispute(spaceOf()!, on, point);
        publish(c.g, { notice: "Noted. We'll look at this again." });
        // The notice is already said; a redraw that fails leaves the answer as it was until the next grade.
        void redraw(on, null).catch(() => undefined);
        void settle();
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
        void settle();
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
      const k = session?.step.kind;
      // A wait that keeps what was read on screen (to look back at) is the idea's material too.
      const reading = session?.step.kind === "writing" && session.step.read.length > 0;
      if (session && (k === "opener" || k === "card" || k === "reading" || k === "explain" || reading)) deps.reads.show(session.idea, session.hint !== null);
      // The tag of a question on screen counts down, and says so when the window ends.
      void study.retag();
    },

    visit(key) {
      const c = current();
      const dot = c?.s.plan?.groups.flatMap((g) => g.dots).find((d) => d.key === key);
      if (!c || !dot?.visitable) return;
      if (dot.state === "here") return study.back();
      const look = lookAt(c.w.trail, key, shapeOf(c.s));
      if (!look) return;
      lookTurns.moved();
      emit({ look });
      // The answer as the record has it now: the model's grade may have come since it was on screen.
      const attempt = look.kind === "question" ? look.answered.attempt : null;
      // A look that cannot be refreshed shows the answer as it was kept on screen.
      if (attempt && look.kind === "question" && look.answered.typed) void redraw(attempt, null).catch(() => undefined);
    },

    back() {
      if (!session?.look) return;
      emit({ look: null });
    },

    move(dir) {
      const plan = session?.plan;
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
        const now = session?.look;
        if (!live(c.g) || now?.kind !== "question" || now.key !== look.key) return;
        lookTurns.moved();
        emit({ look: { ...now, again: ask } });
      } catch (e) {
        fail(c.g, e);
      }
    },

    async retry() {
      const c = current();
      if (!c) return;
      const { space, idea } = c.s;
      end();
      await study.open(space, idea);
    },
  };

  /** Ends the session on screen, at once. Its grading is asked for and not waited on: navigation never waits on a model. */
  function close(): void {
    const s = session;
    if (!s) return;
    const sitting = work?.sitting ?? null;
    end();
    for (const l of listeners) l();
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
    if (session && session.space === space && session.idea === idea && (work?.sitting ?? null) === sitting) return work!.gen;
    close();
    const g = ++gen;
    work = { gen: g, lesson: null, asked: new Set(), round: NEW_TALLY, run: null, sitting, sit: null, busy: false, starting: false, reporting: false, trail: NO_TRAIL, recall: null, lastMissed: null, toppedUp: false, topUp: null, untallied: new Map() };
    session = { space, idea, step: { kind: "head" }, lesson: null, writing: null, head: null, moreComing: false, next: null, notice: null, error: null, take: null, guess: "", problem: null, hint: null, rules: { selfMark: deps.rules().selfMark, answerMaxChars: deps.rules().answerMaxChars }, plan: null, where: null, look: null };
    for (const l of listeners) l();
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

  /** The card's next check, under it, the one answered kept above. */
  async function nextCheck(g: number, step: Extract<Step, { kind: "card" }>): Promise<void> {
    const r = await read();
    if (!live(g) || !r || !session || !step.id) return;
    const checks = checksOf(r.view, step.id).filter((q) => q.id !== step.ask?.question.id);
    if (!checks[0]) return go(g, lessonReading.next(session.idea, atOf(session, work!)));
    const ask = await asking(r.state, session.idea, checks[0], true);
    if (!live(g)) return;
    setStep(g, { ...step, answered: [...step.answered, step.ask!], ask, more: Math.max(0, checks.length - 1) });
  }

  /** After Explain it: the next quick question on a point it missed, or, with none left, the lesson's end. */
  async function recallNext(g: number): Promise<void> {
    const r = await read();
    const w = work;
    if (!live(g) || !r || !session || !w) return;
    const rc = w.recall;
    while (rc && rc.at < rc.points.length) {
      const point = rc.points[rc.at++]!;
      const q = recallQuestion(r.view, point, deps.now(), deps.rules(), [...w.asked, rc.explained]);
      if (!q) continue;
      w.asked.add(q.id);
      const ask = await asking(r.state, session.idea, q, true);
      if (!live(g)) return;
      setStep(g, { kind: "recall", ask, n: rc.at, of: rc.points.length });
      return;
    }
    w.recall = null;
    // What the head offers besides the way on, never in a sitting (its way on is the sitting's own).
    const head = headOf(r);
    setStep(g, { kind: "end", level: r.learning.ideas.get(r.view.id)?.level ?? "learning", next: nextTitle(r.state, r.learning, r.view.id), ...(w.sitting !== null ? { practise: false, readAgain: false } : { practise: head.practise, readAgain: head.readLesson }) });
    void settle();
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
    if (!live(g) || !r || !work?.run || !session) return;
    const step = session.step;
    if (step.kind !== "know") return;
    // Passed, still being read, or missed (the run's answers count as any others do, and the lesson opens at the first point missed).
    const end = runResult(r.view, r.learning, work.run.attempts);
    setStep(g, end.result === "missed" ? { ...step, result: "missed", missed: end.missed } : { ...step, result: end.result });
    void settle();
  }

  /** The answer on screen drawn again from the record (the model's grade may have come), if it is still `attempt` (a read that fails leaves it as it was: callers catch); `reading` says whether the grader is still on it (`null`: as the screen has it now, which a redraw that raced a later one must not undo). */
  async function redraw(attempt: EventId, reading: boolean | null): Promise<void> {
    const t = turns.here();
    const lt = lookTurns.here();
    const w = work;
    const r = await read();
    if (!r) return;
    // The grade of a typed answer of the round counts toward the misses in a row, whatever is on screen: the answer is the one
    // the session was given, not the question shown now. Only in the session that is still open (`w`, taken before the read).
    if (w && work === w) tallyLate(w, r.view, attempt);
    const again = (ask: Ask): Ask => {
      if (ask.attempt !== attempt || ask.stage !== "answered" || !ask.typed) return ask;
      const fb = feedbackOf(r.view, ask, attempt);
      return { ...ask, typed: fb.typed, pending: fb.pending, reading: (reading ?? ask.reading) && fb.pending, summary: fb.summary, word: fb.word };
    };
    // The step's question, and a past one on screen over it: either may be the answer the grade is for.
    setAsk(t, again, "step");
    setAsk(lt, again, "look");
  }

  // The model's grade arrives later and finds an answer on screen: it is drawn again from the record. A run in "reading" is judged again.
  deps.grading.subscribe(() => {
    const c = current();
    if (!c) return;
    void (async () => {
      if (c.s.step.kind === "know" && c.s.step.result === "reading") return finishRun(c.g);
      for (const ask of [stepAsk(), lookAsk()]) if (ask?.attempt && ask.stage === "answered" && ask.typed) await redraw(ask.attempt, null);
    })().catch(() => undefined); // a grade that cannot be drawn in is drawn at the next one
  });

  // The lesson being written moves on: reading says what becomes of the step on screen (a card waited for appears,
  // the one read stays); once it is kept, the reading is settled against it where the learner is. Never a jump.
  deps.lessons.subscribe(() => {
    const c = current();
    if (!c) return;
    const m = lessonReading.moved(c.s.idea, atOf(c.s, c.w));
    if (m.to === "settle") {
      void (async () => {
        const lesson = await lessonOf();
        if (lesson && !lesson.stale && live(c.g)) await settleReading(c.g, lesson);
      })().catch((e) => fail(c.g, e));
      return;
    }
    // The job is gone: stopped, or the idea was split into others. If the idea is gone with it, so is its reading.
    if (m.to === "gone") {
      void read().then((r) => {
        if (r || !live(c.g)) return;
        lessonReading.drop(c.s.idea);
        // A read that fails keeps the reading in memory for this session only: harmless.
      }).catch(() => undefined);
      return;
    }
    if (m.to === "draft") return showDraft(c.g, m);
    if (m.to !== "news") return;
    publish(c.g, { lesson: m.job, writing: m.progress });
    const step = c.s.step;
    // The first bank is in (or its job is over): the wait for it after the last card becomes Explain it, and the head offers Practice.
    if (firstBankComing(c.s.idea)) return;
    if (step.kind === "writing" && step.waiting.for === "questions" && c.w.lesson) void toExplain(c.g).catch((e) => fail(c.g, e));
    else if (step.kind === "head") {
      void read().then((r) => {
        if (r && live(c.g) && session?.step.kind === "head") publish(c.g, { head: headOf(r) });
        // The head as it was stays; its next draw works it out again.
      }).catch(() => undefined);
    }
  });

  return study;
}

/** The words for a tag, so every screen says one thing. */
export type { Tag as StudyTag };
