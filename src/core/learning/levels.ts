/**
 * Levels: what level an idea is. The one place that decides it, and what each
 * of its key points stands at.
 *
 * Hides the state machine. An idea's level is a function of its key points'
 * confirmed cold outcomes, taken in the order they happened, never of
 * `now` (time only decides what is ready, worth revisiting and remembered
 * for). Steps time a point's return; they do not make the level, so one Not
 * yet cannot drop an idea at once.
 * - New: not opened and never answered. Learning: opened.
 * - Learned: every key point has 3 confirmed cold successes (so on 3 days),
 *   one of them typed.
 * - Holding: Learned, every key point has a confirmed cold success after a
 *   gap of the table's 14 days from its previous success, and one transfer
 *   case has been passed. An "I already know this" run that passes on a New
 *   or Learning idea (every key point and a transfer case right, all
 *   confirmed) makes it Holding at once.
 * - Mastered: the learner's mark, shown only on an idea that has been Holding.
 * - A drop is two confirmed cold Not yets on one key point, with no confirmed
 *   cold success between, after the idea reached Learned or Holding: one level
 *   down. That point must then succeed once more (a Holding idea also needs
 *   its 14-day success again). Partly is not a miss; a miss on Learning or
 *   Mastered drops nothing.
 * - Worth revisiting (on a Learned or Holding idea): a point has an unanswered
 *   confirmed miss, or is more than `revisitFactor` of its own gaps past ready.
 * - Remembered for: the least, over the key points, of the longest gap each was
 *   recalled across.
 * - A frozen idea's answers were made practice by replay, so it reads as
 *   Learning until its lesson is regenerated.
 *
 * What a caller may rely on: the result is a pure function of the idea, the
 * rules and `now`; the level does not change with `now`; the machine only goes
 * down on a confirmed miss, so adding later successful answers never lowers a
 * level.
 */
import type { IdeaView, KeyPointView } from "../replay";
import type { KeyPointId } from "../ids";
import type { Mark } from "../types";
import { outcomeOf, succeeded, type Outcome } from "./evidence";
import type { Rules } from "./rules";
import { advance, DAY_MS, isReady, overdueBy, start, type Track } from "./schedule";

export type Level = "new" | "learning" | "learned" | "holding" | "mastered";

export interface PointStanding {
  id: KeyPointId;
  text: string;
  /** Cold successes as the gap table counts them. */
  step: number;
  ready: boolean;
  readyAt: number | null;
  worthRevisiting: boolean;
  last: { mark: Mark; confirmed: boolean; at: number } | null;
  /** Its next question must be typed: two cold successes and none typed. */
  needsTyped: boolean;
  /** How many of its own gaps past ready it is (0 until ready): ranks the ready points. */
  overdue: number;
}

export interface IdeaStanding {
  level: Level;
  worthRevisiting: boolean;
  /** ms; the weakest point's longest recalled gap. */
  rememberedFor: number | null;
  /** A reported or failed lesson: answers count for nothing. */
  frozen: boolean;
  /** "In progress · 2 cards left". */
  lesson: { cardsRead: number; cards: number } | null;
  /** Some point would take a cold answer now. */
  countsToday: boolean;
  transferPassed: boolean;
  points: PointStanding[];
}

interface Seen {
  readonly at: number;
  readonly id: string;
  readonly kp: KeyPointId;
  readonly outcome: Outcome;
  readonly typed: boolean;
}

interface P {
  succ: number;
  typed: boolean;
  long: boolean;
  misses: number;
  recover: boolean;
  lastSuccAt: number | null;
  longest: number;
}

const ORDER = ["learning", "learned", "holding"] as const;

/** The first key-point answer each attempt gave, for the checks that look at a whole answer. */
type Whole = { at: number; transfer: boolean; run: string | null; outcomes: Map<KeyPointId, Outcome> };

