/**
 * The learning rules: every number the learning design states, in one place.
 * Nothing else in the app writes one of these numbers inline; a module that
 * needs one reads it from the `Rules` it is given.
 *
 * Hides: that the learner's `rules.json` overrides the defaults one key at a
 * time. `parseRules` takes the file's text (or null for no file) and never
 * throws: text that is not a JSON object changes nothing, and a key whose
 * value is unusable (wrong type, negative, not finite, a list of the wrong
 * length, or one that decreases) keeps its default while the good keys beside it still apply. Nested
 * keys (`secondsPer`, `selfMark`) are checked the same way, each on its own.
 * Unknown keys are ignored.
 *
 * What a caller may rely on: every field of a `Rules` is present and usable.
 */

export interface Rules {
  /** Of two cold answers on one key point within this many hours, the later is practice. */
  readonly coldWindowHours: number;
  /** The days between a key point's successive cold successes, one per step. */
  readonly gapsDays: readonly number[];
  /** A tap question answered within this many days is practice. */
  readonly seenDays: number;
  /** An idea's note or card looked at within this many minutes makes an answer practice. */
  readonly notesMinutes: number;
  /** A key point is worth revisiting once it is past its gap by this factor. */
  readonly revisitFactor: number;
  /** Key points ready within this many days of each other are asked together. */
  readonly combineDays: number;
  /** The least number of unretired questions a key point's bank holds. */
  readonly bankMin: number;
  /** A bank with fewer fresh questions than this is refilled. */
  readonly refillBelow: number;
  /** The share of a sitting spent on points worth revisiting. */
  readonly revisitShare: number;
  /** How long each kind of item takes, in seconds. */
  readonly secondsPer: { readonly tap: number; readonly typed: number; readonly card: number; readonly refresher: number };
  /** A key point more than this many of its gaps past its last cold answer gets a refresher card before its question. */
  readonly refresherFactor: number;
  /** The most refreshers shown in one sitting. */
  readonly maxRefreshers: number;
  /** A learner with no answer in a Space for this many days is "first back". */
  readonly firstBackDays: number;
  /** The number of questions a two-minute sitting holds. */
  readonly twoMinuteQuestions: number;
  /** How many new ideas are prepared ahead. */
  readonly prepareAhead: number;
  /** The share of must-haves ticked above which the self-mark is Mostly. */
  readonly selfMark: { readonly mostly: number };
  /** Confirmed cold successes, on distinct days, that an idea's key point needs for Learned. */
  readonly learnedSuccesses: number;
  /** Confirmed misses, on different days, that drop a level. */
  readonly dropMisses: number;
  /** A Partly or Not yet brings the key point back after this many days. */
  readonly retryDays: number;
  /** After this many untyped successes in a row, the next question is typed. */
  readonly typedAfterUntyped: number;
  /** The fewest and most questions asked of one key point in a sitting. */
  readonly questionsPerPoint: readonly [number, number];
  /** Typed answers are graded by the model in batches of this size. */
  readonly gradeBatch: number;
  /** A question disputed this many times is retired. */
  readonly retireDisputes: number;
  /** A question whose quote check fails this many times is retired as flagged. */
  readonly retireQuoteFails: number;
  /** Unseen transfer cases kept per key point. */
  readonly transferUnseen: number;
  /** A notes hint is shown at most this many times. */
  readonly notesHintShows: number;
  /** Holding reads the gap at this index of `gapsDays` (the 14-day one), never a literal. */
  readonly holdingGapIndex: number;
  /** The most characters a typed answer may have: more is not accepted by the box, and a longer one already in the record is cut before it is graded. */
  readonly answerMaxChars: number;
  /** An idea with this many key points or more is offered a split. */
  readonly splitPoints: number;
  /** Partly on at least this many key points on each of the last `splitPartlyDays` days of answers is "keeps being partly right". */
  readonly splitPartlyPoints: number;
  readonly splitPartlyDays: number;
  /** An idea of one key point with this many confirmed successes and no miss is offered a merge, if its typed answers are no longer than `mergeWords`. */
  readonly mergeSuccesses: number;
  readonly mergeWords: number;
  /** An area with more ideas than this is offered a split; a Space with more areas than `spaceMaxAreas` likewise. */
  readonly areaMaxIdeas: number;
  readonly spaceMaxAreas: number;
  /** A dismissed offer comes back after this many days. */
  readonly offerSnoozeDays: number;
  /** Free study on one idea stops, kindly, after this many misses in a row. */
  readonly stopAfterMisses: number;
}

