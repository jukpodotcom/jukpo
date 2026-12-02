/**
 * What the idea page draws: one `IdeaSession`, its `Step`, the question asked (`Ask`) with its `Tag`, the head's offer,
 * a notice, and the walk's plan and place for the rail and the head's line (`Plan`, `Place`, `Look`). Types only:
 * study.ts and the modules it is made of (screen, head, asking, answering, walk, plan) build these; the page reads them
 * and decides nothing.
 *
 * Hides nothing at run time; it is the one place these shapes are declared, so every module that builds or reads one
 * imports it from here and none imports it back from the module that orchestrates them.
 */
import type { CardId, EventId, IdeaId, KeyPointId, SittingId, SpaceId } from "../ids";
import type { FillResult } from "../learning/fill";
import type { Level } from "../learning/levels";
import type { ColdWhy } from "../learning/cold";
import type { OverallWord } from "../learning/marks";
import type { Rules } from "../learning/rules";
import type { TapLayout, TapResult } from "../learning/taps";
import type { AskedWord } from "../record/history";
import type { FillQuestion, LessonId, Opener, TapQuestion, TypedQuestion } from "../types";
import type { MarkPoint, PointResult } from "./answers";
import type { Waiting } from "./draft";
import type { LessonState } from "./lessons";

// ---- the walk's plan ----------------------------------------------------------------------

/** What the learner set out on from the head. */
export type WalkKind = "lesson" | "practice" | "know";

export type PlanGroupKind = "warmUp" | "lesson" | "questions" | "wrapUp";

/** What a dot stands for, for its name. */
export type PlanWhat =
  | { readonly kind: "opener"; readonly opener: Opener | null }
  | { readonly kind: "card"; readonly heading: string }
  | { readonly kind: "question"; readonly asked: AskedWord | null }
  | { readonly kind: "explain" }
  | { readonly kind: "end" };

export interface PlanDot {
  /** What `lookAt` and the session's `look.at` take. */
  readonly key: string;
  /** 1-based, within its group. */
  readonly n: number;
  readonly what: PlanWhat;
  readonly state: "done" | "here" | "ahead";
  /** A press shows it (for the dot here while another is looked at: back to it). */
  readonly visitable: boolean;
  /** On screen now. */
  readonly shown: boolean;
}

export interface PlanGroup {
  readonly kind: PlanGroupKind;
  readonly dots: readonly PlanDot[];
  /** More steps are to come than the dots show ("…"). */
  readonly more: boolean;
}

export interface Plan {
  readonly walk: WalkKind;
  readonly groups: readonly PlanGroup[];
  /** Something other than the step here is on screen. */
  readonly looking: boolean;
}

/** A past step on screen in place of the one the learner is at (which is kept as it was). */
export type Look =
  | { readonly kind: "opener"; readonly key: string; readonly opener: { readonly kind: Opener; readonly text: string } }
  | {
      readonly kind: "card";
      readonly key: string;
      readonly index: number;
      readonly of: number;
      readonly about: boolean;
      readonly text: string;
      readonly id: CardId | null;
      readonly lesson: LessonId | null;
    }
  /** A question answered: `answered` as it was given, and, after Try again, `again`, asked once more as practice. */
  | {
      readonly kind: "question";
      readonly key: string;
      readonly n: number;
      readonly answered: Ask;
      readonly again: Ask | null;
    };

/**
 * Where the learner is, for the head's line during a walk. `group` names the stretch: the warm-up, a card of the lesson
 * (`n` of `of`; `of` is 0 while that card is still being waited for, and `about` when the total is a guess), the
 * lesson's wrap-up, the lesson's end, a question of a round (`questions`) or of "I already know this" (`know`, `n` of
 * `of`), or the lesson read on its own (`reading`). `answered`: the answer to Explain it, or to a typed question, is
 * given (a tap's feedback does not count), so the line says how the learner did, not what is asked.
 */
export interface Place {
  readonly group: PlanGroupKind | "reading" | "know" | "end";
  readonly n: number;
  readonly of: number;
  readonly about: boolean;
  readonly answered: boolean;
}

// ---- the session --------------------------------------------------------------------------

/**
 * What a notice is about: "I already know this" waiting for its unseen case to be written (`knowItWaits`), able to be
 * taken since (`knowItReady`), or with nothing new to ask (`knowItAnswered`); a report taken (`reported`), held back by
 * the day's rewrites (`reportCapped`) or on a question already taken out (`questionGone`); why "Too big" or "Too small"
 * shows no proposal (`size`); a lesson set out again since it was read (`setOutAgain`); "I did say that" noted
 * (`disputed`). Whatever acts on a notice reads its kind; its sentence is only ever said.
 */
export type NoticeKind =
  | "knowItWaits"
  | "knowItReady"
  | "knowItAnswered"
  | "reported"
  | "reportCapped"
  | "questionGone"
  | "size"
  | "setOutAgain"
  | "disputed";

