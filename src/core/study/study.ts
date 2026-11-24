/**
 * The study/ folder owns the learner's work on ideas as sessions the pages
 * draw: free study of one idea (this module), the lesson read while it is
 * written (draft), one answer's claim (answers), the lesson cache and when owed
 * lesson work is looked at (lessons, settling), the model's grading of typed
 * answers (grader) and sittings (sittings). What counts as learning is asked of
 * learning/; what a model is asked, of teaching/ and grading/.
 *
 * Free study of one idea: where it stands, the lesson, practice, and "I already
 * know this", as one session the idea page draws (`state()`) and drives with
 * intents. The page decides nothing: which step is next, which question, what
 * an answer counts for and what to say about it are all here.
 *
 * Hides: the walk (opener, cards each with their one tap, Explain it; or the
 * next question for the points that are ready; or a run of questions that
 * could make the idea Holding); how a question is chosen (the ready points
 * from `learningOf`, the forced typed answer, the transfer case at the long
 * revisit, then `nextQuestion` from the bank; "I already know this" with no
 * unseen case yet asks nothing and says so, while the rest of the bank is
 * written); the tag before an answer
 * (`claim`) and the claim in it (`answer`); that the lesson remembers its card
 * (`progress`, written as each card is shown) and the unsent draft is kept in
 * the device folder, and so is the learner's first guess at the opening problem (never graded, never in the record; given, it is shown back at once, and again beside the lesson after the last card); that the lesson's cards on screen are told to reads.ts (the 30-minute rule's one module); the two
 * misses in a row that end free study kindly; that an Explain it's words start
 * the idea's note when it has none; and how the model's late grade
 * reaches an answer already on screen. Nothing is computed here that a
 * learning/ module decides: levels, readiness, cold, marks and grading are
 * asked of them, and a grader failure is never the learner's wait.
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
 * - leaving an idea (`leave`) ends what was on screen, keeps the card and the
 *   draft, and asks for the grading of what waits;
 * - a sitting drives the session through `sit` (one question on chosen points)
 *   and `sitLesson` (an idea's lesson): the answers carry the sitting's id, no
 *   page-level stop or "that's what counts" speaks, and moving between ideas
 *   does not ask for grading (the sitting's close does).
 */
import { answer, claim } from "./answers";
import { clearDraft, dispute, readDraft, readGuess, report, writeDraft, writeGuess, type Objection } from "../grading";
import { quoted, succeeded } from "../learning/evidence";
import { newId, type CardId, type EventId, type IdeaId, type KeyPointId, type MustHaveId, type OptionId, type QuestionId, type SittingId, type SpaceId } from "../ids";
import { startNoteFrom } from "../notes/idea-note";
import { forward, readable, readSoFar, seen, settle as settleDraft, showing, startDraft, type Draft, type Place, type Waiting } from "./draft";
import { openerFor } from "../teaching";
import { learningOf, type SpaceLearning } from "../learning";
import { nextQuestion, type Choice } from "../learning/bank";
import type { ColdWhy } from "../learning/cold";
import { cleanNote } from "../record/note";
import { asked, type Offer } from "../learning/size";
import { overallWord, type OverallWord } from "../learning/marks";
import type { Rules } from "../learning/rules";
import { checkFill, fillAnswer, type FillResult } from "../learning/fill";
import { checkTap, layoutTap, tapAnswer, tapGrade, type TapLayout, type TapResult } from "../learning/taps";
import type { Lessons, LessonState } from "./lessons";
import type { Recent } from "../notes/reads";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord } from "../record/record";
import type { Hash } from "../record/sha256";
import type { IdeaView, KeyPointView, SpaceState } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { AttemptAnswer, FillQuestion, Grade, LessonRead, Mark, Opener, Question, TapQuestion, TypedQuestion } from "../types";

// ---- what the page draws ------------------------------------------------------------------

/** What "I already know this" says when the idea has no unseen case to ask yet. */
export const KNOW_IT_WAITS = "The new situation this asks about has not been written yet. It is asked for now; try again in a little while.";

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

/** One key point of a typed answer, as its feedback shows it. */
export interface PointResult {
  readonly id: KeyPointId;
  readonly text: string;
  readonly learner: Mark | null;
  /** The model's reading: its mark, the learner's words that earned it, what was missing and what to look at (`missing` reads an older `error` too). */
  readonly model: { readonly mark: Mark | "untested"; readonly quote?: string; readonly error?: string; readonly missing?: string; readonly tip?: string } | null;
  readonly quoteOk: boolean;
  readonly confirmed: boolean;
  readonly mark: Mark | null;
  readonly missed: string[];
  readonly reteach: string[];
}

/** A key point as self-marking draws it. */
export interface MarkPoint {
  readonly id: KeyPointId;
  readonly text: string;
  readonly mustHaves: { readonly id: MustHaveId; readonly text: string }[];
}

