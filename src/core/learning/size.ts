/**
 * Size: when a part of a Space is too big or too small, and what a split or a
 * merge would do to the levels before the learner says yes. Pure: a function of
 * a Space's replayed state, the rules, `now` and the offers the learner
 * dismissed. It writes nothing and asks no model.
 *
 * Hides:
 * - the thresholds (all in `Rules`): an idea of 5 or more key points, or one
 *   that is Partly on 2 or more key points on each of its last 3 days of answers,
 *   is offered a split; an idea of one key point with 3 confirmed successes, no
 *   miss and typed answers of 3 words or fewer is offered a merge into its
 *   neighbour. An area or a Space is never offered a split for its size: the
 *   learner splits one from its menu (`Proposable` names them for the proposal dialog);
 * - who the neighbour is: an idea it builds on in its area, else the one before
 *   it, else the one after;
 * - that a dismissed offer is remembered by a key and a time, and is offered
 *   again after `offerSnoozeDays`;
 * - what the learner's own "Too big" and "Too small" come to (`asked`): the same proposal an
 *   offer would be (a split of the idea; a merge into the neighbour), or, when none can be made, the
 *   reason in plain words, so the learner is never left with a button that does nothing;
 * - how the levels after a split or merge are worked out: by the one function
 *   that decides a level (`levelsOf`), over the key points the idea would have.
 *   Evidence belongs to key points, so it comes with them, and so does the
 *   answer to "what level".
 *
 * What a caller may rely on: `offers` lists nothing for a Space that is not
 * live or is read-only, nothing for a frozen idea, and never the same offer
 * twice; its order is the Space's own (ideas and areas as they stand, the Space
 * last). A preview's levels are what `learningOf` will say once the change is
 * written (a test holds it to that).
 */
import { dayOf } from "../record/calendar";
import { isObject } from "../record/schema";
import type { AreaId, IdeaId, SpaceId } from "../ids";
import { placeOf, UNSORTED, type IdeaView, type KeyPointView, type SpaceState } from "../record/replay";
import { succeeded } from "./evidence";
import { levelsOf, type Level } from "./levels";
import type { Rules } from "./rules";

export type Offer =
  | { readonly kind: "splitIdea"; readonly idea: IdeaId; readonly why: "points" | "partly" | "asked" }
  | { readonly kind: "mergeIdea"; readonly idea: IdeaId; readonly into: IdeaId };

/**
 * What a plan can be asked for: an offer, or a split the learner asked for from the menu of an area or a Space (never
 * offered).
 */
export type Proposable =
  | Offer
  | { readonly kind: "splitArea"; readonly area: AreaId }
  | { readonly kind: "splitSpace"; readonly space: SpaceId };

/** What a dismissal is remembered by: the same offer has the same key. */
export function offerKey(o: Offer): string {
  switch (o.kind) {
    case "splitIdea":
      return `splitIdea:${o.idea}`;
    case "mergeIdea":
      return `mergeIdea:${o.idea}`;
  }
}

// ---- dismissed offers (the text of offers.json)

/** Dismissed offers: key to the time it was dismissed. */
export type Dismissed = Readonly<Record<string, number>>;

export function parseDismissed(text: string | null): Dismissed {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "{}");
  } catch {
    return {};
  }
  if (!isObject(raw)) return {};
  const dismissed: Record<string, number> = {};
  for (const [key, time] of Object.entries(raw)) {
    if (typeof time === "number" && Number.isFinite(time)) dismissed[key] = time;
  }
  return dismissed;
}
export const serializeDismissed = (d: Dismissed): string => `${JSON.stringify(d, null, 2)}\n`;

/** `d` with the offer dismissed at `now`; dismissals long past their snooze are dropped, so the file stays small. */
export function dismiss(d: Dismissed, o: Offer, now: number, rules: Rules): Dismissed {
  const keep = Object.entries(d).filter(([, at]) => snoozed(at, now, rules));
  return { ...Object.fromEntries(keep), [offerKey(o)]: now };
}
const snoozed = (at: number, now: number, rules: Rules) => now - at < rules.offerSnoozeDays * 86_400_000;

// ---- the thresholds

const words = (text: string): number =>
  text
    .trim()
    .split(/\s+/)
    .filter((w) => w !== "").length;

/**
 * Partly on `splitPartlyPoints` or more key points on each of the idea's last `splitPartlyDays` days of confirmed cold
 * answers.
 */
function keepsBeingPartly(idea: IdeaView, rules: Rules, utcOffset: number): boolean {
  // The last confirmed cold mark of each key point on each day.
  const days = new Map<string, Map<string, string>>();
  for (const k of idea.keyPoints) {
    for (const a of k.evidence) {
      const o = a.outcome;
      if (o === null || !o.confirmed || a.counts !== "cold" || a.cancelled || a.frozen) continue;
      const day = dayOf(a.at, utcOffset);
      const marks = days.get(day) ?? new Map<string, string>();
      marks.set(k.id, o.mark);
      days.set(day, marks);
    }
  }
  const last = [...days.keys()].sort().slice(-rules.splitPartlyDays);
  if (last.length < rules.splitPartlyDays) return false;
  return last.every((day) => {
    const marks = days.get(day);
    return marks !== undefined && [...marks.values()].filter((m) => m === "partly").length >= rules.splitPartlyPoints;
  });
}

/**
 * One key point, enough confirmed successes (cold or practice: being right three times is the signal, whether or not it
 * counted for a level), never missed, and only short typed answers.
 */
