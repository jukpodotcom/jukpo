/**
 * The raw fold of a Space's events: what the events say, before any repair.
 * It is a join of facts, not a sequence of steps: each fact is kept in a form
 * where the order events are added in cannot matter, so the same set of events
 * gives the same fold however it arrives, in pieces, late or twice.
 *
 * Hides: how each kind of event becomes a fact. What the rest of the core may
 * rely on:
 * - A **register** (an entity's field) keeps the value of the latest event in
 *   the total order (`compareEvents`) that set it.
 * - An **entity** exists once any `create` of it is in the fold, and stops for
 *   good once any delete of it is; its registers are kept either way. An event
 *   about an entity whose create has not arrived is stored and inert.
 * - A **retirement** (a split or merge) names successors; of several, the
 *   earliest in the order stands.
 * - Evidence, lessons, questions and the learner's acts are kept as sets of
 *   events; their derived meaning is computed from the whole set (replay.ts).
 * - A repeated event id is dropped: an event is one element of a set.
 *
 * `add` is cheap and `version` moves with every change, to a number no fold
 * has had before, so a reader can keep what it derived until the version
 * moves, even across a fold dropped and read afresh. Nothing here reads a file
 * or a clock.
 */
import type { EventId, QuestionId, SpaceId } from "../ids";
import { spread } from "./positions";
import { either, id, nul, obj, str, type Schema } from "./schema";
import { compareEvents, unpack, type By, type EventOf, type Parsed, type SingleEvent, type Stamp } from "./events";

const later = (a: Stamp, b: Stamp) => compareEvents(a, b) > 0;

/**
 * Every fold's versions come from this one count: a scope read afresh (after an erasure, record.ts) never repeats one
 * its dropped fold had.
 */
let versions = 0;

interface Reg {
  readonly s: Stamp;
  readonly v: unknown;
}

export class Entity {
  /** The earliest create of this entity in the fold. */
  created: Stamp | null = null;
  by: By | null = null;
  /** The thing this was made from by a split (its successor chain's other end). */
  origin: string | null = null;
  deleted: Stamp | null = null;
  /** Set by `Fold.settle`, never by an event directly: the retirement that stands, if any. */
  retired: { s: Stamp; into: string[]; merge: boolean } | null = null;
  /**
   * The split that made this (a successor), if one did: when that split lost, an empty successor is hidden (see
   * replay).
   */
  via: EventId | null = null;
  readonly fields = new Map<string, Reg>();
  /**
   * A placement made by a split or merge that stands (set by `Fold.settle`), competing with `place` as any later write
   * does.
   */
  moved: Reg | null = null;
  /** What `field` holds now, if it is a `kind`; a standing split or merge's placement is a later write of `place`. */
  get<T>(field: string, kind: Schema<T>): T | undefined {
    const reg = this.fields.get(field);
    const value = field === "place" && this.moved && (!reg || later(this.moved.s, reg.s)) ? this.moved.v : reg?.v;
    return kind.check(value) ? value : undefined;
  }
  /** What the entity's own `field` register holds, whatever a split or merge placed; if it is a `kind`. */
  own<T>(field: string, kind: Schema<T>): T | undefined {
    const value = this.fields.get(field)?.v;
    return kind.check(value) ? value : undefined;
  }
}

/**
 * The value of every `place` register: where a thing is, as its parent and a position. A null parent means "where my
 * origin is" (a thing made by a split).
 */
export type PlaceIn<P extends string> = {
  parent: P | null;
  pos: string;
  /**
   * For an idea: the Space it was made or placed in (or whose log said so), where it shows if its area is not here.
   */
  space?: SpaceId;
};

export const placeIn: Schema<PlaceIn<string>> = obj({ parent: either(str, nul), pos: str }, { space: id("s") });

