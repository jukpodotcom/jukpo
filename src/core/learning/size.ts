/**
 * Size: when a part of a Space is too big or too small, and what a split or merge would do to the levels before the
 * learner says yes. Pure; it writes nothing and asks no model.
 *
 * Hides: the thresholds (in `Rules`), who an idea's neighbour is, how dismissed offers are remembered (a key and a
 * time, offered again after `offerSnoozeDays`), what the learner's own "Too big" and "Too small" come to (`asked`),
 * and how levels after a change are worked out: by `levelsOf` over the key points the idea would have.
 *
 * Callers may rely on: `offers` lists nothing for a Space that is not live or is read-only, nothing for a frozen idea,
 * and never the same offer twice. A preview's levels are what `learningOf` will say once the change is written.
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

/** An offer, or a split of an area or Space asked for from its menu (never offered for size). */
export type Proposable =
  | Offer
  | { readonly kind: "splitArea"; readonly area: AreaId }
  | { readonly kind: "splitSpace"; readonly space: SpaceId };

export function offerKey(o: Offer): string {
  switch (o.kind) {
    case "splitIdea":
      return `splitIdea:${o.idea}`;
    case "mergeIdea":
      return `mergeIdea:${o.idea}`;
  }
}

// ---- dismissed offers (the text of offers.json)

/** Offer key to the time it was dismissed. */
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

/** Drops dismissals past their snooze, so the file stays small. */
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

function keepsBeingPartly(idea: IdeaView, rules: Rules, utcOffset: number): boolean {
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

// Practice successes count too: being right repeatedly is the signal, whether or not it counted for a level.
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

function neighbour(state: SpaceState, idea: IdeaView): IdeaId | null {
  const area = placeOf(state, idea.id)?.area;
  if (!area || area.ideas.length < 2) return null;
  const here = area.ideas.findIndex((i) => i.id === idea.id);
  const built = area.ideas.find((i) => i.id !== idea.id && idea.buildsOn.includes(i.id));
  return (built ?? area.ideas[here - 1] ?? area.ideas[here + 1])?.id ?? null;
}

/** `utcOffset` (minutes) says where a day ends. */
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

type Says = "tooBig" | "tooSmall";

/** The proposal to show, or why there is none, so the learner is never left with a button that does nothing. */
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

const withPoints = (idea: IdeaView, keyPoints: readonly KeyPointView[]): IdeaView => ({
  ...idea,
  keyPoints: [...keyPoints],
});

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

/** Whether the merge lowers `into`'s level, which the learner is told before they accept. */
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
