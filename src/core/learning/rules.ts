/**
 * The learning rules: every number the learning design states, in one place.
 * Nothing else in the app writes one of these numbers inline; a module that
 * needs one reads it from the `Rules` it is given.
 *
 * Hides: that the learner's `rules.json` overrides the defaults one key at a
 * time. `parseRules` takes the file's text (or null for no file) and never
 * throws: text that is not a JSON object changes nothing, and a key whose
 * value is unusable (wrong type, negative, not finite, or zero where a length is meant (the cold window, the retry and
 * the undo wait), a list of the wrong length, one that decreases, a range whose least is above its greatest, or a first
 * bank larger than the bank's least size) keeps its default while the good keys beside it still apply. Nested keys
 * (`selfMark`) are checked the same way, each on its own. Unknown keys are ignored.
 *
 * What a caller may rely on: every field of a `Rules` is present and usable.
 */
import { isObject } from "../record/schema";

export interface Rules {
  /** Of two cold answers on one key point within this many hours, the later is practice. */
  readonly coldWindowHours: number;
  /**
   * The gap table: the least wait before a key point's next cold answer, one per step. A step is a gap the point has
   * been recalled across, measured from its last exposure (schedule.ts), so a late return proves the gaps it survived.
   */
  readonly gapsDays: readonly number[];
  /** A tap question answered within this many days is practice. */
  readonly seenDays: number;
  /** An idea's note or card looked at within this many minutes makes an answer practice. */
  readonly notesMinutes: number;
  /** A key point is worth revisiting once it is past its gap by this factor. */
  readonly revisitFactor: number;
  /** Key points ready within this many days of each other are asked together. */
  readonly combineDays: number;
  /**
   * A key point's weight is its must-haves plus its wrong answers; the lesson gives it `ceil(weight / checkWeight)`
   * checks, kept within `checksPerPoint` (least, most). See `checksFor` in learning/bank.ts.
   */
  readonly checkWeight: number;
  readonly checksPerPoint: readonly [number, number];
  /**
   * A key point's bank is brought up to its weight plus one, within `bankRange` (least, most): a top-up never grows it
   * past the most, and nothing is retired to make room. See `needOf` in learning/bank.ts.
   */
  readonly bankRange: readonly [number, number];
  /**
   * The practice questions per key point the first bank asks for: what a first practice needs (one or two questions on
   * each key point, and a re-ask after a miss can use the lesson's own check). The lesson is ready once they are
   * written; the rest of the bank (up to the point's size, and the transfer cases) is prepared ahead after it. At most
   * the least of `bankRange`.
   */
  readonly firstBank: number;
  /**
   * A key point with fewer fresh practice questions than this is about to run out: the idea's bank is topped up
   * (`runningOut`).
   */
  readonly refillBelow: number;
  /** A learner with no answer in a Space for this many days is "back after a break", for the close's first line. */
  readonly firstBackDays: number;
  /** How many new ideas are prepared ahead of the learner, from where they are, in the Space they are working in. */
  readonly prepareAhead: number;
  /** The share of must-haves ticked above which the self-mark is Mostly. */
  readonly selfMark: { readonly mostly: number };
  /**
   * Confirmed cold successes, on distinct days, that an idea's key point needs for Learned (one of them recalled across
   * the gap before it, one typed).
   */
  readonly learnedSuccesses: number;
  /** Confirmed misses, on different days, that drop a level. */
  readonly dropMisses: number;
  /** A Partly or Not yet brings the key point back after this many days. */
  readonly retryDays: number;
  /** After this many untyped successes in a row, the next question is typed. */
  readonly typedAfterUntyped: number;
  /** Typed answers are graded by the model in batches of this size. */
  readonly gradeBatch: number;
  /** A question disputed this many times is retired. */
  readonly retireDisputes: number;
  /**
   * The most times in a day a learner's report may have an idea's lesson written again; later reports wait for the next
   * rewrite.
   */
  readonly rewritesPerDay: number;
  /** A question whose quote check fails this many times is retired as flagged. */
  readonly retireQuoteFails: number;
  /** Unseen transfer cases kept per key point. */
  readonly transferUnseen: number;
  /** A notes hint is shown at most this many times. */
  readonly notesHintShows: number;
  /**
   * Holding reads the gap at this index of `gapsDays` (the 14-day one), never a literal. A late return's credit stops
   * at this step.
   */
  readonly holdingGapIndex: number;
  /**
   * Holding's second route, for a learner who practises often: a key point with this many confirmed cold successes in a
   * run (each on a day of its own, no confirmed Not yet among or after them), the first and the last at least
   * `holdingSpanDays` apart.
   */
  readonly holdingDays: number;
  /**
   * Learned's second route, for a learner who practises daily and so never leaves the gap before Learned open: a key
   * point with this many confirmed cold successes (each on a day of its own), one typed.
   */
  readonly learnedDays: number;
  readonly holdingSpanDays: number;
  /**
   * A visit for both: the most review questions asked before the new idea, beyond those on the new idea's
   * prerequisites.
   */
  readonly reviewBlock: number;
  /**
   * A key point missed in a visit is re-taught and asked again until right once, at most this many times in the visit.
   */
  readonly relearnTries: number;
  /** Other questions asked between a miss and its next re-ask, when there are any to ask. */
  readonly relearnSpacing: number;
  /**
   * A Learned or Holding idea is worth revisiting when a key point's last this many confirmed cold answers were all
   * Partly.
   */
  readonly partlyRevisit: number;
  /**
   * The most characters a typed answer may have: more is not accepted by the box, and a longer one already in the
   * record is cut before it is graded.
   */
  readonly answerMaxChars: number;
  /** An idea with this many key points or more is offered a split. */
  readonly splitPoints: number;
  /**
   * Partly on at least this many key points on each of the last `splitPartlyDays` days of answers is "keeps being
   * partly right".
   */
  readonly splitPartlyPoints: number;
  readonly splitPartlyDays: number;
  /**
   * An idea of one key point with this many confirmed successes and no miss is offered a merge, if its typed answers
   * are no longer than `mergeWords`.
   */
  readonly mergeSuccesses: number;
  readonly mergeWords: number;
  /** A dismissed offer comes back after this many days. */
  readonly offerSnoozeDays: number;
  /** Free study on one idea offers the lesson again after this many misses in a row (and again after as many more). */
  readonly lessonOfferMisses: number;
  /** Archiving a Space can be undone for this many seconds before it is written. */
  readonly undoSeconds: number;
}