export class Fold {
  readonly entities = new Map<string, Entity>();
  readonly lessons = new Map<string, EventOf<"lesson.set">[]>();
  readonly questions = new Map<QuestionId, EventOf<"question.add">>();
  readonly retiredQuestions = new Map<QuestionId, EventOf<"question.retire">>();
  readonly attempts = new Map<EventId, EventOf<"attempt">>();
  readonly grades = new Map<EventId, EventOf<"grade">[]>();
  readonly disputes = new Map<EventId, EventOf<"dispute">[]>();
  readonly reports: EventOf<"report">[] = [];
  /** Every `read`, not only the latest: replay needs the time each card was first read. */
  readonly reads: EventOf<"read">[] = [];
  readonly checks: EventOf<"checked">[] = [];
  readonly highlights = new Map<EventId, EventOf<"highlight">>();
  readonly unhighlighted = new Set<EventId>();
  /** The latest `margin` of each highlight: the words beside it now. */
  readonly margins = new Map<EventId, EventOf<"margin">>();
  /** `space.merge` events: the sources each target reads. */
  /**
   * Every pair of Spaces a `space.split` or `space.merge` links, whether or not the retirement stands: a Space's
   * lineage is its connected component.
   */
  private readonly links = new Map<SpaceId, Set<SpaceId>>();
  /** `space.split` events: the successors each source was split into. */
  private readonly retirements: {
    id: string;
    into: string[];
    s: Stamp;
    merge: boolean;
    moves: { id: string; parent: string; pos: string }[];
  }[] = [];
  /** Events whose retirement stands (set by `settle`). */
  private standingEvents = new Set<EventId>();
  /** Spaces that have an event in their own log (needs the log each line was read from). */
  private readonly logged = new Set<SpaceId>();
  private settledAt = -1;
  readonly splitInto = new Map<SpaceId, Set<SpaceId>>();
  /**
   * Every Space each Space was split or merged into, by any event, whether or not the retirement stands: what reads its
   * logs.
   */
  private readonly named = new Map<SpaceId, Set<SpaceId>>();
  /** An event of a kind or version this app does not know, with `map: true`, was seen: the Space is read-only. */
  unknownStructural = false;
  /** Moved by every change, never to a number any fold had; a derived view is current while it has not moved. */
  version = ++versions;
  private readonly seen = new Set<EventId>();

  has(id: EventId): boolean {
    return this.seen.has(id);
  }

  /** Adds a parsed line; true if it changed the fold. */
  add(parsed: Parsed): boolean {
    if (parsed.kind === "skip") return false;
    if (parsed.kind === "unknown") {
      const changed = parsed.structural && !this.unknownStructural;
      if (parsed.structural) this.unknownStructural = true;
      if (changed) this.version = ++versions;
      return changed;
    }
    const e = parsed.event;
    // Every copy of an event marks the log it was read from, so what a Space "has in its own log" does not depend on
    // which copy came first.
    const newLog = parsed.log !== undefined && !this.logged.has(parsed.log);
    if (parsed.log) this.logged.add(parsed.log);
    if (this.seen.has(e.id)) {
      if (newLog) this.version = ++versions; // what a Space has in its own log changed, though no new event did
      return newLog;
    }
    this.seen.add(e.id);
    for (const part of unpack(e)) this.apply(part, parsed.log);
    this.version = ++versions;
    return true;
  }

  private ent(id: string): Entity {
    let e = this.entities.get(id);
    if (!e) this.entities.set(id, (e = new Entity()));
    return e;
  }
  private set(id: string, field: string, value: unknown, ev: Stamp) {
    const e = this.ent(id);
    const old = e.fields.get(field);
    if (!old || later(ev, old.s)) e.fields.set(field, { s: ev, v: value });
  }
  private create(id: string, ev: Stamp, fields: Record<string, unknown>, by?: By, origin?: string, bySplit = false) {
    const e = this.ent(id);
    if (!e.created || later(e.created, ev)) {
      e.created = ev;
      e.by = by ?? null;
      e.origin = origin ?? null;
      e.via = bySplit ? ev.id : null;
    }
    for (const [field, value] of Object.entries(fields)) if (value !== undefined) this.set(id, field, value, ev);
  }
  private del(id: string, ev: Stamp) {
    const e = this.ent(id);
    if (!e.deleted || later(e.deleted, ev)) e.deleted = ev;
  }
  /** A retirement and the placements it makes: both take effect only if the retirement stands (see `settle`). */
  private retire(
    id: string,
    into: string[],
    ev: Stamp,
    merge: boolean,
    moves: { id: string; parent: string; pos: string }[] = [],
  ) {
    this.ent(id);
    for (const m of moves) this.ent(m.id);
    this.retirements.push({ id, into, s: ev, merge, moves });
  }