function oneWordNeverMissed(idea: IdeaView, rules: Rules): boolean {
  if (idea.keyPoints.length !== 1) return false;
  const [only] = idea.keyPoints;
  if (!only) return false;
  const live = only.evidence.flatMap((a) =>
    !a.cancelled && !a.frozen && a.outcome !== null ? [{ answer: a, outcome: a.outcome }] : [],
  );
  const successes = live.filter(({ outcome }) => outcome.confirmed && succeeded(outcome.mark)).length;
  const missed = live.some(({ outcome }) => outcome.mark === "notYet");
  const typed = live.map(({ answer }) => answer).filter((a) => a.form === "typed");
  const short = typed.length > 0 && typed.every((a) => "text" in a.answer && words(a.answer.text) <= rules.mergeWords);
  return successes >= rules.mergeSuccesses && !missed && short;
}

/** The idea a small idea would join: one it builds on in its area, else the one before it, else the one after. */
function neighbour(state: SpaceState, idea: IdeaView): IdeaId | null {
  const area = placeOf(state, idea.id)?.area;
  if (!area || area.ideas.length < 2) return null;
  const here = area.ideas.findIndex((i) => i.id === idea.id);
  const built = area.ideas.find((i) => i.id !== idea.id && idea.buildsOn.includes(i.id));
  return (built ?? area.ideas[here - 1] ?? area.ideas[here + 1])?.id ?? null;
}

/**
 * The offers a Space stands at, minus those dismissed within `offerSnoozeDays`. `utcOffset` (minutes) says where a day
 * ends.
 */
export function offers(
  state: SpaceState,
  rules: Rules,
  now: number,
  dismissed: Dismissed = {},
  utcOffset = 0,
): Offer[] {
  if (state.status !== "live" || state.readOnly) return [];
  const out: Offer[] = [];
  for (const area of state.areas) {
    for (const idea of area.ideas) {
      if (idea.frozen || idea.mastered) continue;
      if (idea.keyPoints.length >= rules.splitPoints) out.push({ kind: "splitIdea", idea: idea.id, why: "points" });
      else if (idea.keyPoints.length >= 2 && keepsBeingPartly(idea, rules, utcOffset))
        out.push({ kind: "splitIdea", idea: idea.id, why: "partly" });
      else if (oneWordNeverMissed(idea, rules)) {
        const into = neighbour(state, idea);
        if (into) out.push({ kind: "mergeIdea", idea: idea.id, into });
      }
    }
  }
  return out.filter((o) => {
    const at = dismissed[offerKey(o)];
    return at === undefined || !snoozed(at, now, rules);
  });
}

/** "Too big" or "Too small", said by the learner about an idea. */
type Says = "tooBig" | "tooSmall";

/**
 * What the learner's word comes to: the proposal to show, or why there is none. Never offered unasked, never dismissed.
 */
type Asked = { readonly offer: Offer } | { readonly cannot: string };

export function asked(state: SpaceState, idea: IdeaView, says: Says): Asked {
  if (state.status !== "live" || state.readOnly)
    return {
      cannot:
        "This Space can't be changed on this device right now, so “" + idea.title + "” can't be divided or joined.",
    };
  if (idea.frozen)
    return {
      cannot:
        `“${idea.title}” is waiting for its lesson to be written again, so it can't be ` +
        `divided or joined yet. Try again when that is done.`,
    };
  if (says === "tooBig") {
    return idea.keyPoints.length >= 2
      ? { offer: { kind: "splitIdea", idea: idea.id, why: "asked" } }
      : {
          cannot:
            `“${idea.title}” has one key point, so there is nothing to divide: an idea can't be ` +
            `smaller than that.`,
        };
  }
  if (placeOf(state, idea.id)?.area.id === UNSORTED)
    return {
      cannot:
        `“${idea.title}” is in Unsorted, where the ideas have nothing to do with each other. ` +
        `Put it in an area first, then it can join a neighbour there.`,
    };
  const into = neighbour(state, idea);
  return into
    ? { offer: { kind: "mergeIdea", idea: idea.id, into } }
    : {
        cannot:
          `“${idea.title}” is the only idea in its area, so there is nothing next to it to ` +
          `join. Add another idea to the area, or move this one next to another, and it can join it.`,
      };
}

// ---- what a change would do to the levels

const RANK: Record<Level, number> = { new: 0, learning: 1, learned: 2, holding: 3, mastered: 4 };

/** An idea as it would be with these key points (its own facts kept). */
const withPoints = (idea: IdeaView, keyPoints: readonly KeyPointView[]): IdeaView => ({
  ...idea,
  keyPoints: [...keyPoints],
});

/** The level each part of a split would have, in the order of `parts` (each a list of the idea's key points). */
export function splitLevels(idea: IdeaView, parts: readonly (readonly string[])[], rules: Rules, now: number): Level[] {
  return parts.map(
    (ids) =>
      levelsOf(
        withPoints(
          idea,
          idea.keyPoints.filter((k) => ids.includes(k.id)),
        ),
        rules,
        now,
      ).level,
  );
}

/**
 * A merge of `from` into `into`: the level `into` has now, the level it would have, and whether that is lower (the
 * learner is told before they accept).
 */
export function mergeLevels(
  from: IdeaView,
  into: IdeaView,
  rules: Rules,
  now: number,
): { before: Level; after: Level; lowers: boolean } {
  const before = levelsOf(into, rules, now).level;
  const after = levelsOf(withPoints(into, [...into.keyPoints, ...from.keyPoints]), rules, now).level;
  return { before, after, lowers: RANK[after] < RANK[before] };
}