/** One question being asked, and, once it is answered, what came of it. */
export interface Ask {
  readonly question: Question;
  /** A tap question's layout, made once for this showing. */
  readonly layout: TapLayout | null;
  readonly tag: Tag;
  /** A typed question's unsent text. */
  readonly draft: string;
  /** "asking"; "marking" (typed, sent, the learner ticks what it said); "answered". */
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

/**
 * How a practice round ended, as the end-of-round card draws it. `fresh` is how many questions not yet asked this round the
 * bank holds now (it grows when the top-up lands, and the card is drawn again then); 0 means more are still being written.
 */
export interface RoundEnd {
  readonly answered: number;
  readonly right: number;
  readonly fresh: number;
  readonly next: { readonly idea: IdeaId; readonly title: string } | null;
}

export type Step =
  | { readonly kind: "head" }
  /**
   * The lesson is being written and the learner has reached the end of what is written: the wait for the opener,
   * for a card (0-based), or for the questions after the last card. Or it could not be written (`lesson.phase` is
   * "failed"): `read` is what the learner read of it, in order, kept on screen.
   */
  | { readonly kind: "writing"; readonly waiting: Waiting; readonly read: readonly string[] }
  /** `draft`: the opener of a lesson still being written; until it is `whole` its text may still grow, and nothing can be answered or passed. */
  | { readonly kind: "opener"; readonly opener: { readonly kind: Opener; readonly text: string }; readonly cards: number; readonly draft: boolean; readonly whole: boolean }
  /**
   * A card. `draft`: of a lesson still being written, so it has no id, no file and no check yet, and `of` is a guess
   * when `about`. `owed`: the card comes back after it was read while being written, for the quick check it did not
   * have then: "folded" when the learner read these very words (the page tucks the text away), "open" when the
   * lesson was set out again since.
   */
  | { readonly kind: "card"; readonly index: number; readonly of: number; readonly about: boolean; readonly text: string; readonly id: CardId | null; readonly file: Hash | null; readonly ask: Ask | null; readonly draft: boolean; readonly owed: "folded" | "open" | null; /** Where Next goes: the next card, an owed check, or the end of the cards (Explain it, or the wait for the questions). */ readonly then: "card" | "check" | "end" }
  /** The first guess was just given: it is shown back and the lesson waits for "Start the lesson". No model is asked. */
  | { readonly kind: "guessed"; readonly opener: string }
  /** After the last card, before Explain it: the guess beside the problem it was about, while the tutor comments (the page asks it; nothing here is graded or kept). */
  | { readonly kind: "compare"; readonly opener: string }
  | { readonly kind: "explain"; readonly ask: Ask }
  /** The lesson read through again, with no questions. */
  | { readonly kind: "reading"; readonly cards: readonly { readonly id: CardId; readonly text: string }[]; readonly file: Hash; readonly opener: string }
  /** `ask` is null when there is nothing to give; `done` then says the round has asked all it has (rather than that nothing is written or due yet). */
  | { readonly kind: "practice"; readonly ask: Ask | null; readonly done?: RoundEnd }
  /** "I already know this": a run of questions that could make the idea Holding. */
  | { readonly kind: "know"; readonly index: number; readonly of: number; readonly ask: Ask | null; readonly result: "passed" | "reading" | "missed" | null; /** For "missed": the first key point the run missed, where the lesson opens. */ readonly missed: KeyPointId | null }
  | { readonly kind: "stopped"; readonly next: { readonly idea: IdeaId; readonly title: string } | null };

/** What the head offers, decided here: the one action, what else is offered, and what the idea builds on that is not Learned yet. */
export interface Head {
  /** The one action: the lesson (not begun, or left halfway) or practice (the lesson is done). */
  readonly action: "start" | "continue" | "practice";
  /** Practice is offered too, beside a lesson that was left halfway. */
  readonly alsoPractice: boolean;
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
   * step ("card 3 of about 4", then "lesson complete, getting your questions ready"). Null otherwise.
   */
  readonly writing: { readonly cards: number; readonly of: number; readonly done: boolean } | null;
  readonly head: Head | null;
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
}

/** What a sitting asks of an idea: one question on these key points, with a reason it is practice if only this device knows one. */
export interface Sit {
  readonly sitting: SittingId;
  readonly points: readonly KeyPointId[];
  readonly practice?: "afterRefresher" | "reAsk";
}

export interface Study {
  state(): IdeaSession | null;
  subscribe(listener: () => void): () => void;
  /** An idea's page was opened. */
  open(space: SpaceId, idea: IdeaId): Promise<void>;
  /** The page was left (or the window is going). */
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
   * Reopening: shows the question the learner was left at, the same one and not a new one, with its unsent draft. Nothing is asked,
   * answered or written. A question that is gone or was answered leaves the idea at its head.
   */
  resume(question: QuestionId): Promise<void>;
  knowIt(): Promise<void>;
  /** From the opener on to the first card (from "guessed", the lesson itself). */
  startCards(): Promise<void>;
  /** The guess is given: it is shown back before the lesson starts. Nothing if there is no guess. */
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
  /** A typed answer is sent: the learner marks it next. */
  sendTyped(text: string, guessing: boolean): Promise<void>;
  /** The typed draft changed. */
  draft(text: string): void;
  /** The learner's marks are in. */
  marked(grade: Grade): Promise<void>;
  /** On to the next card, the next question, or the end of the lesson. */
  next(): Promise<void>;
  /** Back to the idea's head. */
  toHead(): Promise<void>;
  /** After a run that was not passed: the lesson, opened at the card that teaches the first key point it missed. */
  lessonAtMissed(): Promise<void>;
  /** "I did say that" on one key point. */
  dispute(point: KeyPointId): Promise<void>;
  /**
   * "This wasn't taught" or "Report an error": on the question on screen, the card, or the lesson as a whole, with what the learner said
   * (optional; one line of plain text, kept as data). A question reported as wrong is withdrawn and replaced; one that was not taught
   * stays and the lesson is written again to teach it; a card or the lesson is written again.
   */
  report(what: "notTaught" | "error", on: "question" | "card" | "lesson", note?: string): Promise<void>;
  /** "Too big" or "Too small": shows the split or the join that says so, for the learner to accept, or says in the page why there is none. Writes nothing itself. */
  size(size: "tooBig" | "tooSmall"): Promise<void>;
  /** Highlights a passage of the card on screen, with a margin note if the learner wrote one. Kept with the idea and the lesson it was made on. */
  highlight(card: CardId, quote: string, note?: string): Promise<void>;
  /** Takes a highlight (or margin note) off. */
  unhighlight(highlight: EventId): Promise<void>;
  /** After an error: begins the page again. */
  retry(): Promise<void>;
  /** A minute has passed: material on screen is still on screen (the rule's heartbeat), and the tag of the question being asked is worked out again. */
  beat(): void;
  /** What is read changed (a note opened or closed): the tag of the question being asked is worked out again. */
  retag(): Promise<void>;
  /** The record changed (the bank may have grown): an end-of-round card on screen is drawn again with what is left to ask. */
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
  lessons: Pick<Lessons, "ensure" | "regenerate" | "canRewrite" | "replaceQuestion" | "maintain" | "prepare" | "focus" | "lessonState" | "subscribe">;
  /** The proposal the learner reads before a split or a join is written (splits.ts). */
  splits: { propose(space: SpaceId, offer: Offer): Promise<void>; /** Whether a proposal is being worked out or written, which a second one must wait for. */ busy(): boolean };
  grading: { answered(space: SpaceId, attempt: EventId): Promise<void>; leftIdea(space: SpaceId): Promise<void>; subscribe(listener: () => void): () => void };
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

const MESSAGE = (e: unknown): string => (e instanceof Error ? e.message.replace(/^[A-Z_-]+: /, "") : String(e));
const ideaOf = (state: SpaceState, id: IdeaId): IdeaView | undefined => state.areas.flatMap((a) => a.ideas).find((i) => i.id === id);
const isTap = (q: Question): q is TapQuestion => q.form === "tap";
const isTyped = (q: Question): q is TypedQuestion => q.form === "typed";
const isFill = (q: Question): q is FillQuestion => q.form === "fill";
const learnerMark = (g: readonly Grade[], k: KeyPointId): Mark | null => {
  const mark = g.find((x) => x.by.kind === "learner")?.points[k]?.mark;
  return mark && mark !== "untested" ? mark : null;
};

/** The questions of an idea's bank, once each. */
const bankOf = (idea: IdeaView): Question[] => idea.keyPoints.flatMap((k) => k.bank).filter((q, i, all) => all.findIndex((o) => o.id === q.id) === i);

export function createStudy(deps: StudyDeps): Study {
  let session: IdeaSession | null = null;
  /** What the session holds that the page does not draw. */
  let work: {
    gen: number; lesson: LessonRead | null; asked: Set<QuestionId>; misses: number; tally: { answered: number; right: number }; run: { id: SittingId; questions: Question[]; attempts: EventId[] } | null; sitting: SittingId | null; sit: Sit | null;
  } | null = null;
  /**
   * Cards read while their lesson was being written that come back at the learner's next Next, by idea, in order:
   * for the quick check they did not have then, or because the lesson kept words them differently ("open"); and the
   * card to go on at after them. Kept across leaving the idea (only in memory, as the reading itself is), for the
   * lesson file it was worked out against.
   */
  const owing = new Map<IdeaId, { file: Hash; list: { index: number; folded: boolean }[]; after: number }>();
  const owedOf = (idea: IdeaId) => {
    const o = owing.get(idea);
    return o && work?.lesson?.file === o.file ? o : null;
  };
  /**
   * The lessons being read while they are written, by idea: where the learner is and what they have read (draft.ts),
   * and the guess at an opening problem, which has no lesson file to be kept with yet. Kept across leaving the idea,
   * so coming back goes on at the same card; ended when the lesson is kept and the reading is settled against it.
   * Only in memory, like the job writing the lesson: a quit before it is kept loses both, and writes no read for what was read.
   */
  const beingWritten = new Map<IdeaId, { draft: Draft; guess: string; opener: Opener; points: number; /** Some point of the idea is ready (a split part may carry evidence): the reading hint says so. */ ready: boolean }>();
  let gen = 0;
  let reporting = false;
  /** Draft writes go one after another, so an older text cannot land last. */
  let drafts: Promise<void> = Promise.resolve();
  /** An intent that moves the page on is ignored while one is under way: a double press is one press. */
  let busy = false;
  const once = async (run: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await run();
    } finally {
      busy = false;
    }
  };
  const listeners = new Set<() => void>();

  const publish = (change: Partial<IdeaSession>): void => {
    if (!session) return;
    session = { ...session, ...change };
    for (const l of listeners) l();
  };
  const spaceOf = (): SpaceHandle | null => (session ? (deps.record()?.space(session.space) ?? null) : null);
  const current = (): { s: IdeaSession; w: NonNullable<typeof work>; g: number } | null => (session && work ? { s: session, w: work, g: work.gen } : null);
  /** True while the idea the work began for is still the one open. */
  const live = (g: number): boolean => work !== null && work.gen === g;

  // ---- seams: what other modules say, adapted in one place --------------------------------------