  /**
   * Decides which retirements stand, as a function of the whole set of them:
   * in the total order, a retirement is ignored if its source is already
   * retired, or if following successors from it comes back to its source (a
   * loop, so crossed merges lose only the later); and a retirement whose
   * successor chain ends at a deleted entity is dropped, so a merge into
   * something another device deleted leaves its source live. Called by the
   * reader of the fold before it looks at `retired`.
   */
  settle() {
    if (this.settledAt === this.version) return;
    this.settledAt = this.version;
    const standing = new Map<
      string,
      { s: Stamp; into: string[]; merge: boolean; moves: { id: string; parent: string; pos: string }[] }
    >();
    for (const r of [...this.retirements].sort((a, b) => compareEvents(a.s, b.s))) {
      if (standing.has(r.id)) continue;
      const seen = new Set<string>();
      let cur: string | undefined = r.into[0];
      let loops = false;
      while (cur !== undefined && !seen.has(cur)) {
        if (cur === r.id) loops = true;
        seen.add(cur);
        cur = standing.get(cur)?.into[0];
      }
      if (!loops) standing.set(r.id, { s: r.s, into: r.into, merge: r.merge, moves: r.moves });
    }
    const endsDeleted = (into: string[]) => {
      const seen = new Set<string>();
      for (
        let cur: string | undefined = into[0];
        cur !== undefined && !seen.has(cur);
        cur = standing.get(cur)?.into[0]
      ) {
        if (this.entities.get(cur)?.deleted) return true;
        seen.add(cur);
      }
      return false;
    };
    // Only a merge gives way to a deletion: a split is never undone because one successor was deleted.
    for (const [id, r] of [...standing]) if (r.merge && endsDeleted(r.into)) standing.delete(id);
    for (const [id, e] of this.entities) {
      const standingRetirement = standing.get(id);
      e.retired = standingRetirement
        ? { s: standingRetirement.s, into: standingRetirement.into, merge: standingRetirement.merge }
        : null;
      e.moved = null;
    }
    this.standingEvents = new Set([...standing.values()].map((r) => r.s.id));
    for (const r of standing.values()) {
      for (const m of r.moves) {
        const e = this.ent(m.id);
        if (!e.moved || later(r.s, e.moved.s)) e.moved = { s: r.s, v: { parent: m.parent, pos: m.pos } };
      }
    }
  }
  /** Whether the retirement made by this event stands (after `settle`). */
  stands(event: EventId): boolean {
    return this.standingEvents.has(event);
  }

  /**
   * The entities merged, directly or through others, into `target` (after `settle`): what deleting `target` must delete
   * with it.
   */
  mergedInto(target: string): string[] {
    const out = new Set<string>();
    const queue = [target];
    for (let cur = queue.pop(); cur !== undefined; cur = queue.pop()) {
      for (const [id, e] of this.entities) {
        if (e.retired?.merge && e.retired.into[0] === cur && !out.has(id) && id !== target) {
          out.add(id);
          queue.push(id);
        }
      }
    }
    return [...out];
  }

  /** The Space has an event in its own log. */
  hasOwnEvents(space: SpaceId): boolean {
    return this.logged.has(space);
  }

  private changes(id: string, set: Record<string, unknown>, ev: Stamp) {
    for (const [field, value] of Object.entries(set)) if (value !== undefined) this.set(id, field, value, ev);
  }

