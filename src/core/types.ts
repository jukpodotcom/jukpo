/**
 * What the learning record says to its callers, in its own words. These types
 * belong to the API (record.ts, space.ts, replay.ts's state): none of them is
 * an event type, so a change to how an event is written never changes what a
 * caller sees. Where a type here is the same shape as part of an event, the
 * compiler checks it still is (an event is built from it, and a state from
 * events).
 *
 * A lesson is named to callers by a `LessonId` (record/lesson-id.ts): to keep,
 * compare and hand back, never a file name or a folder.
 *
 * Words are the learning design's: Space, area, idea, key point, must-have,
 * wrong answer, lesson, card, question, bank, attempt, bridge.
 */
import type { CardId, EventId, IdeaId, KeyPointId, MustHaveId, OptionId, QuestionId, SittingId, WrongId } from "./ids";
import type { ProviderId } from "./port";
import type { LessonId } from "./record/lesson-id";
export type { LessonId };

export type By = "learner" | "model";
/** The kinds of idea: the one list the type, the event check and the model replies' readers are made from. */
export const IDEA_KINDS = ["fact", "concept", "procedure", "viewpoint"] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];
export type SpaceKind = "knowledge" | "skill";
/**
 * How a lesson opens (by the idea's kind: teaching/lesson.ts). The one list the type, the event check and the lesson
 * file's reader are made from.
 */