/** A sentence to say once, plainly, and what it is about. */
export interface Notice {
  readonly kind: NoticeKind;
  readonly text: string;
}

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

/** What every question being asked carries, whatever its form: its tag, and once it is answered, what came of it. */
interface Asked {
  /**
   * Which showing of a question this is: a question asked again (the same one, picked once more) is a new showing,
   * begun afresh.
   */
  readonly shown: number;
  readonly tag: Tag;
  /** The words sent to be read by the model: a typed answer, or the reason given with a pick; null if none. */
  readonly sent: string | null;
  /** What the model (or the learner's marks) made of those words, key point by key point. */
  readonly typed: readonly PointResult[] | null;
  readonly attempt: EventId | null;
  /** What the answer counted for. */
  readonly counted: { readonly counts: boolean; readonly why: ColdWhy | null } | null;
  /** The answer just given used up what is due today: "That's everything due today." */
  readonly thatsToday: boolean;
  /** The model has not read it yet. */
  readonly pending: boolean;
  /**
   * The model is reading it now (it was sent for grading and has not come back): the screen says so. Not reading and
   * pending is "later".
   */
  readonly reading: boolean;
  /** The model's one sentence on the whole answer, once it has read it. */
  readonly summary: string | null;
  readonly word: OverallWord | null;
}

/** A typed question: its unsent text, and the key points the learner ticks if they mark it. */
type TypedAsk = Asked & {
  readonly form: "typed";
  readonly question: TypedQuestion;
  readonly draft: string;
  readonly markPoints: readonly MarkPoint[];
};

/**
 * One question being asked, and, once it is answered, what came of it, by the question's `form` (the question's own, to
 * narrow by). "asking", then "answered" (a typed one from the moment it is sent, its grade drawn in as it lands); only
 * a typed one is ever "marking": sent, written, and no model could grade it now, so the learner ticks what its words
 * said. A tap or fill question has its code-checked result exactly when it is answered.
 */
export type Ask =
  /** A tap question, laid out once for this showing. */
  | (Asked & { readonly form: "tap"; readonly question: TapQuestion; readonly layout: TapLayout } & (
        { readonly stage: "asking"; readonly tap: null } | { readonly stage: "answered"; readonly tap: TapResult }
      ))
  | (Asked & { readonly form: "fill"; readonly question: FillQuestion } & (
        { readonly stage: "asking"; readonly fill: null } | { readonly stage: "answered"; readonly fill: FillResult }
      ))
  | (TypedAsk & { readonly stage: "asking" | "answered" })
  | (TypedAsk & { readonly stage: "marking"; readonly sent: string; readonly attempt: EventId });

export type Step =
  | { readonly kind: "head" }
  /**
   * The lesson is being written and the learner has reached the end of what is written: the wait for the opener,
   * for a card (0-based), or for the questions after the last card. Or it could not be written (`lesson.phase` is
   * "failed"): `read` is what the learner read of it, in order, kept on screen.
   */
  | { readonly kind: "writing"; readonly waiting: Waiting; readonly read: readonly string[] }
  /**
   * An opener that asks for something: the opening problem (the learner's first guess) or a viewpoint (their take). A
   * hook or a worked example asks nothing and is no step: it tops the first card. `draft`: of a lesson still being
   * written; until it is `whole` its text may still grow, and nothing can be answered or passed.
   */
  | {
      readonly kind: "opener";
      readonly opener: { readonly kind: Opener; readonly text: string };
      readonly cards: number;
      readonly draft: boolean;
      readonly whole: boolean;
    }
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
  | {
      readonly kind: "card";
      readonly index: number;
      readonly of: number;
      readonly about: boolean;
      readonly text: string;
      readonly id: CardId | null;
      readonly lesson: LessonId | null;
      readonly ask: Ask | null;
      readonly answered: readonly Ask[];
      readonly more: number;
      readonly opener: { readonly kind: Opener; readonly text: string } | null;
      readonly coming: boolean;
      readonly draft: boolean;
      readonly owed: "folded" | "open" | null;
      /**
       * Where Next goes after the card's checks: the next card, an owed check, or the end of the cards (Explain it, or
       * the wait for the questions).
       */
      readonly then: "card" | "check" | "end";
    }
  /**
   * Explain it, the lesson's wrap-up: its prompt is made for the kind of idea, and the model grades it on every key
   * point.
   */
  | { readonly kind: "explain"; readonly ask: Ask }
  /**
   * After Explain it: one quick question on a key point it got Partly or Not yet, or left out (`n` of `of`); practice.
   */
  | { readonly kind: "recall"; readonly ask: Ask; readonly n: number; readonly of: number }
  /**
   * The lesson is over: where the idea stands, and the next idea. `practise` and `readAgain` are what the head would
   * offer besides (Practice, "Read lesson"): both false in a sitting, whose way on is the sitting's own.
   */
  | {
      readonly kind: "end";
      readonly level: Level;
      readonly next: { readonly idea: IdeaId; readonly title: string } | null;
      readonly practise: boolean;
      readonly readAgain: boolean;
    }
  /** The lesson read through again, with no questions. */
  | {
      readonly kind: "reading";
      readonly cards: readonly { readonly id: CardId; readonly text: string }[];
      readonly lesson: LessonId;
      readonly opener: string;
    }
  /**
   * `ask` is null when there is nothing to give: nothing is written or due yet. A round never runs out: it goes round
   * the bank again.
   */
  | { readonly kind: "practice"; readonly ask: Ask | null }
  /** "I already know this": a run of questions that could make the idea Holding. */
  | {
      readonly kind: "know";
      readonly index: number;
      readonly of: number;
      readonly ask: Ask | null;
      readonly result: "passed" | "reading" | "missed" | null;
      /** For "missed": the first key point the run missed, where the lesson opens. */
      readonly missed: KeyPointId | null;
    }
  /**
   * After misses in a row in free study: the lesson is offered again, never forced. `missed` is the key point last
   * missed, whose card "Read the lesson" opens at; "Keep practising" goes on.
   */
  | {
      readonly kind: "offer";
      readonly missed: KeyPointId | null;
      readonly next: { readonly idea: IdeaId; readonly title: string } | null;
    };