  private apply(e: SingleEvent, log: SpaceId | undefined): void {
    const place = <P extends string>(parent: P | null, pos: string, space?: SpaceId): PlaceIn<P> => ({
      parent,
      pos,
      ...(space ? { space } : {}),
    });
    switch (e.kind) {
      // ---- Spaces
      case "space.create":
        return this.create(e.space, e, { title: e.title, kind: e.spaceKind });
      case "space.set":
        return this.changes(e.space, e.set, e);
      case "space.delete":
        return this.del(e.space, e);
      // The register is true while archived, null once unarchived; when it was archived is the register's own place in
      // the order.
      case "space.archive":
        return this.set(e.space, "archived", true, e);
      case "space.unarchive":
        return this.set(e.space, "archived", null, e);
      case "space.split": {
        const sibs = e.into.map((into) => {
          const pos = spread(into.areas.length);
          return into.areas.map((area, i) => ({ id: area, parent: into.space, pos: pos[i] ?? "i" }));
        });
        this.retire(
          e.from,
          e.into.map((i) => i.space),
          e,
          false,
          sibs.flat(),
        );
        const siblings = this.splitInto.get(e.from) ?? new Set<SpaceId>();
        for (const into of e.into) {
          siblings.add(into.space);
          this.link(e.from, into.space);
          this.name(e.from, into.space);
        }
        this.splitInto.set(e.from, siblings);
        for (const into of e.into) {
          // The successor exists from this event on; its folder is made by its first write.
          this.create(into.space, e, { title: into.title, kind: into.spaceKind }, undefined, undefined, true);
        }
        return;
      }
      case "space.merge": {
        for (const from of e.from) this.retire(from, [e.into], e, true);
        for (const from of e.from) this.link(from, e.into);
        for (const from of e.from) if (from !== e.into) this.name(from, e.into);
        return;
      }
      case "overview.set":
        return this.set(e.space, "overview", { file: e.file, by: e.by }, e);
      // ---- Areas
      case "area.create":
        return this.create(e.area, e, { title: e.title, afterThis: e.afterThis, place: place(e.space, e.pos) }, e.by);
      case "area.set":
        return this.changes(e.area, e.set, e);
      case "area.place":
        return this.set(e.area, "place", place(e.space, e.pos), e);
      case "area.delete":
        return this.del(e.area, e);
      case "area.split": {
        this.retire(
          e.from,
          e.into.map((i) => i.area),
          e,
          false,
          e.into.flatMap((into) => into.ideas.map((idea) => ({ id: idea.idea, parent: into.area, pos: idea.pos }))),
        );
        for (const into of e.into)
          this.create(
            into.area,
            e,
            { title: into.title, afterThis: into.afterThis, place: place(null, into.pos) },
            undefined,
            e.from,
            true,
          );
        return;
      }
      case "area.merge": {
        const moves = e.ideas.map((idea) => ({ id: idea.idea, parent: e.into, pos: idea.pos }));
        for (const from of e.from) this.retire(from, [e.into], e, true, moves);
        return;
      }
      // ---- Ideas
      case "idea.create":
        return this.create(
          e.idea,
          e,
          {
            title: e.title,
            kind: e.ideaKind,
            afterThis: e.afterThis,
            sampleQuestion: e.sampleQuestion,
            place: place(e.area, e.pos, e.space ?? log),
          },
          e.by,
        );
      case "idea.set":
        return this.changes(e.idea, e.set, e);
      case "idea.place":
        return this.set(e.idea, "place", place(e.area, e.pos, e.space ?? log), e);
      case "idea.delete":
        return this.del(e.idea, e);
      case "idea.split": {
        this.retire(
          e.from,
          e.into.map((i) => i.idea),
          e,
          false,
          e.into.flatMap((into) => into.keyPoints.map((kp) => ({ id: kp.keyPoint, parent: into.idea, pos: kp.pos }))),
        );
        for (const into of e.into)
          this.create(
            into.idea,
            e,
            { title: into.title, kind: into.kind, afterThis: into.afterThis, place: place(null, into.pos, log) },
            undefined,
            e.from,
            true,
          );
        return;
      }
      case "idea.merge": {
        const moves = e.keyPoints.map((kp) => ({ id: kp.keyPoint, parent: e.into, pos: kp.pos }));
        for (const from of e.from) this.retire(from, [e.into], e, true, moves);
        return;
      }
      case "buildsOn.set":
        return this.set(`${e.idea}>${e.on}`, "on", e.value, e);
      // ---- Key points and their criteria
      case "keyPoint.create":
        return this.create(e.keyPoint, e, { text: e.text, place: place(e.idea, e.pos) }, e.by);
      case "keyPoint.set":
        return this.set(e.keyPoint, "text", e.text, e);
      case "keyPoint.place":
        return this.set(e.keyPoint, "place", place(e.idea, e.pos), e);
      case "keyPoint.delete":
        return this.del(e.keyPoint, e);
      case "mustHave.create":
        return this.create(e.mustHave, e, {
          text: e.text,
          place: place(e.keyPoint, e.pos),
          ...(e.lesson ? { lesson: e.lesson } : {}),
        });
      case "mustHave.set":
        return this.set(e.mustHave, "text", e.text, e);
      case "mustHave.delete":
        return this.del(e.mustHave, e);
      case "wrong.create":
        return this.create(e.wrong, e, {
          text: e.text,
          why: e.why,
          place: place(e.keyPoint, e.pos),
          ...(e.lesson ? { lesson: e.lesson } : {}),
        });
      case "wrong.set":
        return this.changes(e.wrong, e.set, e);
      case "wrong.delete":
        return this.del(e.wrong, e);
      case "checklist.create":
        return this.create(e.item, e, { text: e.text, place: place(e.idea, e.pos) });
      case "checklist.delete":
        return this.del(e.item, e);
      // ---- Lessons and questions
      case "lesson.set": {
        const list = this.lessons.get(e.idea) ?? [];
        list.push(e);
        this.lessons.set(e.idea, list);
        return;
      }
      case "question.add": {
        const old = this.questions.get(e.question.id);
        if (!old || later(old, e)) this.questions.set(e.question.id, e);
        return;
      }
      case "question.retire": {
        const old = this.retiredQuestions.get(e.question);
        if (!old || later(old, e)) this.retiredQuestions.set(e.question, e);
        return;
      }
      // ---- Bridges
      case "bridge.add":
        return this.create(e.bridge, e, { sentence: e.sentence, state: "suggested", ends: e.ends }, e.by);
      case "bridge.set":
        return this.changes(e.bridge, e.set, e);
      case "bridge.delete":
        return this.del(e.bridge, e);
      // ---- Evidence and the learner's acts
      case "attempt":
        this.attempts.set(e.id, e);
        return;
      case "grade":
        return this.append(this.grades, e.attempt, e);
      case "dispute":
        return this.append(this.disputes, e.attempt, e);
      case "report":
        this.reports.push(e);
        return;
      case "open":
        return this.set(e.idea, "opened", true, e);
      case "read":
        this.reads.push(e);
        return this.set(e.idea, "progress", { lesson: e.lesson, card: e.card }, e);
      case "checked":
        this.checks.push(e);
        return;
      case "mastered":
        return this.set(e.idea, "mastered", e.on, e);
      case "take":
        return this.set(e.idea, "take", e.text, e);
      case "tick":
        return this.set(e.item, "ticked", e.on, e);
      case "highlight":
        this.highlights.set(e.id, e);
        return;
      case "unhighlight":
        this.unhighlighted.add(e.highlight);
        return;
      case "margin": {
        const was = this.margins.get(e.highlight);
        if (!was || later(e, was)) this.margins.set(e.highlight, e);
        return;
      }
      case "size":
        return this.set(e.idea, "size", e.says, e);
    }
  }