export const OPENERS = ["hook", "problem", "worked", "take"] as const;
export type Opener = (typeof OPENERS)[number];
export const isOpener = (x: unknown): x is Opener => OPENERS.some((opener) => opener === x);
/** How well an answer met a key point: the one list the type, the event check and the grading reader are made from. */
export const MARKS = ["gotIt", "mostly", "partly", "notYet"] as const;
export type Mark = (typeof MARKS)[number];
/** The mechanics a question can test: the one list the type, the event check and the bank reader are made from. */
export const QUESTION_TYPES = ["recall", "apply", "tellApart", "spotError", "transfer"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
/**
 * The shapes a tap question takes: the one list the type, the event check and the lesson and bank readers are made
 * from.
 */
export const TAP_SHAPES = ["choose", "order", "match", "spot", "sort", "label"] as const;
export type TapShape = (typeof TAP_SHAPES)[number];
/**
 * How the record names each provider (`ModelRef`, and the events that carry one). The port's `claude` is written
 * "claude-code", as every log so far says it: a name once written never changes. `refOf` and `providerOf` (models.ts)
 * translate.
 */
export const RECORD_PROVIDER = {
  antigravity: "antigravity",
  claude: "claude-code",
  codex: "codex",
  openai: "openai",
} as const satisfies Record<ProviderId, string>;
export type ModelRef = { readonly provider: (typeof RECORD_PROVIDER)[ProviderId]; readonly model: string };

/** Where a new or moved sibling goes among the others: first, last (the default), or after one of them. */
export type Placement = "first" | "last" | { readonly after: string };

// ---- what a caller changes with `set(id, change)` ---------------------------------------

export interface SpaceChange {
  title?: string;
  kind?: SpaceKind;
  icon?: string;
  colour?: string;
  contexts?: string[];
}
export interface AreaChange {
  title?: string;
  afterThis?: string;
}
/** An idea's own words, and the learner's acts on it. */
export interface IdeaChange {
  title?: string;
  kind?: IdeaKind;
  afterThis?: string;
  sampleQuestion?: string;
  /** The learner opened it: New becomes Learning. */
  opened?: true;
  mastered?: boolean;
  /** The learner's one-line take. */
  take?: string;
  /** The learner says it is too big or too small. */
  size?: "tooBig" | "tooSmall";
  /** The learner read this card of this lesson. */
  progress?: { lesson: LessonId; card: CardId };
}
export interface KeyPointChange {
  text: string;
}
export interface MustHaveChange {
  text: string;
}
export interface WrongChange {
  text?: string;
  why?: string;
}
export interface ChecklistChange {
  ticked: boolean;
}
export interface BridgeChange {
  sentence?: string;
  state?: "suggested" | "kept" | "dismissed";
}

// ---- lessons and questions -----------------------------------------------------------------

export interface LessonDraft {
  readonly opener: { readonly kind: Opener; readonly text: string };
  readonly cards: readonly { readonly text: string; readonly keyPoints: readonly KeyPointId[] }[];
  readonly by: ModelRef;
}

export interface LessonRead {
  readonly id: LessonId;
  readonly markdown: string;
  readonly opener: { readonly kind: Opener; readonly text: string };
  readonly cards: readonly {
    readonly card: CardId;
    readonly text: string;
    readonly keyPoints: readonly KeyPointId[];
  }[];
  /** Inherited from the idea this one was split from, until its own lesson is set. */
  readonly stale: boolean;
  /** The newest lesson's file has not arrived: this is the previous one. "A newer lesson is syncing." */
  readonly syncing: boolean;
}

interface QuestionBase {
  readonly id: QuestionId;
  readonly keyPoints: KeyPointId[];
  readonly type: QuestionType;
  readonly context?: string;
  /**
   * The way the question is put, when it is one of the framings of the mechanic it already is: predict what happens,
   * teach it to a beginner, recall it from a cue.
   */
  readonly frame?: "predict" | "teach" | "cue";
  readonly taughtBy: { readonly card?: CardId; readonly sentence: string };
  /** Set when it is a card's one-tap check. */
  readonly card?: CardId;
}
export type TapQuestion = QuestionBase & {
  readonly form: "tap";
  readonly shape: TapShape;
  readonly prompt: string;
  readonly options: {
    readonly id: OptionId;
    readonly text: string;
    readonly misconception?: WrongId;
    readonly feedback?: string;
    /** Only for `match`: which column the option is in. */ readonly side?: "left" | "right";
  }[];
  readonly key: OptionId[];
  /** Only for `label`: the Mermaid source, with `@1`, `@2`, … where the blanks are. */
  readonly diagram?: string;
  /**
   * Only for `choose`: a one-line reason for the right option. The learner says why they chose, and a grader reads it
   * against this.
   */
  readonly reason?: string;
};
/** `language` is set when the answer is code in that language (a code editor, and the reference is code, never run). */
export type TypedQuestion = QuestionBase & {
  readonly form: "typed";
  readonly prompt: string;
  readonly reference: string;
  readonly language?: string;
};
/**
 * What goes in one gap of a fill question: words (any of those accepted) or a number (the value, give or take the
 * tolerance).
 */
export type FillGap =
  | { readonly kind: "text"; readonly accepted: string[] }
  | { readonly kind: "number"; readonly value: number; readonly tolerance: number; readonly unit?: string };
/**
 * A question answered by typing into one or two gaps, and checked by code. The prompt marks a gap `[[1]]`, `[[2]]`; a
 * gap with no mark is drawn after it.
 */
export type FillQuestion = QuestionBase & { readonly form: "fill"; readonly prompt: string; readonly gaps: FillGap[] };
export type Question = TapQuestion | TypedQuestion | FillQuestion;

/**
 * A question as a caller makes it: the core gives it its ids, and a tap question's key is the indexes of its right
 * options.
 */
export type NewQuestion =
  | (Omit<TapQuestion, "id" | "options" | "key"> & {
      options: { text: string; misconception?: WrongId; feedback?: string; side?: "left" | "right" }[];
      key: number[];
    })
  | Omit<TypedQuestion, "id">
  | Omit<FillQuestion, "id">;

// ---- evidence ---------------------------------------------------------------------------------------

export type Grader = { readonly kind: "code" } | { readonly kind: "learner" } | ({ readonly kind: "model" } & ModelRef);

/** A grading of an attempt: by code or the learner at once, or by a model later. */
export interface Grade {
  by: Grader;
  independent?: boolean;
  /** The model's one sentence on the whole answer. */
  summary?: string;
  /**
   * `missing` and `tip` are the model's feedback: what the answer left out or got wrong, and what to look at. `error`
   * is the older word for `missing`.
   */
  points: Partial<
    Record<
      KeyPointId,
      { mark: Mark | "untested"; ticked?: MustHaveId[]; quote?: string; error?: string; missing?: string; tip?: string }
    >
  >;
}

/** A tap's answer is its options; a choice that asks for a reason also has the reason. */
export type AttemptAnswer =
  { options: OptionId[]; reason?: string } | { text: string; dictated?: boolean } | { gaps: string[] };

/**
 * What an answer counts as: a cold answer is evidence of what is remembered, practice is not. The one list the type and
 * the event check are made from.
 */
export const ATTEMPT_COUNTS = ["cold", "practice"] as const;
export type AttemptCounts = (typeof ATTEMPT_COUNTS)[number];
/**
 * Why an answer is practice: the device's reason, or the cold rule's own (learning/cold.ts). The one list the type and
 * the event check are made from.
 */
export const ATTEMPT_WHY = [
  "notFirstToday",
  "notReady",
  "seenRecently",
  "guessing",
  "notesOpen",
  "afterRefresher",
  "reAsk",
  "inLesson",
] as const;
export type AttemptWhy = (typeof ATTEMPT_WHY)[number];
/**
 * Where an answer was given: in a lesson, in a sitting, freely, or in a run of "I already know this". The one list the
 * type and the event check are made from.
 */
export const ATTEMPT_VIA = ["lesson", "sitting", "free", "knowIt"] as const;
export type AttemptVia = (typeof ATTEMPT_VIA)[number];

export interface AttemptInput {
  /** The idea at the time, for History; never used to join. */
  idea: IdeaId;
  keyPoints: KeyPointId[];
  question: QuestionId;
  prompt: string;
  /** How the answer was graded: "tap" for every answer a code checks (a fill too), "typed" for one a grader reads. */
  form: "tap" | "typed";
  answer: AttemptAnswer;
  guessing?: boolean;
  /** This device's claim: replay corrects it per key point (two cold answers within 16 hours). */
  counts: AttemptCounts;
  why?: AttemptWhy;
  via: AttemptVia;
  sitting?: SittingId;
  grades: Grade[];
}

export interface ReportInput {
  what: "notTaught" | "error";
  idea: IdeaId;
  question?: QuestionId;
  card?: CardId;
  attempt?: EventId;
  /** What the learner said was wrong or missing, in a line of plain text (see `cleanNote`). */
  note?: string;
}

/** The independent check's verdict on an idea's lesson. */
export interface CheckInput {
  idea: IdeaId;
  lesson: LessonId;
  by: ModelRef;
  ok: boolean;
  /** False when no other provider could check. */
  independent: boolean;
  keyPoints?: KeyPointId[];
  why?: string;
}

/**
 * Where in a card's text a highlight's words are, when they appear there more than once: which of their appearances
 * (`n`, from 0, counted in the card's running text with whitespace runs as one space) and a little of that text just
 * before and after them. The words around are what is matched first, so the place survives the text being drawn a
 * little differently; `n` settles a tie. A highlight without one is at the words' first appearance.
 */
export interface HighlightPlace {
  n: number;
  before: string;
  after: string;
}

export interface HighlightInput {
  idea: IdeaId;
  lesson: LessonId;
  card: CardId;
  quote: string;
  note?: string;
  place?: HighlightPlace;
}