  /** Seam (levels, schedule): the Space as it stands now. */
  const read = async (): Promise<{ state: SpaceState; learning: SpaceLearning; view: IdeaView } | null> => {
    const handle = spaceOf();
    if (!handle || !session) return null;
    const state = await handle.state();
    const view = ideaOf(state, session.idea);
    return view ? { state, learning: learningOf(state, deps.rules(), deps.now()), view } : null;
  };

  /** Seam (reads): the one place the device's own reason for practice is worked out, for the tag and for the claim written. */
  const deviceReason = (space: SpaceId, idea: IdeaId, inLesson: boolean): { practice: "inLesson" | "notesOpen" | "afterRefresher" | "reAsk" | undefined; until: number | null; minutes: number | null } => {
    if (inLesson) return { practice: "inLesson", until: null, minutes: null };
    // A sitting's own reason (a reminder just given, a re-ask) comes before what was read.
    if (work?.sit?.practice) return { practice: work.sit.practice, until: null, minutes: null };
    const recent = deps.reads.recent(space, idea);
    if (!recent) return { practice: undefined, until: null, minutes: null };
    return { practice: "notesOpen", until: recent.until, minutes: Math.floor((deps.now() - recent.at) / 60_000) };
  };

  /** Seam (cold): what an answer to `question` would count for now. */
  const tagOf = (state: SpaceState, idea: IdeaId, question: Question, inLesson: boolean): Tag => {
    const d = deviceReason(session!.space, idea, inLesson);
    const c = claim(state, deps.rules(), deps.now(), idea, question, d.practice ? { practice: d.practice } : {});
    return { counts: c.counts === "cold", why: c.why, again: c.why === "notesOpen" ? d.until : c.again, minutes: c.why === "notesOpen" ? d.minutes : null, inMinutes: c.why === "notesOpen" && d.until !== null ? Math.max(1, Math.ceil((d.until - deps.now()) / 60_000)) : null };
  };

  const nextTitle = (state: SpaceState, learning: SpaceLearning, idea: IdeaId): IdeaSession["next"] => {
    const next = learning.nextNew && learning.nextNew !== idea ? ideaOf(state, learning.nextNew) : undefined;
    return next ? { idea: next.id, title: next.title } : null;
  };

  const blank = (question: Question, tag: Tag, layout: TapLayout | null, draft: string): Ask => ({
    question, layout, tag, draft, stage: "asking", sent: null, markPoints: [], tap: null, fill: null, typed: null, attempt: null, counted: null, thatsToday: false, pending: false, reading: false, summary: null, word: null,
  });

  /** A question put to the learner: laid out once, with its tag and, for a typed one, the draft kept for it. */
  const asking = async (state: SpaceState, idea: IdeaId, question: Question, inLesson: boolean): Promise<Ask> => {
    const tag = tagOf(state, idea, question, inLesson);
    if (isTap(question)) return blank(question, tag, layoutTap(question, deps.random), "");
    if (isFill(question)) return blank(question, tag, null, "");
    return blank(question, tag, null, await readDraft(deps.device, idea, question.id));
  };

  /** The idea's lesson cards are on screen: the rule's source is told, and the opening line (or its icon) is shown if some point of the idea is ready. */
  const shownCards = (r: NonNullable<Awaited<ReturnType<typeof read>>>): void => {
    const ready = r.learning.ready.some((x) => x.idea === r.view.id);
    publish({ hint: deps.reads.show(r.view.id, ready) });
  };

  const setStep = (step: Step, extra: Partial<IdeaSession> = {}): void => publish({ step, notice: null, error: null, ...extra });

  const fail = (g: number, e: unknown): void => {
    if (live(g)) publish({ error: MESSAGE(e) });
  };

  const settle = async (): Promise<void> => {
    await deps.changed().catch(() => undefined);
  };

  // ---- the head ---------------------------------------------------------------------------------

  const lessonStateOf = () => (session ? deps.lessons.lessonState(session.idea) : null);

  /** Where the lesson stands as the record has it: the lesson to show, if there is one for this idea. */
  const lessonOf = async (): Promise<LessonRead | null> => {
    const handle = spaceOf();
    if (!handle || !session) return null;
    return handle.lesson(session.idea).catch(() => null);
  };

  /** The head's one action (Start, Continue or Practice) and what is offered besides. */
  const headOf = (r: NonNullable<Awaited<ReturnType<typeof read>>>): Head => {
    const standing = r.learning.ideas.get(r.view.id);
    const hasBank = r.view.keyPoints.some((k) => k.bank.length > 0);
    const readSome = r.view.lesson ? r.view.cardReads.some((c) => c.lesson === r.view.lesson!.file) : false;
    const lessonFirst = !readSome || !!standing?.lesson || !hasBank;
    const level = standing?.level ?? "new";
    const titles = new Map(r.state.areas.flatMap((a) => a.ideas).map((i) => [i.id, i.title] as const));
    const buildsOn = r.view.buildsOn.filter((b) => ["new", "learning"].includes(r.learning.ideas.get(b)?.level ?? "new")).flatMap((b) => titles.get(b) ?? []);
    const reading = beingWritten.get(r.view.id);
    if (reading && reading.draft.place.at !== "opener") return { action: "continue", alsoPractice: false, readLesson: false, knowIt: false, buildsOn };
    return { action: lessonFirst ? (readSome ? "continue" : "start") : "practice", alsoPractice: lessonFirst && hasBank && readSome, readLesson: readSome, knowIt: hasBank && (level === "new" || level === "learning"), buildsOn };
  };

  const toHeadNow = async (g: number, extra: Partial<IdeaSession> = {}): Promise<void> => {
    const r = await read();
    if (!live(g)) return;
    publish({ step: { kind: "head" }, lesson: lessonStateOf(), head: r ? headOf(r) : null, next: r ? nextTitle(r.state, r.learning, session!.idea) : null, take: r?.view.take ?? null, notice: null, error: null, ...extra });
  };

  // ---- lessons ----------------------------------------------------------------------------------

  /** The card the lesson was left at, or the first. */
  const cardIndex = (view: IdeaView, lesson: LessonRead): number => {
    const at = view.progress && view.progress.lesson === lesson.file ? lesson.cards.findIndex((c) => c.card === view.progress!.card) : -1;
    return Math.max(0, at);
  };

  /** A card's quick check, if it has one the learner has not answered. */
  const checkOf = (view: IdeaView, card: CardId): TapQuestion | null => {
    const q = bankOf(view).find((b) => b.card === card && isTap(b));
    const answered = q ? view.keyPoints.some((k) => k.evidence.some((a) => a.question === q.id && !a.cancelled)) : false;
    return q && !answered && isTap(q) ? q : null;
  };

  /**
   * A card of the lesson, with its quick check. `owed`: shown again for the check it did not have when it was read
   * as it was written; folded, it was read in these words and counted then, so showing it again counts nothing more.
   * `check: false`: the card stays as it is on screen and its check is owed (the lesson came in under the learner).
   */
  const showCard = async (g: number, index: number, how: { owed?: { folded: boolean }; check?: boolean } = {}): Promise<void> => {
    const w = work;
    const r = await read();
    if (!w || !live(g) || !r || !session) return;
    const lesson = w.lesson;
    const card = lesson?.cards[index];
    if (!lesson || !card) return;
    const handle = spaceOf()!;
    // A card shown is a card read: the lesson remembers it, and the notes rule sees it on screen.
    if (!how.owed?.folded) await handle.set(session.idea, { progress: { lesson: lesson.file, card: card.card } }).catch(() => undefined);
    shownCards(r);
    const q = how.check === false ? null : checkOf(r.view, card.card);
    const ask = q ? await asking(r.state, session.idea, q, true) : null;
    if (!live(g)) return;
    const owed = how.owed ? (how.owed.folded ? "folded" : "open") : null;
    const o = owedOf(session.idea);
    const to = owed !== null ? (o?.after ?? index + 1) : index + 1;
    const then = o && o.list.length > 0 ? "check" : to < lesson.cards.length ? "card" : "end";
    setStep({ kind: "card", index, of: lesson.cards.length, about: false, text: card.text, id: card.card, file: lesson.file, ask, draft: false, owed, then });
    void settle();
  };