  private append<T>(into: Map<EventId, T[]>, key: EventId, value: T) {
    const list = into.get(key) ?? [];
    list.push(value);
    into.set(key, list);
  }

  private name(from: SpaceId, into: SpaceId) {
    this.named.set(from, (this.named.get(from) ?? new Set()).add(into));
  }

  /**
   * The Spaces `space` was split or merged into by any event in the fold, standing or not: each reads its logs, so it
   * cannot be erased before them.
   */
  successorsOf(space: SpaceId): SpaceId[] {
    return [...(this.named.get(space) ?? [])];
  }

  private link(a: SpaceId, b: SpaceId) {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const)
      this.links.set(x, (this.links.get(x) ?? new Set()).add(y));
  }

  /**
   * The rest of `space`'s replay set: its whole lineage, every Space linked
   * to it by any split or merge in either direction, transitively, including
   * the ones whose retirement lost. An event about a thing that ends up here
   * may sit in any of their logs; the view keeps what is placed here.
   */
  lineageOf(space: SpaceId): SpaceId[] {
    const out = new Set<SpaceId>();
    const queue = [space];
    for (let cur = queue.pop(); cur !== undefined; cur = queue.pop()) {
      for (const next of this.links.get(cur) ?? []) {
        if (next !== space && !out.has(next)) {
          out.add(next);
          queue.push(next);
        }
      }
    }
    return [...out];
  }
}
