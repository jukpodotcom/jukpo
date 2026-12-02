/**
 * The outline of a Space: its areas, ideas and key points, what is written beside them, and every edit to them. Hides
 * where a new or moved thing goes and which events a split or merge writes; an edit worked out from a view that has
 * changed meanwhile throws `stale`, and one to a name the Space has throws `taken`.
 */
import { RecordError } from "./context";
import { isDraft, type Draft } from "./events";
import type { Fold } from "./fold";
import { nth } from "./nth";
import { hasPrefix, withPrefix } from "./entity-id";
import { isObject, str } from "./schema";
import type { AreaId, ChecklistId, IdeaId, KeyPointId, MustHaveId, SpaceId, WrongId } from "../ids";
import { copyNote, mergeNotes } from "../notes/notes";
import { spread } from "./positions";
import { ideaIn, ideasOf, keyPointIn, placeOf, UNSORTED, type AreaView, type SpaceState } from "./replay";
import { areaNameTaken, ideaNameTaken } from "./names";
import type {
  AreaChange,
  By,
  ChecklistChange,
  IdeaChange,
  IdeaKind,
  KeyPointChange,
  MustHaveChange,
  Placement,
  SpaceChange,
  WrongChange,
} from "../types";
import { after, placeAmong, room, type Moved } from "./sibling-places";
import type { SpaceAccess } from "./space-access";

/**
 * What a split or merge was worked out from: what each idea (its key points) or area (its ideas) held, and the title
 * and line each part keeps. Checked in the record's queue against the Space as it is on disk then; if anything differs
 * nothing is written and the call throws `RecordError("stale")`.
 */
export interface Held {
  readonly expect?: Readonly<Record<string, readonly string[]>>;
  readonly keeps?: Readonly<Record<string, { readonly title: string; readonly afterThis: string }>>;
}

/** An idea as a draft makes it: its key points and what it builds on come with it. */
export interface NewIdea {
  title: string;
  kind: IdeaKind;
  afterThis?: string;
  /** One question that tests the idea, kept with it. */
  sampleQuestion?: string;
  keyPoints: readonly string[];
  /** Titles of ideas this one builds on. */
  buildsOn?: readonly string[];
  by?: By;
  /**
   * Who wrote the key points, when not who named the idea (an idea the learner adds, whose key points a model drafts).
   */
  keyPointsBy?: By;
}

/** A draft gathered from a change a caller typed loosely: it must have the fields its kind declares. */
const checked = (draft: { kind: string; [field: string]: unknown }): Draft => {
  if (!isDraft(draft)) throw new RecordError("invalid", `The change to ${draft.kind} is not of the shape it needs`);
  return draft;
};

const findArea = (state: SpaceState, area: AreaId): AreaView | undefined => state.areas.find((a) => a.id === area);

/** Edits to a Space's outline. Each runs in the record's queue against the Space as it is on disk then. */
export interface SpaceOutline {
  /**
   * Changes one thing, named by its id; what may change depends on what it is. An idea's change also carries the
   * learner's acts on it (opened, mastered, a take, a size, a card read). Throws `not-found` for an id that is not in
   * this Space; for one deleted elsewhere it does nothing harmful. A title set here is not checked against the others.
   */
  set(space: SpaceId, change: SpaceChange): Promise<void>;
  set(area: AreaId, change: AreaChange): Promise<void>;
  set(idea: IdeaId, change: IdeaChange): Promise<void>;
  set(keyPoint: KeyPointId, change: KeyPointChange): Promise<void>;
  set(mustHave: MustHaveId, change: MustHaveChange): Promise<void>;
  set(wrong: WrongId, change: WrongChange): Promise<void>;
  set(item: ChecklistId, change: ChecklistChange): Promise<void>;
  /** Renames an area or idea to a name no other one has now (names.ts), else throws `taken` and writes nothing. */
  rename(id: AreaId | IdeaId, title: string): Promise<void>;
  /**
   * Deletes an area, idea, key point, must-have, wrong answer or checklist item (and, for an area or idea, what was
   * merged into it). A delete is final.
   */
  remove(id: AreaId | IdeaId | KeyPointId | MustHaveId | WrongId | ChecklistId): Promise<void>;