export const DEFAULT_RULES: Rules = {
  coldWindowHours: 16,
  gapsDays: [1, 2, 2, 14, 60, 120],
  seenDays: 21,
  notesMinutes: 30,
  revisitFactor: 2,
  combineDays: 3,
  bankMin: 6,
  refillBelow: 2,
  revisitShare: 0.6,
  secondsPer: { tap: 20, typed: 90, card: 30, refresher: 20 },
  refresherFactor: 2,
  maxRefreshers: 3,
  firstBackDays: 7,
  twoMinuteQuestions: 3,
  prepareAhead: 2,
  selfMark: { mostly: 0.5 },
  learnedSuccesses: 3,
  dropMisses: 2,
  retryDays: 1,
  typedAfterUntyped: 2,
  questionsPerPoint: [1, 2],
  gradeBatch: 3,
  retireDisputes: 2,
  retireQuoteFails: 2,
  transferUnseen: 1,
  notesHintShows: 3,
  holdingGapIndex: 3,
  answerMaxChars: 4000,
  splitPoints: 5,
  splitPartlyPoints: 2,
  splitPartlyDays: 3,
  mergeSuccesses: 3,
  mergeWords: 3,
  areaMaxIdeas: 8,
  spaceMaxAreas: 15,
  offerSnoozeDays: 30,
  stopAfterMisses: 2,
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nonNegative = (v: unknown): v is number => finite(v) && v >= 0;
const positive = (v: unknown): v is number => finite(v) && v > 0;
const whole = (v: unknown): v is number => nonNegative(v) && Number.isInteger(v);
const atLeastOne = (v: unknown): v is number => whole(v) && v >= 1;
const factor = (v: unknown): v is number => finite(v) && v >= 1;
const share = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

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
  const nested = (key: string): Record<string, unknown> => (isObject(raw[key]) ? (raw[key] as Record<string, unknown>) : {});
  const seconds = nested("secondsPer");
  const gaps = raw["gapsDays"];
  const gapsDays = Array.isArray(gaps) && gaps.length === d.gapsDays.length && gaps.every(positive) && gaps.every((g, i) => i === 0 || g >= gaps[i - 1]!) ? [...gaps] : d.gapsDays;
  const perPoint = raw["questionsPerPoint"];
  const questionsPerPoint: readonly [number, number] =
    Array.isArray(perPoint) && perPoint.length === 2 && atLeastOne(perPoint[0]) && atLeastOne(perPoint[1]) && perPoint[0] <= perPoint[1] ? [perPoint[0], perPoint[1]] : d.questionsPerPoint;
  return {
    coldWindowHours: pick(raw["coldWindowHours"], nonNegative, d.coldWindowHours),
    gapsDays,
    seenDays: pick(raw["seenDays"], nonNegative, d.seenDays),
    notesMinutes: pick(raw["notesMinutes"], nonNegative, d.notesMinutes),
    revisitFactor: pick(raw["revisitFactor"], factor, d.revisitFactor),
    combineDays: pick(raw["combineDays"], nonNegative, d.combineDays),
    bankMin: pick(raw["bankMin"], whole, d.bankMin),
    refillBelow: pick(raw["refillBelow"], whole, d.refillBelow),
    revisitShare: pick(raw["revisitShare"], share, d.revisitShare),
    secondsPer: {
      tap: pick(seconds["tap"], positive, d.secondsPer.tap),
      typed: pick(seconds["typed"], positive, d.secondsPer.typed),
      card: pick(seconds["card"], positive, d.secondsPer.card),
      refresher: pick(seconds["refresher"], positive, d.secondsPer.refresher),
    },
    refresherFactor: pick(raw["refresherFactor"], factor, d.refresherFactor),
    maxRefreshers: pick(raw["maxRefreshers"], whole, d.maxRefreshers),
    firstBackDays: pick(raw["firstBackDays"], nonNegative, d.firstBackDays),
    twoMinuteQuestions: pick(raw["twoMinuteQuestions"], whole, d.twoMinuteQuestions),
    prepareAhead: pick(raw["prepareAhead"], whole, d.prepareAhead),
    selfMark: { mostly: pick(nested("selfMark")["mostly"], share, d.selfMark.mostly) },
    learnedSuccesses: pick(raw["learnedSuccesses"], atLeastOne, d.learnedSuccesses),
    dropMisses: pick(raw["dropMisses"], atLeastOne, d.dropMisses),
    retryDays: pick(raw["retryDays"], nonNegative, d.retryDays),
    typedAfterUntyped: pick(raw["typedAfterUntyped"], atLeastOne, d.typedAfterUntyped),
    questionsPerPoint,
    gradeBatch: pick(raw["gradeBatch"], atLeastOne, d.gradeBatch),
    retireDisputes: pick(raw["retireDisputes"], atLeastOne, d.retireDisputes),
    retireQuoteFails: pick(raw["retireQuoteFails"], atLeastOne, d.retireQuoteFails),
    transferUnseen: pick(raw["transferUnseen"], whole, d.transferUnseen),
    notesHintShows: pick(raw["notesHintShows"], whole, d.notesHintShows),
    splitPoints: pick(raw["splitPoints"], atLeastOne, d.splitPoints),
    splitPartlyPoints: pick(raw["splitPartlyPoints"], atLeastOne, d.splitPartlyPoints),
    splitPartlyDays: pick(raw["splitPartlyDays"], atLeastOne, d.splitPartlyDays),
    mergeSuccesses: pick(raw["mergeSuccesses"], atLeastOne, d.mergeSuccesses),
    mergeWords: pick(raw["mergeWords"], atLeastOne, d.mergeWords),
    areaMaxIdeas: pick(raw["areaMaxIdeas"], atLeastOne, d.areaMaxIdeas),
    spaceMaxAreas: pick(raw["spaceMaxAreas"], atLeastOne, d.spaceMaxAreas),
    offerSnoozeDays: pick(raw["offerSnoozeDays"], nonNegative, d.offerSnoozeDays),
    holdingGapIndex: pick(raw["holdingGapIndex"], (v): v is number => whole(v) && v < gapsDays.length, d.holdingGapIndex),
    answerMaxChars: pick(raw["answerMaxChars"], atLeastOne, d.answerMaxChars),
    stopAfterMisses: pick(raw["stopAfterMisses"], atLeastOne, d.stopAfterMisses),
  };
}