/** Where a key point is on the gap table: the point's own answers, in order (replay has already said which count). */
export function trackOf(k: KeyPointView, frozen: boolean, rules: Rules, outcomes?: readonly (Outcome | null)[]): Track {
  let track = start(k.readAt, rules);
  if (frozen) return track;
  for (const [i, a] of k.evidence.entries()) {
    if (a.cancelled) continue;
    const o = outcomes ? outcomes[i]! : outcomeOf(a, k.id);
    track = advance(track, { at: a.at, counts: a.counts, timing: o?.timing ?? null, error: o?.error ?? false }, rules);
  }
  return track;
}

export function levelsOf(idea: IdeaView, rules: Rules, now: number): IdeaStanding {
  const frozen = idea.frozen;
  const points = idea.keyPoints;
  const holdGap = rules.gapsDays[Math.min(rules.holdingGapIndex, rules.gapsDays.length - 1)]! * DAY_MS;

  // The cold, confirmed outcomes of every point, and every attempt as a whole.
  const cold: Seen[] = [];
  const wholes = new Map<string, Whole>();
  const tracks = new Map<KeyPointId, Track>();
  const last = new Map<KeyPointId, PointStanding["last"]>();
  const awaiting = new Set<KeyPointId>();
  let answered = false;
  for (const k of points) {
    const outcomes = k.evidence.map((a) => outcomeOf(a, k.id));
    tracks.set(k.id, trackOf(k, frozen, rules, outcomes));
    for (let i = 0; i < k.evidence.length; i++) {
      const a = k.evidence[i]!;
      const o = outcomes[i]!;
      if (o !== null && !a.cancelled) {
        answered = true;
        last.set(k.id, { mark: o.mark, confirmed: o.confirmed, at: a.at });
        // Only a transfer case or a run is judged as a whole answer; the rest are judged point by point.
        if (a.type === "transfer" || a.via === "knowIt") {
          const w = wholes.get(a.id) ?? { at: a.at, transfer: a.type === "transfer", run: a.via === "knowIt" ? a.sitting : null, outcomes: new Map() };
          w.outcomes.set(k.id, o);
          wholes.set(a.id, w);
        }
        if (a.counts === "cold" && o.confirmed) cold.push({ at: a.at, id: a.id, kp: k.id, outcome: o, typed: a.form === "typed" });
        if (a.counts === "cold" && a.form === "typed" && o.pending) awaiting.add(k.id);
      }
    }
  }

  // The stream the machine runs over: confirmed cold outcomes, passed transfer cases, passed "I already know this" runs.
  type Item = { at: number; id: string; kind: "cold"; seen: Seen } | { at: number; id: string; kind: "transfer" } | { at: number; id: string; kind: "run" };
  const stream: Item[] = cold.map((s) => ({ at: s.at, id: s.id, kind: "cold" as const, seen: s }));
  const everyConfirmed = (w: Whole, only?: readonly KeyPointId[]) => (only ?? [...w.outcomes.keys()]).every((id) => { const o = w.outcomes.get(id); return o !== undefined && o.confirmed && succeeded(o.mark); });
  if (!frozen) {
    for (const [id, w] of wholes) if (w.transfer && everyConfirmed(w)) stream.push({ at: w.at, id, kind: "transfer" });
    const runs = new Map<string, Whole[]>();
    for (const w of wholes.values()) if (w.run !== null) runs.set(w.run, [...(runs.get(w.run) ?? []), w]);
    for (const [run, list] of runs) {
      const covered = points.every((k) => list.some((w) => everyConfirmed(w, [k.id]) && w.outcomes.has(k.id)));
      if (covered && list.some((w) => w.transfer && everyConfirmed(w))) stream.push({ at: Math.max(...list.map((w) => w.at)), id: run, kind: "run" });
    }
  }
  stream.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));

  const state = new Map<KeyPointId, P>(points.map((k) => [k.id, { succ: 0, typed: false, long: false, misses: 0, recover: false, lastSuccAt: null, longest: 0 }]));
  const begun = idea.opened || answered || idea.cardReads.length > 0;
  let level: (typeof ORDER)[number] | "new" = begun ? "learning" : "new";
  let transfer = false;
  let everHolding = false;
  const promote = () => {
    if (level === "new" || points.length === 0) return;
    if (level === "learning" && points.every((k) => { const p = state.get(k.id)!; return p.succ >= rules.learnedSuccesses && p.typed && !p.recover; })) level = "learned";
    if (level === "learned" && transfer && points.every((k) => { const p = state.get(k.id)!; return p.long && !p.recover; })) level = "holding";
    if (level === "holding") everHolding = true;
  };
  for (const item of stream) {
    if (item.kind === "transfer") transfer = true;
    else if (item.kind === "run") {
      if (level === "learning") {
        for (const p of state.values()) { p.succ = Math.max(p.succ, rules.learnedSuccesses); p.typed = true; p.long = true; p.recover = false; p.misses = 0; }
        transfer = true;
        level = "holding";
        everHolding = true;
      }
    } else {
      const { kp, outcome, at, typed } = item.seen;
      const p = state.get(kp)!;
      if (succeeded(outcome.mark)) {
        const prev = p.lastSuccAt ?? tracks.get(kp)?.anchor ?? null;
        if (prev !== null) p.longest = Math.max(p.longest, at - prev);
        if (p.lastSuccAt !== null && at - p.lastSuccAt >= holdGap) p.long = true;
        p.succ += 1;
        if (typed) p.typed = true;
        p.misses = 0;
        p.recover = false;
        p.lastSuccAt = at;
      } else if (outcome.mark === "notYet") {
        p.misses += 1;
        if (p.misses >= rules.dropMisses && (level === "learned" || level === "holding")) {
          if (level === "holding") p.long = false;
          level = ORDER[ORDER.indexOf(level) - 1]!;
          p.misses = 0;
          p.recover = true;
        }
      }
    }
    promote();
  }

  const shown: Level = level === "new" ? "new" : idea.mastered && everHolding ? "mastered" : level;
  const returns = shown === "learning" || shown === "learned" || shown === "holding";
  const standing = (k: KeyPointView): PointStanding => {
    const t = tracks.get(k.id)!;
    const p = state.get(k.id)!;
    const ready = returns && !frozen && isReady(t, now);
    const overdue = returns && !frozen ? overdueBy(t, now) : 0;
    return {
      id: k.id,
      text: k.text,
      step: t.step,
      ready,
      readyAt: t.readyAt,
      worthRevisiting: (shown === "learned" || shown === "holding") && (p.misses > 0 || p.recover || overdue > rules.revisitFactor),
      last: last.get(k.id) ?? null,
      needsTyped: returns && p.succ >= rules.typedAfterUntyped && !p.typed && !awaiting.has(k.id),
      overdue,
    };
  };
  const out = points.map(standing);
  const longest = points.map((k) => state.get(k.id)!.longest);
  const window = rules.coldWindowHours * 3_600_000;

  let lesson: IdeaStanding["lesson"] = null;
  if (begun && idea.lesson && !idea.lesson.stale && idea.lesson.cards.length > 0) {
    const read = new Set(idea.cardReads.filter((r) => r.lesson === idea.lesson!.file).map((r) => r.card));
    const cardsRead = idea.lesson.cards.filter((c) => read.has(c.card)).length;
    if (cardsRead < idea.lesson.cards.length) lesson = { cardsRead, cards: idea.lesson.cards.length };
  }

  return {
    level: shown,
    worthRevisiting: out.some((p) => p.worthRevisiting),
    rememberedFor: (shown === "learned" || shown === "holding" || shown === "mastered") && longest.length > 0 && Math.min(...longest) > 0 ? Math.min(...longest) : null,
    frozen,
    lesson,
    countsToday: out.some((p) => p.ready && (tracks.get(p.id)!.lastColdAt === null || now - tracks.get(p.id)!.lastColdAt! > window)),
    transferPassed: transfer,
    points: out,
  };
}