/**
 * What the head offers, decided by head.ts: the one action, what else is offered, and what the idea builds on that is
 * not Learned yet.
 */
export interface Head {
  /** The one action: the lesson (not begun, or left halfway) or practice (the lesson is done). */
  readonly action: "start" | "continue" | "practice";
  /** Practice is offered too, beside a lesson that was left halfway. */
  readonly alsoPractice: boolean;
  /**
   * Whether the head offers Practice at all (the action, or beside the lesson left halfway): the one answer the head,
   * the lesson's end and the lesson read again all draw.
   */
  readonly practise: boolean;
  readonly readLesson: boolean;
  readonly knowIt: boolean;
  /** The idea has a lesson kept (the tutor works from it). */
  readonly lessonKept: boolean;
  readonly buildsOn: readonly string[];
}

export interface IdeaSession {
  readonly space: SpaceId;
  readonly idea: IdeaId;
  /**
   * The sitting the session is opened for, which hosts it (its ways on and out are the sitting's); null on the idea's
   * own page.
   */
  readonly sitting: SittingId | null;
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
   * A round of questions on the idea (a practice round, or a sitting's questions on it, which carry the same `asked`)
   * has asked every question the bank holds and goes round again, while more are being written (asked for once a
   * round): true until they have landed or the writing has failed. For one quiet line on the question; a sitting's page
   * draws none.
   */
  readonly moreComing: boolean;
  /** The next idea to work on, for "Next: …". */
  readonly next: { readonly idea: IdeaId; readonly title: string } | null;
  /** A sentence to say once, plainly (a report was taken, a size was noted), and what it is about. */
  readonly notice: Notice | null;
  /** Something went wrong, for the error state; null if not. */
  readonly error: string | null;
  /** The learner's take on a viewpoint, if they gave one. */
  readonly take: string | null;
  /**
   * The learner's first guess at the lesson's opening problem, kept on this device; "" if none. Never graded, never
   * evidence.
   */
  readonly guess: string;
  /**
   * The opening problem the guess answers, shown with it wherever the guess is shown back; null when the lesson opens
   * otherwise.
   */
  readonly problem: string | null;
  /**
   * The two rules the answer boxes draw (the box's limit and the marks the ticks propose), as `rules.json` has them.
   */
  readonly rules: Pick<Rules, "selfMark" | "answerMaxChars">;
  /**
   * How to say that reading the lesson makes answers practice for a while: "line" (the first three times), "icon", or
   * nothing.
   */
  readonly hint: "line" | "icon" | null;
  /** The walk's steps, for the rail (plan.ts); null when there is no walk (the head, the lesson read through). */
  readonly plan: Plan | null;
  /** Where the learner is, for the head's line during a walk (plan.ts); null at the head. */
  readonly where: Place | null;
  /** A past step shown in place of `step`, which is kept as it was underneath; null when `step` is on screen. */
  readonly look: Look | null;
  /**
   * The tutor is offered beside what is on screen. It works from the kept lesson: at the head once the idea has one and
   * none is being written, and in a walk beside a kept card, the lesson read through or practice; never beside a step
   * looked at again.
   */
  readonly tutor: boolean;
}

/**
 * What a sitting asks of an idea: one question on these key points, with a reason it is practice if only this device
 * knows one (asked again after a miss).
 */
export interface Sit {
  readonly sitting: SittingId;
  readonly points: readonly KeyPointId[];
  readonly practice?: "reAsk";
}