  /** Adds an area; throws `taken`, and writes nothing, if the Space has an area of that name now (names.ts). */
  addArea(area: { title: string; afterThis?: string; by?: By; at?: Placement }): Promise<AreaId>;
  addIdea(
    area: AreaId,
    idea: { title: string; kind: IdeaKind; afterThis?: string; sampleQuestion?: string; by?: By; at?: Placement },
  ): Promise<IdeaId>;
  addKeyPoint(idea: IdeaId, text: string, opts?: { by?: By; at?: Placement }): Promise<KeyPointId>;
  /** Adds a must-have, a wrong answer or a checklist item after the last. */
  addMustHave(keyPoint: KeyPointId, text: string): Promise<MustHaveId>;
  addWrong(keyPoint: KeyPointId, wrong: { text: string; why: string }): Promise<WrongId>;
  addChecklistItem(idea: IdeaId, text: string): Promise<ChecklistId>;
  /** Records that `idea` builds on `on`; `stopBuildingOn` takes that back. */
  buildOn(idea: IdeaId, on: IdeaId): Promise<void>;
  stopBuildingOn(idea: IdeaId, on: IdeaId): Promise<void>;

  moveArea(area: AreaId, at: Placement): Promise<void>;
  moveIdea(idea: IdeaId, area: AreaId, at?: Placement): Promise<void>;
  moveKeyPoint(keyPoint: KeyPointId, idea: IdeaId, at?: Placement): Promise<void>;

  readonly batch: OutlineBatch;
  readonly reshape: OutlineReshape;
}

/**
 * Writes of many things as one change, all or none, as a model drafts them. Areas go after the last area, ideas after
 * the area's last idea; ideas come with their key points and what they build on (a title that names nothing is left
 * out), and an idea's title the Space already has throws `taken`.
 */
export interface OutlineBatch {
  addAreas(areas: { title: string; afterThis?: string; by?: By }[]): Promise<AreaId[]>;
  /** Throws `not-found` unless the area is live now. */
  addIdeas(area: AreaId, ideas: NewIdea[]): Promise<IdeaId[]>;
  /**
   * The first areas of a Space and the `contexts` its question bank draws on, or null and nothing written if the Space
   * has areas now (another window or device gave it some first).
   */
  fillSpace(
    areas: { title: string; afterThis?: string; by?: By }[],
    contexts?: readonly string[],
  ): Promise<AreaId[] | null>;
  /**
   * The first ideas of an area, or null and nothing written if it has ideas now or is gone. `backlinks` make an idea
   * the Space has build on a new one (by titles); `areaTitle` renames the area first, unless another area has it now.
   */
  fillArea(
    area: AreaId,
    draft: { ideas: NewIdea[]; backlinks?: readonly { from: string; to: string }[]; areaTitle?: string },
  ): Promise<IdeaId[] | null>;
}

/** Splits and merges of areas and ideas: what they hold moves with them, and an idea's note is copied or appended. */
export interface OutlineReshape {
  /**
   * Splits an area into new ones, each taking the listed ideas (in that order); ideas not listed follow the first new
   * area.
   */
  splitArea(
    area: AreaId,
    parts: { title: string; afterThis?: string; ideas: IdeaId[] }[],
    opts?: Held,
  ): Promise<AreaId[]>;
  /** Merges areas into `into`: their ideas follow it, after its own. `into` among `from` is left out. */
  mergeAreas(from: AreaId[], into: AreaId): Promise<void>;
  /**
   * Splits an idea into new ones, each taking the listed key points; the source's note is copied to each. Others follow
   * the first.
   */
  splitIdea(
    idea: IdeaId,
    parts: { title: string; kind?: IdeaKind; afterThis?: string; keyPoints: KeyPointId[] }[],
    opts?: Held,
  ): Promise<IdeaId[]>;
  /**
   * Merges ideas into `into`: their key points follow it, after its own, and their notes are appended to its note.
   * `into` among `from` is left out.
   */
  mergeIdeas(from: IdeaId[], into: IdeaId, opts?: Held): Promise<void>;
}