  /** Explain it, with the idea's whole-idea typed question if it has one; the head if there is none. */
  const toExplain = async (g: number): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !session) return;
    const typed = bankOf(r.view).filter((q) => isTyped(q) && q.type !== "transfer");
    const q = typed.find((x) => x.keyPoints.length > 1) ?? typed[0];
    if (!q) return toHeadNow(g);
    const ask = await asking(r.state, session.idea, q, true);
    if (!live(g)) return;
    setStep({ kind: "explain", ask });
  };

  const beginLesson = async (g: number): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !session) return;
    const lesson = await lessonOf();
    if (!live(g) || !session) return;
    if (!lesson || lesson.stale) {
      // None yet for this idea (or only the one it was split from): it is written, and read as it comes, from where the learner was.
      const idea = session.idea;
      const had = beingWritten.get(idea);
      // After a failure the lesson is written afresh, its opening problem perhaps another: the reading and the guess start again.
      const fresh = !had || lessonStateOf()?.phase === "failed";
      const ready = r.learning.ready.some((x) => x.idea === idea);
      beingWritten.set(idea, fresh ? { draft: startDraft(), guess: "", opener: openerFor(r.view.kind), points: r.view.keyPoints.length, ready } : { ...had, ready });
      showDraft(g);
      await deps.lessons.ensure(session.space, idea);
      return;
    }
    // It was written while the learner was away from it: what they read then is settled first.
    if (beingWritten.has(session.idea)) return settleReading(g, lesson);
    work!.lesson = lesson;
    if (!r.view.opened) await spaceOf()!.set(session.idea, { opened: true }).catch(() => undefined);
    const started = r.view.progress !== null && r.view.progress.lesson === lesson.file;
    if (started) {
      publish({ guess: await readGuess(deps.device, session.idea, lesson.file), problem: lesson.opener.kind === "problem" ? lesson.opener.text : null });
      return showCard(g, cardIndex(r.view, lesson));
    }
    shownCards(r);
    setStep({ kind: "opener", opener: lesson.opener, cards: lesson.cards.length, draft: false, whole: true }, { lesson: lessonStateOf(), guess: await readGuess(deps.device, session.idea, lesson.file), problem: lesson.opener.kind === "problem" ? lesson.opener.text : null });
    void settle();
  };

  // ---- the lesson read while it is written --------------------------------------------------------

  /** The lesson being written, as far as it may be read now. */
  const readableOf = (d: { opener: Opener; points: number }) => readable(lessonStateOf(), d.opener, d.points);

  /** How far the lesson on screen has got, while it is read as it is written. */
  const writingOf = (): IdeaSession["writing"] => {
    const d = session ? beingWritten.get(session.idea) : undefined;
    if (!d || lessonStateOf()?.phase !== "writing") return null;
    const r = readableOf(d);
    return { cards: r.cards.length, of: r.of, done: r.done };
  };

  /** Whether the step on screen is the lesson being read as it is written (so news of the writing moves it). */
  const onDraft = (step: Step): boolean => step.kind === "writing" || ((step.kind === "opener" || step.kind === "card") && step.draft);

  /** The learner's place in the lesson being written, drawn: the opener, a whole card, or the wait for what comes next. */
  const showDraft = (g: number): void => {
    if (!live(g) || !session) return;
    const idea = session.idea;
    const d = beingWritten.get(idea);
    if (!d) return;
    const state = lessonStateOf();
    // Kept: the reading is settled against it next, from where the learner is now.
    if (state?.phase === "ready") return;
    const extra = { lesson: state, writing: writingOf() };
    if (state?.phase === "failed") {
      setStep({ kind: "writing", waiting: showingWait(d.draft), read: readSoFar(d.draft) }, extra);
      return;
    }
    const r = readableOf(d);
    const s = showing(d.draft, r);
    d.draft = seen(d.draft, s);
    if (s.kind === "waiting") {
      setStep({ kind: "writing", waiting: s.waiting, read: readSoFar(d.draft) }, extra);
      return;
    }
    // On screen is read: the 30-minute rule sees the idea's material.
    const hint = deps.reads.show(idea, d.ready);
    if (s.kind === "opener") {
      setStep({ kind: "opener", opener: s.opener, cards: r.of, draft: true, whole: r.openerWhole }, { ...extra, hint, guess: d.guess, problem: s.opener.kind === "problem" ? s.opener.text : null });
      return;
    }
    setStep({ kind: "card", index: s.index, of: r.of, about: !r.done, text: s.text, id: null, file: null, ask: null, draft: true, owed: null, then: s.index + 1 < r.of || !r.done ? "card" : "end" }, { ...extra, hint });
  };
  const showingWait = (draft: Draft): Waiting => {
    const p: Place = draft.place;
    return p.at === "opener" ? { for: "opener" } : p.at === "card" ? { for: "card", index: p.index } : { for: "questions" };
  };

  /** On from the learner's place in the lesson being written. */
  const draftForward = (g: number): void => {
    const d = session ? beingWritten.get(session.idea) : undefined;
    // Only while it is being written: once kept (or failed), the settle (or the failure) says where the learner is.
    if (!d || lessonStateOf()?.phase !== "writing") return;
    d.draft = forward(d.draft, readableOf(d));
    showDraft(g);
  };

  /**
   * The lesson is kept: what was read as it was written is settled against it (draft.ts says which cards count as
   * read and whether it was set out again), the guess is kept with it, and the learner goes on from where they are,
   * never pulled back: the card on screen stays, and the checks of the cards read without one come at the next Next.
   */
  const settleReading = async (g: number, lesson: LessonRead): Promise<void> => {
    if (!session || !work) return;
    const { idea, space } = session;
    const d = beingWritten.get(idea);
    if (!d) return;
    beingWritten.delete(idea);
    const step = session.step;
    const done = settleDraft(d.draft, { opener: lesson.opener.text, cards: lesson.cards.map((c) => c.text) });
    const handle = spaceOf();
    const r = await read();
    if (!handle || !r || !live(g)) return;
    work.lesson = lesson;
    if (!r.view.opened) await handle.set(idea, { opened: true }).catch(() => undefined);
    // Each card read in these very words counts as read, in the order read; the card the learner is on is written last, as where the lesson was left.
    const here = done.place.at === "card" ? done.place.index : null;
    for (const i of done.read) if (i !== here) await handle.set(idea, { progress: { lesson: lesson.file, card: lesson.cards[i]!.card } }).catch(() => undefined);
    if (d.guess.trim() !== "") await writeGuess(deps.device, idea, lesson.file, d.guess, space);
    if (!live(g)) return;
    publish({ guess: d.guess, problem: lesson.opener.kind === "problem" ? lesson.opener.text : null, writing: null, lesson: lessonStateOf() });
    // On screen still: the card they are reading keeps its place (in its kept words) and owes its check, like those before it.
    const reading = step.kind === "card" && step.draft && step.index === here;
    const behind = done.passed.filter((i) => (here === null ? true : reading ? i <= here : i < here));
    // A card read in other words comes back open, check or not, so the kept words are read; one read as kept comes back folded for its check.
    const list = behind.flatMap((i) => {
      const asKept = done.read.includes(i) || (reading && i === here);
      if (!asKept) return [{ index: i, folded: false }];
      return checkOf(r.view, lesson.cards[i]!.card) ? [{ index: i, folded: true }] : [];
    });
    if (list.length > 0) owing.set(idea, { file: lesson.file, list, after: here === null ? lesson.cards.length : here + 1 });
    else owing.delete(idea);
    const notice = done.changed ? { notice: SET_OUT_AGAIN } : {};
    if (step.kind === "guessed") {
      publish(notice);
      void settle();
      return;
    }
    if (done.place.at === "opener") {
      setStep({ kind: "opener", opener: lesson.opener, cards: lesson.cards.length, draft: false, whole: true }, notice);
    } else if (here !== null) {
      await showCard(g, here, reading ? { check: false } : {});
      if (live(g)) publish(notice);
    } else {
      await afterCards(g);
      if (live(g)) publish(notice);
    }
    void settle();
  };

  /** Past the last card: the checks still owed, then the guess beside the lesson (if one was given), then Explain it. */
  const afterCards = async (g: number): Promise<void> => {
    const owed = session ? owedOf(session.idea)?.list.shift() : undefined;
    if (owed) return showCard(g, owed.index, { owed: { folded: owed.folded } });
    if (session) owing.delete(session.idea);
    const opener = work?.lesson?.opener.text;
    if (session && session.guess.trim() !== "" && opener !== undefined) return setStep({ kind: "compare", opener });
    return toExplain(g);
  };

  // ---- questions -------------------------------------------------------------------------------

  /** The points to ask about now: this idea's ready points, most at risk first, else every point. */
  const pointsToAsk = (r: NonNullable<Awaited<ReturnType<typeof read>>>): { points: KeyPointId[]; choice: Choice } => {
    const standing = r.learning.ideas.get(r.view.id);
    const ready = r.learning.ready.filter((x) => x.idea === r.view.id).map((x) => x.point);
    // A sitting names the points; free study asks the ready ones, else all.
    const points = work?.sit ? [...work.sit.points] : ready.length > 0 ? ready : r.view.keyPoints.map((k) => k.id);
    // The most at risk point decides (`ready` is in that order): its forced typed answer, or the transfer case its idea is owed.
    const first = standing?.points.find((p) => p.id === points[0]);
    const choice: { typed?: boolean; transfer?: boolean } = {};
    const isReady = points[0] !== undefined && ready.includes(points[0]);
    if (isReady && first?.needsTyped) choice.typed = true;
    if (isReady && first?.needsTransfer) choice.transfer = true;
    return { points, choice };
  };

  const chooseQuestion = (r: NonNullable<Awaited<ReturnType<typeof read>>>): Question | null => {
    const w = work!;
    const { points, choice } = pointsToAsk(r);
    const rules = deps.rules();
    const now = deps.now();
    const exclude = [...w.asked];
    // Asked again: in a new form, so not the question the point was last answered with.
    if (w.sit?.practice === "reAsk") {
      const last = r.view.keyPoints.find((k) => k.id === points[0])?.evidence.filter((a) => !a.cancelled).at(-1);
      if (last) exclude.push(last.question);
    }
    // Never a question this round already asked: when the bank is used up the round ends (the top-up is written in the background).
    return nextQuestion(r.view, points, now, rules, { ...choice, exclude });
  };

  /** How a round that has asked all it can stands now: what it did, what is left to ask, and where to go on. */
  const roundEnd = (r: NonNullable<Awaited<ReturnType<typeof read>>>): RoundEnd => {
    const w = work!;
    const { points, choice } = pointsToAsk(r);
    const exclude = [...w.asked];
    let fresh = 0;
    for (let q = nextQuestion(r.view, points, deps.now(), deps.rules(), { ...choice, exclude }); q; q = nextQuestion(r.view, points, deps.now(), deps.rules(), { ...choice, exclude })) {
      exclude.push(q.id);
      fresh++;
    }
    return { answered: w.tally.answered, right: w.tally.right, fresh, next: nextTitle(r.state, r.learning, r.view.id) };
  };

  /** The bank may have grown while the end-of-round card is up: draw it again, so "Keep practising" opens the moment there is more. */
  const refreshRoundEnd = async (g: number): Promise<void> => {
    const step = session?.step;
    if (step?.kind !== "practice" || !step.done) return;
    const r = await read();
    if (!live(g) || !r || session?.step !== step) return;
    const done = roundEnd(r);
    if (done.fresh !== step.done.fresh) setStep({ kind: "practice", ask: null, done });
  };

  const askNext = async (g: number): Promise<void> => {
    const r = await read();
    if (!live(g) || !r || !session) return;
    const q = chooseQuestion(r);
    if (!q) {
      if (work!.asked.size === 0) {
        setStep({ kind: "practice", ask: null });
        return;
      }
      setStep({ kind: "practice", ask: null, done: roundEnd(r) });
      // The rest of the bank is asked for now: the card says so, and opens when it lands.
      const space = session.space;
      const idea = session.idea;
      void Promise.resolve().then(() => deps.lessons.maintain(space, idea, true)).catch(() => undefined);
      return;
    }
    work!.asked.add(q.id);
    deps.reads.hide(session.idea);
    const ask = await asking(r.state, session.idea, q, false);
    if (!live(g)) return;
    setStep({ kind: "practice", ask });
  };

  /** Puts an Ask back into the step that holds it. */
  const withAsk = (ask: Ask): Step | null => {
    const step = session?.step;
    if (!step) return null;
    switch (step.kind) {
      case "card": return { ...step, ask };
      case "explain": return { ...step, ask };
      case "practice": return { ...step, ask };
      case "know": return { ...step, ask };
      default: return null;
    }
  };
  const askOf = (): Ask | null => {
    const step = session?.step;
    return step && "ask" in step ? step.ask : null;
  };
  const inLessonStep = (): boolean => session?.step.kind === "card" || session?.step.kind === "explain";
  const setAsk = (ask: Ask): void => {
    const step = withAsk(ask);
    if (step) publish({ step });
  };

  /** Writes an answer: through `answers`, with the practice reason only this device knows. */
  const write = async (r: NonNullable<Awaited<ReturnType<typeof read>>>, ask: Ask, given: AttemptAnswer, grades: Grade[], guessing: boolean): Promise<{ attempt: EventId; counts: "cold" | "practice"; why: ColdWhy | null }> => {
    const s = session!;
    const lesson = inLessonStep();
    const { practice } = deviceReason(s.space, s.idea, lesson);
    const via = work?.run ? ("knowIt" as const) : lesson ? ("lesson" as const) : work?.sitting ? ("sitting" as const) : ("free" as const);
    const base = { guessing, ...(practice ? { practice } : {}), grades };
    const options = via === "knowIt" ? { ...base, via, sitting: work!.run!.id } : work?.sitting ? { ...base, via, sitting: work.sitting } : { ...base, via };
    return answer(spaceOf()!, r.state, deps.rules(), deps.now(), s.idea, ask.question, given, options);
  };

  /** The key points of a typed question, as self-marking draws them. */
  const markPointsOf = (view: IdeaView, question: Question): MarkPoint[] => view.keyPoints.filter((k) => question.keyPoints.includes(k.id)).map((k) => ({ id: k.id, text: k.text, mustHaves: k.mustHaves }));

  /** A typed answer this device sent and has not yet marked (the learner left before ticking): marking goes on where it stopped. */
  const unmarked = (view: IdeaView, device: string): Ask | null => {
    for (const k of view.keyPoints)
      for (const e of [...k.evidence].reverse()) {
        if (e.form !== "typed" || e.dev !== device || e.cancelled || !("text" in e.answer) || e.grades.some((g) => g.by.kind === "learner")) continue;
        const q = k.bank.find((b) => b.id === e.question);
        if (!q || !isTyped(q)) continue;
        return { ...blank(q, { counts: e.counts === "cold", why: e.why, again: null, minutes: null, inMinutes: null }, null, ""), stage: "marking", sent: e.answer.text, markPoints: markPointsOf(view, q), attempt: e.id, counted: { counts: e.counts === "cold", why: e.why } };
      }
    return null;
  };

  /** The typed answer's feedback, as the record has it now (the model's grade may have come since). */
  const feedbackOf = (view: IdeaView, ask: Ask, attempt: EventId): { typed: PointResult[]; pending: boolean; summary: string | null; word: OverallWord | null } => {
    const lesson = work?.lesson ?? null;
    const typed: PointResult[] = [];
    let pending = false;
    let summary: string | null = null;
    for (const k of view.keyPoints) {
      if (!ask.question.keyPoints.includes(k.id)) continue;
      const e = k.evidence.find((a) => a.id === attempt);
      if (!e) continue;
      const learner = learnerMark(e.grades, k.id);
      const modelGrade = e.grades.find((x) => x.by.kind === "model");
      const m = modelGrade?.points[k.id];
      summary ??= modelGrade?.summary ?? null;
      const model = m ? { mark: m.mark, ...(m.quote ? { quote: m.quote } : {}), ...(m.error ? { error: m.error } : {}), ...(m.missing ? { missing: m.missing } : {}), ...(m.tip ? { tip: m.tip } : {}) } : null;
      // A reason given with a pick is read by the grader though code has settled the pick.
      if (e.outcome?.pending || ("reason" in e.answer && !!e.answer.reason && !modelGrade)) pending = true;
      const given = ask.sent ?? "";
      const ticked = new Set(e.grades.find((x) => x.by.kind === "learner")?.points[k.id]?.ticked ?? []);
      typed.push({
        id: k.id, text: k.text, learner, model,
        quoteOk: !!model?.quote && quoted(given, model.quote),
        confirmed: e.outcome?.confirmed ?? false,
        mark: e.outcome?.mark ?? learner,
        missed: k.mustHaves.filter((h) => !ticked.has(h.id)).map((h) => h.text),
        reteach: (lesson?.cards ?? []).filter((c) => c.keyPoints.includes(k.id)).map((c) => c.text),
      });
    }
    return { typed, pending, summary, word: overallWord(typed.map((p) => p.mark ?? p.learner ?? "untested")) };
  };

  /** After an answer: what it counted for, whether it used up today, and the next miss count. */
  const settleAnswer = async (g: number, ask: Ask, done: Awaited<ReturnType<typeof write>>, extra: Partial<Ask>, missed: boolean): Promise<void> => {
    const r = await read();
    if (!live(g) || !r) return;
    work!.misses = missed ? work!.misses + 1 : 0;
    work!.tally.answered++;
    if (!missed) work!.tally.right++;
    const standing = r.learning.ideas.get(r.view.id);
    const thatsToday = done.counts === "cold" && standing?.countsToday === false && !inLessonStep() && !work!.sitting;
    setAsk({ ...ask, ...extra, stage: "answered", attempt: done.attempt, counted: { counts: done.counts === "cold", why: done.why }, thatsToday });
    void settle();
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
      if (g === null || !work) return;
      work.sit = ask;
      work.run = null;
      try {
        work.lesson ??= await lessonOf();
        await askNext(g);
      } catch (e) {
        fail(g, e);
      }
    },

    async sitLesson(space, idea, sitting) {
      const g = await enter(space, idea, sitting);
      if (g === null || !work) return;
      work.sit = null;
      await study.continueLesson();
    },

    async leave() {
      const s = session;
      if (!s) return;
      const sitting = work?.sitting ?? null;
      session = null;
      work = null;
      for (const l of listeners) l();
      deps.lessons.focus(null);
      deps.reads.hide(s.idea);
      // A sitting's answers are read when it closes, in batches, not each time it moves to another idea.
      if (sitting === null) await deps.grading.leftIdea(s.space);
    },

    async continueLesson() {
      const c = current();
      if (!c) return;
      try {
        c.w.run = null;
        await beginLesson(c.g);
      } catch (e) {
        fail(c.g, e);
      }
    },

    async readLesson() {
      const c = current();
      if (!c) return;
      try {
        const lesson = await lessonOf();
        if (!live(c.g) || !lesson) return;
        c.w.lesson = lesson;
        const r = await read();
        if (!live(c.g)) return;
        if (r) shownCards(r);
        setStep({ kind: "reading", opener: lesson.opener.text, file: lesson.file, cards: lesson.cards.map((x) => ({ id: x.card, text: x.text })) });
      } catch (e) {
        fail(c.g, e);
      }
    },

    async practice() {
      const c = current();
      if (!c) return;
      try {
        c.w.run = null;
        c.w.misses = 0;
        c.w.tally = { answered: 0, right: 0 };
        c.w.lesson ??= await lessonOf();
        // An answer sent and left unmarked is marked first.
        const r = await read();
        const device = deps.record()?.device;
        const left = r && device ? unmarked(r.view, device) : null;
        if (left && live(c.g)) {
          c.w.asked.add(left.question.id);
          setStep({ kind: "practice", ask: left });
          return;
        }
        await askNext(c.g);
      } catch (e) {
        fail(c.g, e);
      }
    },

    async resume(question) {
      const c = current();
      if (!c) return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        const q = bankOf(r.view).find((b) => b.id === question);
        if (!q || r.view.keyPoints.some((k) => k.evidence.some((a) => a.question === q.id && !a.cancelled))) return;
        c.w.lesson ??= await lessonOf();
        c.w.asked.add(q.id);
        const ask = await asking(r.state, c.s.idea, q, false);
        if (live(c.g)) setStep({ kind: "practice", ask });
      } catch (e) {
        fail(c.g, e);
      }
    },

    async knowIt() {
      const c = current();
      if (!c) return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        // One question for each key point (a tap where there is one, so the answer is settled at once) and one transfer case.
        const rules = deps.rules();
        const now = deps.now();
        const questions: Question[] = [];
        for (const k of r.view.keyPoints) {
          const q = nextQuestion(r.view, [k.id], now, rules, { exclude: questions.map((x) => x.id) });
          if (q) questions.push(q);
        }
        const transfer = r.view.keyPoints.map((k: KeyPointView) => nextQuestion(r.view, [k.id], now, rules, { transfer: true })).find((q) => q !== null) ?? null;
        // A run with no unseen case could never be passed: right after the lesson is written, the rest of the bank (the unseen
        // cases with it) is still being written in the background. Say so, and ask for it, rather than ask for nothing.
        if (!transfer) {
          publish({ notice: KNOW_IT_WAITS });
          void Promise.resolve().then(() => deps.lessons.maintain(c.s.space, c.s.idea, true)).catch(() => undefined);
          return;
        }
        questions.push(transfer);
        c.w.run = { id: newId("t", deps.random), questions, attempts: [] };
        const ask = await asking(r.state, c.s.idea, questions[0]!, false);
        if (!live(c.g)) return;
        setStep({ kind: "know", index: 0, of: questions.length, ask, result: null, missed: null });
      } catch (e) {
        fail(c.g, e);
      }
    },

    async lessonAtMissed() {
      const c = current();
      const step = c?.s.step;
      if (!c || step?.kind !== "know" || step.missed === null) return;
      try {
        const missed = step.missed;
        c.w.run = null;
        const lesson = await lessonOf();
        const r = await read();
        if (!live(c.g) || !r) return;
        if (!lesson || lesson.stale) return beginLesson(c.g);
        c.w.lesson = lesson;
        if (!r.view.opened) await spaceOf()!.set(c.s.idea, { opened: true }).catch(() => undefined);
        const at = lesson.cards.findIndex((card) => card.keyPoints.includes(missed));
        await showCard(c.g, Math.max(0, at));
      } catch (e) {
        fail(c.g, e);
      }
    },

    async submitGuess() {
      const c = current();
      if (!c || c.s.step.kind !== "opener" || !c.s.step.whole || c.s.guess.trim() === "") return;
      setStep({ kind: "guessed", opener: c.s.step.opener.text });
    },

    async startCards() {
      const c = current();
      if (!c) return;
      // An opening still being written cannot be passed: the learner would leave a problem they have not seen whole.
      if (c.s.step.kind === "opener" && !c.s.step.whole) return;
      if (!c.w.lesson) return draftForward(c.g);
      try {
        await showCard(c.g, 0);
      } catch (e) {
        fail(c.g, e);
      }
    },

    guess(text) {
      const lesson = work?.lesson;
      if (!session || session.step.kind !== "opener") return;
      const idea = session.idea;
      // A lesson still being written has no file to keep the guess with: it is held until the lesson is kept.
      const reading = beingWritten.get(idea);
      if (!lesson && reading) {
        reading.guess = text;
        publish({ guess: text });
        return;
      }
      if (!lesson) return;
      const space = session.space;
      drafts = drafts.then(() => writeGuess(deps.device, idea, lesson.file, text, space));
      publish({ guess: text });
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
        publish({ take: text.trim() || c.s.take });
        await study.startCards();
        void settle();
      } catch (e) {
        fail(c.g, e);
      }
    },

    async answerTap(options, guessing, reason) {
      const c = current();
      const ask = askOf();
      if (!c || !ask || ask.stage !== "asking" || !isTap(ask.question)) return;
      // A choice that asks for a reason is answered with one: the pick is checked now, the reason is read by the grader.
      const said = ask.question.reason !== undefined ? (reason ?? "").trim() : "";
      if (ask.question.reason !== undefined && said === "") return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        const result = checkTap(ask.question, options);
        const done = await write(r, ask, tapAnswer(options, said === "" ? undefined : said), [tapGrade(ask.question, result)], guessing);
        await settleAnswer(c.g, ask, done, said === "" ? { tap: result } : { tap: result, sent: said, typed: [], pending: true, reading: true }, !result.right);
        // Started after the screen shows the result, so a grader that gives up at once cannot be seen before it.
        if (said !== "") void deps.grading.answered(c.s.space, done.attempt).then(() => redraw(c.g, done.attempt, false));
      } catch (e) {
        fail(c.g, e);
      }
    },

    async answerFill(entries, guessing) {
      const c = current();
      const ask = askOf();
      if (!c || !ask || ask.stage !== "asking" || !isFill(ask.question)) return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        const result = checkFill(ask.question, entries);
        // An entry that is not a number is not an answer: nothing is written, and the screen says what to write.
        if (result.unreadable) return;
        const done = await write(r, ask, fillAnswer(entries), [tapGrade(ask.question, result)], guessing);
        await settleAnswer(c.g, ask, done, { fill: result }, !result.right);
      } catch (e) {
        fail(c.g, e);
      }
    },

    async sendTyped(text, guessing) {
      const c = current();
      const ask = askOf();
      if (!c || !ask || ask.stage !== "asking" || !isTyped(ask.question)) return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        // The answer is written the moment it is sent, before its reference is shown: leaving keeps it, and the question has been answered (a cold one cannot follow a look at the reference). The learner's marks are added next.
        const done = await write(r, ask, { text }, [], guessing);
        await clearDraft(deps.device, c.s.idea);
        const after = (await read()) ?? r;
        setAsk({ ...ask, stage: "marking", sent: text, markPoints: markPointsOf(after.view, ask.question), attempt: done.attempt, counted: { counts: done.counts === "cold", why: done.why } });
      } catch (e) {
        fail(c.g, e);
      }
    },

    draft(text) {
      const ask = askOf();
      if (!session || !ask || ask.stage !== "asking") return;
      const { idea, space } = session;
      drafts = drafts.then(() => writeDraft(deps.device, idea, ask.question.id, text, space));
      setAsk({ ...ask, draft: text });
    },

    async marked(grade) {
      const c = current();
      const ask = askOf();
      if (!c || !ask || ask.stage !== "marking" || ask.sent === null || !ask.attempt || !ask.counted) return;
      try {
        await spaceOf()!.addGrade(ask.attempt, grade);
        const after = await read();
        if (!live(c.g) || !after) return;
        const fb = feedbackOf(after.view, ask, ask.attempt);
        const explain = c.s.step.kind === "explain";
        // An Explain it is practice that no model reads (the answer is the learner's to mark); every other typed answer is graded at once, alone, once the learner has marked it.
        if (explain && (await startNoteFrom(spaceOf()!, c.s.idea, after.view.title, ask.sent))) deps.noteStarted(c.s.space);
        const attempt = ask.attempt;
        const reading = !explain && fb.pending;
        await settleAnswer(c.g, ask, { attempt, counts: ask.counted.counts ? "cold" : "practice", why: ask.counted.why }, { typed: fb.typed, pending: !explain && fb.pending, reading, summary: fb.summary, word: fb.word }, fb.word === "Incorrect");
        // Started after the screen shows the learner's marks, so a grader that gives up at once cannot be seen before it.
        if (reading) void deps.grading.answered(c.s.space, attempt).then(() => redraw(c.g, attempt, false));
      } catch (e) {
        fail(c.g, e);
      }
    },

    next: () => once(async () => {
      const c = current();
      if (!c) return;
      try {
        const step = c.s.step;
        if (step.kind === "opener") return study.startCards();
        if (step.kind === "card" && step.draft) return draftForward(c.g);
        if (step.kind === "card") {
          // Checks owed by cards read as the lesson was written come first, in order; then on from where the learner was.
          const o = owedOf(c.s.idea);
          const owed = o?.list.shift();
          if (owed) return showCard(c.g, owed.index, { owed: { folded: owed.folded } });
          const to = step.owed !== null && o ? o.after : step.index + 1;
          owing.delete(c.s.idea);
          if (to < step.of) return showCard(c.g, to);
          // The last card: a guess given at the opening problem is compared with the lesson first; then Explain it.
          return afterCards(c.g);
        }
        if (step.kind === "compare") return toExplain(c.g);
        if (step.kind === "explain") {
          deps.reads.hide(c.s.idea);
          const lesson = c.w.lesson;
          if (lesson) await writeGuess(deps.device, c.s.idea, lesson.file, "");
          publish({ guess: "" });
          return toHeadNow(c.g);
        }
        if (step.kind === "practice") {
          if (c.w.misses >= deps.rules().stopAfterMisses) {
            const r = await read();
            if (!live(c.g) || !r) return;
            setStep({ kind: "stopped", next: nextTitle(r.state, r.learning, c.s.idea) });
            return;
          }
          return askNext(c.g);
        }
        if (step.kind === "know") return nextKnow(c, step);
        if (step.kind === "reading") {
          deps.reads.hide(c.s.idea);
          return toHeadNow(c.g);
        }
        if (step.kind === "stopped") return toHeadNow(c.g);
      } catch (e) {
        fail(c.g, e);
      }
    }),

    async recordChanged() {
      const c = current();
      if (c) await refreshRoundEnd(c.g).catch(() => undefined);
    },

    async retag() {
      const c = current();
      const ask = askOf();
      if (!c || !ask || ask.stage !== "asking") return;
      try {
        const r = await read();
        if (!live(c.g) || !r) return;
        const tag = tagOf(r.state, c.s.idea, ask.question, inLessonStep());
        const now = askOf();
        // The question may have moved on while the tag was worked out.
        if (!now || now.question.id !== ask.question.id || now.stage !== "asking") return;
        if (JSON.stringify(tag) !== JSON.stringify(now.tag)) setAsk({ ...now, tag });
      } catch {
        // A tag that cannot be worked out stays as it was; answering works it out again.
      }
    },

    async highlight(card, quote, note) {
      const c = current();
      const step = c?.s.step;
      const file = step && (step.kind === "card" || step.kind === "reading") ? step.file : null;
      const there = step?.kind === "card" ? step.id === card : step?.kind === "reading" ? step.cards.some((x) => x.id === card) : false;
      const words = quote.replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE);
      if (!c || !file || !there || words === "") return;
      try {
        const margin = note?.trim().slice(0, MAX_MARGIN_NOTE);
        // The same words, with nothing beside them, are already highlighted.
        const had = (await spaceOf()!.state()).areas.flatMap((a) => a.ideas).find((i) => i.id === c.s.idea)?.highlights ?? [];
        if (!margin && had.some((h) => h.card === card && h.lesson === file && h.quote === words && h.note === null)) return;
        await spaceOf()!.highlight({ idea: c.s.idea, lesson: file, card, quote: words, ...(margin ? { note: margin } : {}) });
        await deps.changed();
      } catch (e) {
        fail(c.g, e);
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

    async dispute(point) {
      const c = current();
      const ask = askOf();
      if (!c || !ask?.attempt) return;
      try {
        await dispute(spaceOf()!, ask.attempt, point);
        publish({ notice: "Noted. We'll look at this again." });
        void settle();
      } catch (e) {
        fail(c.g, e);
      }
    },

    async report(what, on, note) {
      const c = current();
      if (!c || reporting) return;
      // One report per press: a second press (or Enter) while the first is being written would otherwise be a second report, about the lesson.
      reporting = true;
      try {
        const step = c.s.step;
        const ask = "ask" in step ? step.ask : null;
        const idea = c.s.idea;
        const card = step.kind === "card" ? c.w.lesson?.cards[step.index]?.card : undefined;
        const objection: Objection =
          on === "question" && ask ? { on: "question", idea, question: ask.question.id, ...(ask.attempt ? { attempt: ask.attempt } : {}) }
          : on === "card" && card ? { on: "card", idea, card }
          : { on: "lesson", idea };
        const retired = await report(spaceOf()!, what, objection, note);
        // A question reported as wrong is retired and its answer cancelled, and one question takes its place (a practice question of
        // one key point; a whole-idea or transfer one is left to upkeep); a card or the lesson freezes the idea until a new lesson is
        // written; a question that was not taught stays, and the lesson is written to teach it, as far as the day's rewrites allow.
        let notice: string = NOTICE[what][objection.on];
        if (objection.on === "question" && what === "error") {
          const q = ask!.question;
          if (retired && q.keyPoints.length === 1 && q.type !== "transfer") void deps.lessons.replaceQuestion(c.s.space, idea, q.keyPoints[0]!, { prompt: q.prompt, note: cleanNote(note) });
        } else if (deps.lessons.canRewrite(idea)) void deps.lessons.regenerate(c.s.space, idea).catch(() => undefined);
        else notice = CAPPED;
        await toHeadNow(c.g, { notice });
        void settle();
      } catch (e) {
        fail(c.g, e);
      } finally {
        reporting = false;
      }
    },

    async size(size) {
      const c = current();
      if (!c) return;
      try {
        // Nothing is written: the proposal is shown and the learner says yes there. When there is none, the page says why.
        const state = await spaceOf()!.state();
        const idea = ideaOf(state, c.s.idea);
        if (!idea) return;
        const answer = asked(state, idea, size);
        if ("cannot" in answer) publish({ notice: answer.cannot });
        else if (deps.lessons.lessonState(idea.id)?.phase === "writing") publish({ notice: `The lesson for “${idea.title}” is being written, and dividing or joining the idea now would lose it. Try again when it is ready.` });
        else if (deps.splits.busy()) publish({ notice: "Another split or join is open or being worked out. Finish or cancel it first, then try again." });
        else {
          publish({ notice: null });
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

    async retry() {
      const c = current();
      if (!c) return;
      const { space, idea } = c.s;
      session = null;
      work = null;
      await study.open(space, idea);
    },
  };

  /** Opens the idea's session (for a sitting, if one is given), unless it is already open that way; the work's generation, or null if nothing was opened. */
  async function enter(space: SpaceId, idea: IdeaId, sitting: SittingId | null): Promise<number | null> {
    if (session && session.space === space && session.idea === idea && (work?.sitting ?? null) === sitting) return work!.gen;
    await study.leave();
    const g = ++gen;
    work = { gen: g, lesson: null, asked: new Set(), misses: 0, tally: { answered: 0, right: 0 }, run: null, sitting, sit: null };
    session = { space, idea, step: { kind: "head" }, lesson: null, writing: null, head: null, next: null, notice: null, error: null, take: null, guess: "", problem: null, hint: null, rules: { selfMark: deps.rules().selfMark, answerMaxChars: deps.rules().answerMaxChars } };
    for (const l of listeners) l();
    // The idea on screen goes first among the background work; the ideas after it are written ahead, quietly, so the next one is
    // ready when the learner gets there.
    deps.lessons.focus(idea);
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
    if (step.index + 1 < run.questions.length) {
      const r = await read();
      if (!live(c.g) || !r) return;
      const ask = await asking(r.state, c.s.idea, run.questions[step.index + 1]!, false);
      if (!live(c.g)) return;
      setStep({ kind: "know", index: step.index + 1, of: step.of, ask, result: null, missed: null });
      return;
    }
    // The run is over: its typed answers are read, and then it has passed or it has not.
    setStep({ kind: "know", index: step.index, of: step.of, ask: null, result: "reading", missed: null });
    // The run closes like a sitting: whatever waits is read now.
    await deps.grading.leftIdea(c.s.space);
    await finishRun(c.g);
  }

  async function finishRun(g: number): Promise<void> {
    const r = await read();
    if (!live(g) || !r || !work?.run || !session) return;
    const level = r.learning.ideas.get(r.view.id)?.level;
    const passed = level === "holding" || level === "mastered";
    const waiting = r.view.keyPoints.some((k) => k.evidence.some((a) => work!.run!.attempts.includes(a.id) && a.outcome?.pending));
    const step = session.step;
    if (step.kind !== "know") return;
    if (passed) setStep({ ...step, result: "passed" });
    else if (waiting) setStep({ ...step, result: "reading" });
    else {
      // D18: the run's answers are ordinary evidence; the lesson opens at the first key point the run missed.
      const run = work.run.attempts;
      let first: KeyPointId | null = null;
      for (const id of run) {
        for (const k of r.view.keyPoints) {
          const e = k.evidence.find((a) => a.id === id);
          if (e?.outcome && !succeeded(e.outcome.mark) && first === null) first = k.id;
        }
        if (first) break;
      }
      setStep({ ...step, result: "missed", missed: first ?? r.view.keyPoints[0]?.id ?? null });
    }
    void settle();
  }

  /** The answer on screen drawn again from the record (the model's grade may have come); `reading` says whether the grader is still on it (`null`: as the screen has it now, which a redraw that raced a later one must not undo). */
  async function redraw(g: number, attempt: EventId, reading: boolean | null): Promise<void> {
    const r = await read();
    const ask = askOf();
    if (!live(g) || !r || !ask || ask.attempt !== attempt || ask.stage !== "answered" || !ask.typed) return;
    const fb = feedbackOf(r.view, ask, attempt);
    setAsk({ ...ask, typed: fb.typed, pending: fb.pending, reading: (reading ?? ask.reading) && fb.pending, summary: fb.summary, word: fb.word });
  }

  // The model's grade arrives later and finds an answer on screen: it is drawn again from the record. A run in "reading" is judged again.
  deps.grading.subscribe(() => {
    const c = current();
    if (!c) return;
    void (async () => {
      const ask = askOf();
      if (c.s.step.kind === "know" && c.s.step.result === "reading") return finishRun(c.g);
      if (!ask?.attempt || ask.stage !== "answered" || !ask.typed) return;
      const r = await read();
      if (!live(c.g) || !r) return;
      return redraw(c.g, ask.attempt, null);
    })().catch(() => undefined);
  });

  // The lesson being written moves on. Read as it comes, the learner's place is drawn again (a card they waited for
  // appears; the one they read stays); once it is kept, their reading is settled against it where they are. Never a jump.
  deps.lessons.subscribe(() => {
    const c = current();
    if (!c) return;
    void refreshRoundEnd(c.g).catch(() => undefined);
    const state = lessonStateOf();
    const reading = beingWritten.has(c.s.idea);
    if (!reading) return publish({ lesson: state, writing: null });
    if (state?.phase === "ready" && (onDraft(c.s.step) || c.s.step.kind === "guessed")) {
      void (async () => {
        const lesson = await lessonOf();
        if (lesson && !lesson.stale && live(c.g)) await settleReading(c.g, lesson);
      })().catch((e) => fail(c.g, e));
      return;
    }
    // The job is gone: stopped, or the idea was split into others. If the idea is gone with it, so is its reading.
    if (state === null && onDraft(c.s.step)) {
      void read().then((r) => {
        if (r || !live(c.g)) return;
        beingWritten.delete(c.s.idea);
        owing.delete(c.s.idea);
      }).catch(() => undefined);
      return;
    }
    if (onDraft(c.s.step)) return showDraft(c.g);
    publish({ lesson: state, writing: writingOf() });
  });

  return study;
}

/** The words for a tag, so every screen says one thing. */
export type { Tag as StudyTag };