export const DEFAULT_RULES: Rules = {
  coldWindowHours: 16,
  gapsDays: [1, 2, 14, 60, 120],
  seenDays: 21,
  notesMinutes: 30,
  revisitFactor: 2,
  combineDays: 3,
  checkWeight: 3,
  checksPerPoint: [1, 3],
  bankRange: [3, 8],
  firstBank: 2,
  refillBelow: 2,
  firstBackDays: 7,
  prepareAhead: 1,
  selfMark: { mostly: 0.5 },
  learnedSuccesses: 2,
  dropMisses: 2,
  retryDays: 1,
  typedAfterUntyped: 1,
  gradeBatch: 3,
  retireDisputes: 2,
  rewritesPerDay: 3,
  retireQuoteFails: 2,
  transferUnseen: 1,
  notesHintShows: 3,
  holdingGapIndex: 2,
  holdingDays: 5,
  learnedDays: 3,
  holdingSpanDays: 21,
  reviewBlock: 5,
  relearnTries: 3,
  relearnSpacing: 2,
  partlyRevisit: 2,
  answerMaxChars: 4000,
  splitPoints: 5,
  splitPartlyPoints: 2,
  splitPartlyDays: 3,
  mergeSuccesses: 3,
  mergeWords: 3,
  offerSnoozeDays: 30,
  lessonOfferMisses: 2,
  undoSeconds: 10,
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nonNegative = (v: unknown): v is number => finite(v) && v >= 0;
const positive = (v: unknown): v is number => finite(v) && v > 0;
const whole = (v: unknown): v is number => nonNegative(v) && Number.isInteger(v);
const atLeastOne = (v: unknown): v is number => whole(v) && v >= 1;
const factor = (v: unknown): v is number => finite(v) && v >= 1;
const share = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;
/** A (least, most) pair of whole numbers, each at least one. */
const range = (v: unknown): v is readonly [number, number] =>
  Array.isArray(v) && v.length === 2 && atLeastOne(v[0]) && atLeastOne(v[1]) && v[0] <= v[1];

/** `value` if it passes `ok`, else `fallback`. */
function pick<T>(value: unknown, ok: (v: unknown) => v is T, fallback: T): T {
  return ok(value) ? value : fallback;
}

/** The rules in force: the defaults, with each usable key of `rules.json`'s text over them. */
export function parseRules(text: string | null): Rules {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "{}");
  } catch {
    return DEFAULT_RULES;
  }
  if (!isObject(raw)) return DEFAULT_RULES;
  const d = DEFAULT_RULES;
  const nested = (key: string): Record<string, unknown> => {
    const value = raw[key];
    return isObject(value) ? value : {};
  };
  const gaps = raw["gapsDays"];
  const gapsDays =
    Array.isArray(gaps) &&
    gaps.length === d.gapsDays.length &&
    gaps.every(positive) &&
    gaps.every((g, i) => i === 0 || g >= (gaps[i - 1] ?? 0))
      ? [...gaps]
      : d.gapsDays;
  const bankRange = pick(raw["bankRange"], range, d.bankRange);
  return {
    coldWindowHours: pick(raw["coldWindowHours"], positive, d.coldWindowHours),
    gapsDays,
    seenDays: pick(raw["seenDays"], nonNegative, d.seenDays),
    notesMinutes: pick(raw["notesMinutes"], nonNegative, d.notesMinutes),
    revisitFactor: pick(raw["revisitFactor"], factor, d.revisitFactor),
    combineDays: pick(raw["combineDays"], nonNegative, d.combineDays),
    checkWeight: pick(raw["checkWeight"], atLeastOne, d.checkWeight),
    checksPerPoint: pick(raw["checksPerPoint"], range, d.checksPerPoint),
    bankRange,
    firstBank: pick(
      raw["firstBank"],
      (v): v is number => atLeastOne(v) && v <= bankRange[0],
      Math.min(d.firstBank, bankRange[0]),
    ),
    refillBelow: pick(raw["refillBelow"], whole, d.refillBelow),
    firstBackDays: pick(raw["firstBackDays"], nonNegative, d.firstBackDays),
    prepareAhead: pick(raw["prepareAhead"], whole, d.prepareAhead),
    selfMark: { mostly: pick(nested("selfMark")["mostly"], share, d.selfMark.mostly) },
    learnedSuccesses: pick(raw["learnedSuccesses"], atLeastOne, d.learnedSuccesses),
    dropMisses: pick(raw["dropMisses"], atLeastOne, d.dropMisses),
    retryDays: pick(raw["retryDays"], positive, d.retryDays),
    typedAfterUntyped: pick(raw["typedAfterUntyped"], atLeastOne, d.typedAfterUntyped),
    gradeBatch: pick(raw["gradeBatch"], atLeastOne, d.gradeBatch),
    retireDisputes: pick(raw["retireDisputes"], atLeastOne, d.retireDisputes),
    rewritesPerDay: pick(raw["rewritesPerDay"], atLeastOne, d.rewritesPerDay),
    retireQuoteFails: pick(raw["retireQuoteFails"], atLeastOne, d.retireQuoteFails),
    transferUnseen: pick(raw["transferUnseen"], whole, d.transferUnseen),
    notesHintShows: pick(raw["notesHintShows"], whole, d.notesHintShows),
    splitPoints: pick(raw["splitPoints"], atLeastOne, d.splitPoints),
    splitPartlyPoints: pick(raw["splitPartlyPoints"], atLeastOne, d.splitPartlyPoints),
    splitPartlyDays: pick(raw["splitPartlyDays"], atLeastOne, d.splitPartlyDays),
    mergeSuccesses: pick(raw["mergeSuccesses"], atLeastOne, d.mergeSuccesses),
    mergeWords: pick(raw["mergeWords"], atLeastOne, d.mergeWords),
    offerSnoozeDays: pick(raw["offerSnoozeDays"], nonNegative, d.offerSnoozeDays),
    holdingGapIndex: pick(
      raw["holdingGapIndex"],
      (v): v is number => whole(v) && v < gapsDays.length,
      d.holdingGapIndex,
    ),
    holdingDays: pick(raw["holdingDays"], atLeastOne, d.holdingDays),
    learnedDays: pick(raw["learnedDays"], atLeastOne, d.learnedDays),
    holdingSpanDays: pick(raw["holdingSpanDays"], nonNegative, d.holdingSpanDays),
    reviewBlock: pick(raw["reviewBlock"], whole, d.reviewBlock),
    relearnTries: pick(raw["relearnTries"], whole, d.relearnTries),
    relearnSpacing: pick(raw["relearnSpacing"], whole, d.relearnSpacing),
    partlyRevisit: pick(raw["partlyRevisit"], atLeastOne, d.partlyRevisit),
    answerMaxChars: pick(raw["answerMaxChars"], atLeastOne, d.answerMaxChars),
    // Read under its old name too ("stopAfterMisses", when two misses stopped free study), so a learner's file keeps
    // its say.
    lessonOfferMisses: pick(
      raw["lessonOfferMisses"],
      atLeastOne,
      pick(raw["stopAfterMisses"], atLeastOne, d.lessonOfferMisses),
    ),
    undoSeconds: pick(raw["undoSeconds"], positive, d.undoSeconds),
  };
}