export function openOutline(s: SpaceAccess): SpaceOutline {
  const { id, ctx, home, mk, change, need, emit } = s;
  /**
   * The events that write drafted ideas into areas (each area's ideas after its own), with their key points and what
   * they build on, and the ids made, in order.
   */
  const ideaDrafts = (
    state: SpaceState,
    fold: Fold,
    targets: { area: AreaId; ideas: readonly NewIdea[] }[],
    backlinks: readonly { from: string; to: string }[],
  ) => {
    const all = targets.flatMap((t) => t.ideas);
    const ids = all.map(() => mk("i"));
    const byTitle = new Map<string, IdeaId>(ideasOf(state).map((i) => [i.title, i.id]));
    // The Space's own ideas, before the new ones are added to the map: a backlink's `from` must be one of these.
    const had = new Map(byTitle);
    const drafts: Draft[] = [];
    let n = 0;
    for (const { area, ideas } of targets) {
      const places = after(fold, ideaOrder(state, area), ideas.length);
      ideas.forEach((idea, at) => {
        const by = idea.by ?? "learner";
        const me = nth(ids, n);
        drafts.push({
          kind: "idea.create",
          idea: me,
          area,
          space: id,
          pos: nth(places, at),
          title: idea.title,
          ideaKind: idea.kind,
          afterThis: idea.afterThis ?? "",
          ...(idea.sampleQuestion ? { sampleQuestion: idea.sampleQuestion } : {}),
          by,
        });
        const slots = spread(idea.keyPoints.length);
        idea.keyPoints.forEach((text, k) =>
          drafts.push({
            kind: "keyPoint.create",
            keyPoint: mk("k"),
            idea: me,
            pos: nth(slots, k),
            text,
            by: idea.keyPointsBy ?? by,
          }),
        );
        byTitle.set(idea.title, me);
        for (const on of idea.buildsOn ?? []) {
          const target = byTitle.get(on);
          if (target && target !== me) drafts.push({ kind: "buildsOn.set", idea: me, on: target, value: true });
        }
        n++;
      });
    }
    for (const { from, to } of backlinks) {
      const existing = had.get(from);
      const added = all.findIndex((i) => i.title === to);
      if (existing && added >= 0)
        drafts.push({ kind: "buildsOn.set", idea: existing, on: nth(ids, added), value: true });
    }
    return { drafts, ids };
  };
  /** Throws `taken`, in its words, for a name the Space has (names.ts). */
  const free = (taken: string | null) => {
    if (taken !== null) throw new RecordError("taken", taken);
  };
  /**
   * Throws `stale` unless every idea and area named in `opts` is live, holds exactly the listed key points or ideas,
   * and has the title and line it keeps.
   */
  const holds = (state: SpaceState, opts: Held | undefined) => {
    const find = (container: string) =>
      hasPrefix("i", container)
        ? ideaIn(state, container)
        : hasPrefix("a", container)
          ? findArea(state, container)
          : undefined;
    const stale = (container: string) =>
      new RecordError("stale", `${container} is not what the change was worked out from`);
    for (const [container, items] of Object.entries(opts?.expect ?? {})) {
      const found = find(container);
      const contents: readonly { id: string }[] | null = found
        ? "keyPoints" in found
          ? found.keyPoints
          : found.ideas
        : null;
      const now = contents?.map((x) => x.id) ?? null;
      if (!now || now.length !== items.length || !items.every((x) => now.includes(x))) throw stale(container);
    }
    for (const [container, kept] of Object.entries(opts?.keeps ?? {})) {
      const found = find(container);
      if (!found || found.title !== kept.title || found.afterThis !== kept.afterThis) throw stale(container);
    }
  };
  const areaOrder = (state: SpaceState) => state.areas.filter((a) => a.id !== UNSORTED).map((a) => a.id);
  const ideaOrder = (state: SpaceState, area: AreaId) => findArea(state, area)?.ideas.map((i) => i.id) ?? [];
  const keyPointOrder = (state: SpaceState, idea: IdeaId) => ideaIn(state, idea)?.keyPoints.map((k) => k.id) ?? [];
  /**
   * The events that move the siblings `room` made way for: areas of this Space, ideas in `area`, key points in `idea`.
   */
  const placeAreas = (moves: readonly Moved[]): Draft[] =>
    moves.map((m) => ({ kind: "area.place", area: withPrefix("a", m.id), space: id, pos: m.pos }));
  const placeIdeas = (area: AreaId, moves: readonly Moved[]): Draft[] =>
    moves.map((m) => ({ kind: "idea.place", idea: withPrefix("i", m.id), area, space: id, pos: m.pos }));
  const placeKeyPoints = (idea: IdeaId, moves: readonly Moved[]): Draft[] =>
    moves.map((m) => ({ kind: "keyPoint.place", keyPoint: withPrefix("k", m.id), idea, pos: m.pos }));

  const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
    Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
  const setThing = (target: string, c: Record<string, unknown>): Promise<void> => {
    if (hasPrefix("s", target)) {
      if (target !== id) return Promise.reject(new RecordError("not-found", `${target} is not this Space`));
      return emit([], () => [
        checked({ kind: "space.set", space: id, set: pick(c, ["title", "kind", "icon", "colour", "contexts"]) }),
      ]);
    }
    if (hasPrefix("a", target)) {
      return emit([target], () => [checked({ kind: "area.set", area: target, set: pick(c, ["title", "afterThis"]) })]);
    }
    if (hasPrefix("i", target)) {
      return emit([target], () => {
        const drafts: Draft[] = [];
        const own = pick(c, ["title", "kind", "afterThis", "sampleQuestion"]);
        if (Object.keys(own).length > 0) drafts.push(checked({ kind: "idea.set", idea: target, set: own }));
        if (c["opened"] === true) drafts.push({ kind: "open", idea: target });
        if (typeof c["mastered"] === "boolean") drafts.push({ kind: "mastered", idea: target, on: c["mastered"] });
        if (typeof c["take"] === "string") drafts.push({ kind: "take", idea: target, text: c["take"] });
        if (c["size"] === "tooBig" || c["size"] === "tooSmall")
          drafts.push({ kind: "size", idea: target, says: c["size"] });
        const progress = c["progress"];
        if (isObject(progress))
          drafts.push(checked({ kind: "read", idea: target, lesson: progress["lesson"], card: progress["card"] }));
        return drafts;
      });
    }
    if (hasPrefix("k", target))
      return emit([target], () => [{ kind: "keyPoint.set", keyPoint: target, text: String(c["text"]) }]);
    if (hasPrefix("m", target))
      return emit([target], () => [{ kind: "mustHave.set", mustHave: target, text: String(c["text"]) }]);
    if (hasPrefix("w", target))
      return emit([target], () => [checked({ kind: "wrong.set", wrong: target, set: pick(c, ["text", "why"]) })]);
    if (hasPrefix("x", target)) return emit([target], () => [{ kind: "tick", item: target, on: c["ticked"] === true }]);
    return Promise.reject(new RecordError("invalid", `${target} cannot be changed`));
  };
  /** Areas after the last, as one change. */
  const newAreas = (state: SpaceState, fold: Fold, areas: { title: string; afterThis?: string; by?: By }[]) => {
    const ids = areas.map(() => mk("a"));
    const places = after(fold, areaOrder(state), areas.length);
    const drafts: Draft[] = areas.map((a, n) => ({
      kind: "area.create" as const,
      area: nth(ids, n),
      space: id,
      pos: nth(places, n),
      title: a.title,
      afterThis: a.afterThis ?? "",
      by: a.by ?? "learner",
    }));
    return { drafts, result: ids };
  };
  /** Drafted ideas after the area's last, as one change, `areaTitle` first unless another area has that name now. */
  const newIdeas = (
    state: SpaceState,
    fold: Fold,
    area: AreaId,
    {
      ideas,
      backlinks = [],
      areaTitle,
    }: { ideas: NewIdea[]; backlinks?: readonly { from: string; to: string }[]; areaTitle?: string },
  ) => {
    // An area removed, split or merged away while the ideas were drafted is still known to the fold, but is not
    // live: nothing goes into it.
    if (!findArea(state, area)) throw new RecordError("not-found", `${area} is no longer in this Space`);
    for (const idea of ideas) free(ideaNameTaken(state, idea.title));
    const { drafts, ids } = ideaDrafts(state, fold, [{ area, ideas }], backlinks);
    const rename: Draft[] =
      areaTitle !== undefined && areaNameTaken(state, areaTitle, area) === null
        ? [{ kind: "area.set", area, set: { title: areaTitle } }]
        : [];
    return { drafts: [...rename, ...drafts], result: ids };
  };
  const batch: OutlineBatch = {
    addAreas: (areas) => change((state, fold) => newAreas(state, fold, areas)),
    fillSpace: (areas, contexts = []) =>
      change((state, fold) => {
        if (state.areas.length > 0) return { drafts: [], result: null };
        const { drafts, result } = newAreas(state, fold, areas);
        if (contexts.length > 0) drafts.push({ kind: "space.set", space: id, set: { contexts: [...contexts] } });
        return { drafts, result };
      }),
    addIdeas: (area, ideas) =>
      change((state, fold) => {
        need(fold, area);
        return newIdeas(state, fold, area, { ideas });
      }),
    fillArea: (area, draft) =>
      change((state, fold) => {
        need(fold, area);
        // The area must be there and empty now: another device may have opened it, or removed it.
        if ((findArea(state, area)?.ideas.length ?? 1) > 0) return { drafts: [], result: null };
        return newIdeas(state, fold, area, draft);
      }),
  };
  const reshape: OutlineReshape = {
    splitArea: (area, parts, opts) => {
      const areas = parts.map(() => mk("a"));
      return change((state, fold) => {
        holds(state, opts);
        need(fold, area, ...parts.flatMap((p) => p.ideas));
        // The new areas take the old one's place, in order: after it, before its next sibling.
        const here = areaOrder(state);
        const { slots, moves } = room(fold, here, here.indexOf(area) + 1, parts.length);
        return {
          drafts: [
            {
              kind: "area.split",
              from: area,
              into: parts.map((part, i) => ({
                area: nth(areas, i),
                pos: nth(slots, i),
                title: part.title,
                afterThis: part.afterThis ?? "",
                ideas: part.ideas.map((idea, j) => ({ idea, pos: nth(spread(part.ideas.length), j) })),
              })),
            },
            ...placeAreas(moves),
          ],
          result: areas,
        };
      });
    },
    mergeAreas: (from, into) =>
      change((state, fold) => {
        need(fold, into, ...from);
        const order = [...ideaOrder(state, into)];
        const moving = from.filter((a) => a !== into).flatMap((a) => ideaOrder(state, a));
        const pos = after(fold, order, moving.length);
        return {
          drafts: [
            {
              kind: "area.merge",
              from: from.filter((a) => a !== into),
              into,
              ideas: moving.map((idea, i) => ({ idea, pos: nth(pos, i) })),
            },
          ],
          result: undefined,
        };
      }),

    splitIdea: (idea, parts, opts) => {
      const ideas = parts.map(() => mk("i"));
      return change((state, fold) => {
        holds(state, opts);
        need(fold, idea, ...parts.flatMap((p) => p.keyPoints));
        const place = placeOf(state, idea);
        const source = place?.idea;
        const order = place?.area.ideas.map((i) => i.id) ?? [];
        const { slots, moves } = room(fold, order, order.indexOf(idea) + 1, parts.length);
        return {
          drafts: [
            {
              kind: "idea.split",
              from: idea,
              into: parts.map((part, i) => ({
                idea: nth(ideas, i),
                pos: nth(slots, i),
                title: part.title,
                kind: part.kind ?? source?.kind ?? "concept",
                afterThis: part.afterThis ?? "",
                keyPoints: part.keyPoints.map((keyPoint, j) => ({
                  keyPoint,
                  pos: nth(spread(part.keyPoints.length), j),
                })),
              })),
            },
            ...(place && place.area.id !== UNSORTED ? placeIdeas(place.area.id, moves) : []),
          ],
          result: ideas,
          after: async () => {
            for (const to of ideas) await copyNote(ctx.port, home, idea, to);
          },
        };
      });
    },
    mergeIdeas: (from, into, opts) =>
      change((state, fold) => {
        holds(state, opts);
        need(fold, into, ...from);
        const sources = from.filter((i) => i !== into);
        const moving = sources.flatMap((i) => keyPointOrder(state, i));
        const pos = after(fold, keyPointOrder(state, into), moving.length);
        const title = (i: IdeaId) => ideaIn(state, i)?.title ?? fold.entities.get(i)?.get("title", str) ?? "";
        return {
          drafts: [
            {
              kind: "idea.merge",
              from: sources,
              into,
              keyPoints: moving.map((keyPoint, i) => ({ keyPoint, pos: nth(pos, i) })),
            },
          ],
          result: undefined,
          after: () =>
            mergeNotes(
              ctx.port,
              home,
              { idea: into, title: title(into) },
              sources.map((idea) => ({ idea, title: title(idea) })),
            ),
        };
      }),
  };
  return {
    set: (target: string, changes: object) => setThing(target, { ...changes }),
    rename: (target, title) =>
      emit([target], (_fold, state) =>
        hasPrefix("a", target)
          ? (free(areaNameTaken(state, title, target)), [{ kind: "area.set", area: target, set: { title } }])
          : (free(ideaNameTaken(state, title, target)), [{ kind: "idea.set", idea: target, set: { title } }]),
      ),
    remove: (target) => {
      const deletion = (x: string): Draft | null =>
        hasPrefix("a", x)
          ? { kind: "area.delete", area: x }
          : hasPrefix("i", x)
            ? { kind: "idea.delete", idea: x }
            : hasPrefix("k", x)
              ? { kind: "keyPoint.delete", keyPoint: x }
              : hasPrefix("m", x)
                ? { kind: "mustHave.delete", mustHave: x }
                : hasPrefix("w", x)
                  ? { kind: "wrong.delete", wrong: x }
                  : hasPrefix("x", x)
                    ? { kind: "checklist.delete", item: x }
                    : null;
      if (deletion(target) === null) return Promise.reject(new RecordError("invalid", `${target} cannot be removed`));
      // Deleting what others were merged into deletes them too, so that a merge target deleted later does not bring
      // them back.
      return emit([target], (fold) =>
        [target, ...(hasPrefix("a", target) || hasPrefix("i", target) ? fold.mergedInto(target) : [])].flatMap(
          (x) => deletion(x) ?? [],
        ),
      );
    },
    addArea: ({ title, afterThis = "", by = "learner", at }) => {
      const area = mk("a");
      return change((state, fold) => {
        free(areaNameTaken(state, title));
        const { pos, moves } = placeAmong(fold, areaOrder(state), at);
        return {
          drafts: [{ kind: "area.create", area, space: id, pos, title, afterThis, by }, ...placeAreas(moves)],
          result: area,
        };
      });
    },
    moveArea: (area, at) =>
      change((state, fold) => {
        need(fold, area);
        const { pos, moves } = placeAmong(fold, areaOrder(state), at, area);
        return { drafts: [{ kind: "area.place", area, space: id, pos }, ...placeAreas(moves)], result: undefined };
      }),

    addIdea: (area, { title, kind, afterThis = "", sampleQuestion, by = "learner", at }) => {
      const idea = mk("i");
      return change((state, fold) => {
        need(fold, area);
        const { pos, moves } = placeAmong(fold, ideaOrder(state, area), at);
        return {
          drafts: [
            {
              kind: "idea.create",
              idea,
              area,
              space: id,
              pos,
              title,
              ideaKind: kind,
              afterThis,
              ...(sampleQuestion !== undefined ? { sampleQuestion } : {}),
              by,
            },
            ...placeIdeas(area, moves),
          ],
          result: idea,
        };
      });
    },
    moveIdea: (idea, area, at) =>
      change((state, fold) => {
        need(fold, idea, area);
        const { pos, moves } = placeAmong(fold, ideaOrder(state, area), at, idea);
        return {
          drafts: [{ kind: "idea.place", idea, area, space: id, pos }, ...placeIdeas(area, moves)],
          result: undefined,
        };
      }),
    buildOn: (idea, on) => emit([idea], () => [{ kind: "buildsOn.set", idea, on, value: true }]),
    stopBuildingOn: (idea, on) => emit([idea], () => [{ kind: "buildsOn.set", idea, on, value: false }]),

    addKeyPoint: (idea, text, { by = "learner", at } = {}) => {
      const keyPoint = mk("k");
      return change((state, fold) => {
        need(fold, idea);
        const { pos, moves } = placeAmong(fold, keyPointOrder(state, idea), at);
        return {
          drafts: [{ kind: "keyPoint.create", keyPoint, idea, pos, text, by }, ...placeKeyPoints(idea, moves)],
          result: keyPoint,
        };
      });
    },
    moveKeyPoint: (keyPoint, idea, at) =>
      change((state, fold) => {
        need(fold, keyPoint, idea);
        const { pos, moves } = placeAmong(fold, keyPointOrder(state, idea), at, keyPoint);
        return {
          drafts: [{ kind: "keyPoint.place", keyPoint, idea, pos }, ...placeKeyPoints(idea, moves)],
          result: undefined,
        };
      }),
    // Criteria and checklist items have no event that moves them: a new one goes after the last, which no tie can get
    // past.
    addMustHave: (keyPoint, text) => {
      const mustHave = mk("m");
      return change(
        (state, fold) => (
          need(fold, keyPoint),
          {
            drafts: [
              {
                kind: "mustHave.create",
                mustHave,
                keyPoint,
                pos: nth(after(fold, keyPointIn(state, keyPoint)?.mustHaves.map((m) => m.id) ?? [], 1), 0),
                text,
              },
            ],
            result: mustHave,
          }
        ),
      );
    },
    addWrong: (keyPoint, { text, why }) => {
      const wrong = mk("w");
      return change(
        (state, fold) => (
          need(fold, keyPoint),
          {
            drafts: [
              {
                kind: "wrong.create",
                wrong,
                keyPoint,
                pos: nth(after(fold, keyPointIn(state, keyPoint)?.wrongs.map((w) => w.id) ?? [], 1), 0),
                text,
                why,
              },
            ],
            result: wrong,
          }
        ),
      );
    },
    addChecklistItem: (idea, text) => {
      const item = mk("x");
      return change(
        (state, fold) => (
          need(fold, idea),
          {
            drafts: [
              {
                kind: "checklist.create",
                item,
                idea,
                pos: nth(after(fold, ideaIn(state, idea)?.checklist.map((c) => c.id) ?? [], 1), 0),
                text,
              },
            ],
            result: item,
          }
        ),
      );
    },
    batch,
    reshape,
  };
}
