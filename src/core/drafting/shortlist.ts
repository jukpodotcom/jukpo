/**
 * The shortlist for bridges: which pairs of ideas, one in the area just opened and one in another Space, are worth
 * asking a model about, worked out here, free, so the model only chooses from a few and a Space with nothing alike
 * costs no call.
 *
 * Hides: how likeness is scored (the words two ideas share, rarer words
 * counting more, in their titles, sentences and key points) and the limits
 * that keep a request small.
 *
 * A bridge joins ideas in different Spaces (the record's bridges are
 * record-wide); inside a Space the links are builds-on, which drafting already
 * makes. What a caller may rely on: the result is a pure function of its
 * arguments (the same Spaces give the same pairs in the same order); every
 * pair has one idea of the opened area and one of another live Space, is not
 * already a bridge in any state (a dismissed one is not asked again) and is not
 * a builds-on; and there are at most `MAX_PAIRS`, at most 3 for any one new
 * idea. No other Space, or nothing alike, is no pair, so no model is asked.
 */
import type { AreaId, IdeaId, SpaceId } from "../ids";
import type { BridgeView } from "../record/record";
import type { AreaView, SpaceState } from "../record/replay";

export interface IdeaRef {
  readonly id: IdeaId;
  readonly title: string;
  readonly area: string;
  readonly areaId: AreaView["id"];
  readonly space: SpaceId;
  readonly spaceTitle: string;
  readonly afterThis: string;
  readonly keyPoints: readonly string[];
}
export interface Candidate {
  readonly a: IdeaRef;
  readonly b: IdeaRef;
  readonly score: number;
}

export const MAX_PAIRS = 12;
const PER_IDEA = 3;
/** The least shared weight worth asking about, and the fewest shared words. */
const MIN_SCORE = 1.5;
const MIN_SHARED = 2;

const STOP = new Set(
  (
    "the and for with that this from into are was were not but can how why what when who which their there than then " +
    "them they have has had its you your our out use used using one two all any may more most each also about over " +
    "under between within without such only just like very many much some other these those been being does did " +
    "done will would should could able make makes made want need needs per via vs"
  ).split(" "),
);

/** The words of a text: lower case, at least 3 letters, without the commonest words, a plural as its singular. */
export function wordsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const word = raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw;
    if (word.length >= 3 && !STOP.has(word)) out.add(word);
  }
  return out;
}

export function shortlist(
  state: SpaceState,
  opened: AreaId,
  others: readonly SpaceState[],
  bridges: readonly BridgeView[],
): Candidate[] {
  const refsOf = (s: SpaceState): IdeaRef[] =>
    s.areas.flatMap((area) =>
      area.ideas.map((idea) => ({
        id: idea.id,
        title: idea.title,
        area: area.title,
        areaId: area.id,
        space: s.id,
        spaceTitle: s.title,
        afterThis: idea.afterThis,
        keyPoints: idea.keyPoints.map((k) => k.text),
      })),
    );
  const fresh = refsOf(state).filter((r) => r.areaId === opened);
  const elsewhere = others.filter((s) => s.id !== state.id && s.status === "live").flatMap(refsOf);
  const refs = [...fresh, ...elsewhere];
  const words = new Map<IdeaId, Set<string>>(
    refs.map((r) => [r.id, wordsOf([r.title, r.title, r.afterThis, ...r.keyPoints].join(" "))]),
  );
  // A word every idea has says nothing; a rare one says a lot.
  const spread = new Map<string, number>();
  for (const set of words.values()) for (const w of set) spread.set(w, (spread.get(w) ?? 0) + 1);
  const weight = (w: string) => Math.log(1 + refs.length / (spread.get(w) ?? 1));

  const buildsOn = new Set<string>();
  for (const area of state.areas)
    for (const idea of area.ideas) for (const on of idea.buildsOnElsewhere) buildsOn.add(pairKey(idea.id, on));
  const taken = new Set(bridges.map((b) => pairKey(b.ends[0], b.ends[1])));

  const found: Candidate[] = [];
  for (const a of fresh) {
    const mine: Candidate[] = [];
    for (const b of elsewhere) {
      const key = pairKey(a.id, b.id);
      if (taken.has(key) || buildsOn.has(key)) continue;
      const theirs = words.get(b.id) ?? new Set<string>();
      const shared = [...(words.get(a.id) ?? [])].filter((w) => theirs.has(w));
      const score = shared.reduce((sum, w) => sum + weight(w), 0);
      if (shared.length >= MIN_SHARED && score >= MIN_SCORE) mine.push({ a, b, score });
    }
    mine.sort((x, y) => y.score - x.score || (x.b.id < y.b.id ? -1 : 1));
    found.push(...mine.slice(0, PER_IDEA));
  }
  return found.sort((x, y) => y.score - x.score || (x.a.id + x.b.id < y.a.id + y.b.id ? -1 : 1)).slice(0, MAX_PAIRS);
}

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
