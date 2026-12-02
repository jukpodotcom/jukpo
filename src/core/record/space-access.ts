/**
 * How every part of a Space's handle reads and writes it: in the record's queue, against what is on disk now, and
 * only while the Space may be written (`writeRefusal`, context.ts). Hides the queue, the refresh before each read and
 * the append that plans its events from the Space as the append reads it.
 */
import { RecordError, writeRefusal, type Ctx } from "./context";
import { spaceHome, type Scope } from "./log";
import type { Draft, Event } from "./events";
import type { Fold } from "./fold";
import { newId, type EventId, type Id, type SpaceId } from "../ids";
import { belongsTo, view, type SpaceState } from "./replay";
import type { Rules } from "../learning/rules";

export interface Plan<T> {
  drafts: Draft[];
  result: T | ((events: Event[]) => T);
  /**
   * What follows the write (a split's or merge's notes). It cannot undo the change, so its failure is not the change's
   * (see space.ts's opening comment).
   */
  after?: () => Promise<void>;
}

const isFromEvents = <T>(result: T | ((events: Event[]) => T)): result is (events: Event[]) => T =>
  typeof result === "function";

export type Mk = <P extends string>(prefix: P) => Id<P>;

/** One Space's reads and writes, shared by the parts of its handle (space.ts). */
export interface SpaceAccess {
  readonly id: SpaceId;
  readonly ctx: Ctx;
  readonly rules: Rules;
  /** The Space's own folder: where its notes and generated content are written. */
  readonly home: string;
  /** Every folder the Space's events and content are read from. */
  homes(): string[];
  /** Makes a new id. */
  readonly mk: Mk;
  /** The Space as its fold holds it now, nothing read from disk; called only in the record's queue. */
  current(): SpaceState;
  /** Reads what is on disk now, then runs `job` with the Space and its fold, in the record's queue. */
  read<T>(job: (state: SpaceState, fold: Fold) => Promise<T> | T): Promise<T>;
  /** Like `read`, but the Space must be writable (`writeRefusal`): a write of its notes. */
  write<T>(job: (state: SpaceState, fold: Fold) => Promise<T> | T): Promise<T>;
  /**
   * The one way a Space's events are written. `plan` works out what to append from the Space as the append reads it,
   * once it is writable, and says what to return and what follows the write.
   */
  change<T>(plan: (state: SpaceState, fold: Fold) => Plan<T> | Promise<Plan<T>>): Promise<T>;
  /** Throws `not-found` unless every one of `ids` is a thing of this Space (a deleted one still is). */
  need(fold: Fold, ...ids: string[]): void;
  /** Throws `not-found` unless `event` is an attempt or highlight of this Space. */
  needEvent(fold: Fold, event: EventId, kind: "attempt" | "highlight"): void;
  /** Appends the events it is given, once every one of `ids` is a thing of this Space. */
  emit(ids: string[], drafts: (fold: Fold, state: SpaceState) => Draft[]): Promise<void>;
}

export function openAccess(ctx: Ctx, id: SpaceId, rules: Rules): SpaceAccess {
  const scope = (): Scope => ctx.scope(id);
  const mk = <P extends string>(prefix: P): Id<P> => newId(prefix, ctx.port.random);
  let cache: { version: number; state: SpaceState } | null = null;

  const current = (): SpaceState => {
    const s = scope();
    if (!cache || cache.version !== s.fold.version) cache = { version: s.fold.version, state: view(s.fold, id, rules) };
    return cache.state;
  };

  const read = <T>(job: (state: SpaceState, fold: Fold) => Promise<T> | T): Promise<T> =>
    ctx.serial(async () => {
      await scope().refresh();
      return job(current(), scope().fold);
    });

  const write = <T>(job: (state: SpaceState, fold: Fold) => Promise<T> | T): Promise<T> =>
    read((state, fold) => {
      const refused = writeRefusal(ctx.frozen, state);
      if (refused) throw refused;
      return job(state, fold);
    });

  /**
   * The one way a Space's events are written. `plan` works out what to append from the Space as the append reads it,
   * just before the write (`Scope.append`), once it is writable (`writeRefusal`, asked here for every change, so no
   * edit can be written into a Space another device archived meanwhile); it says what to return (a value, or a function
   * of the events as written) and what to do once they are written (notes follow a split or a merge).
   */
  const change = <T>(plan: (state: SpaceState, fold: Fold) => Plan<T> | Promise<Plan<T>>): Promise<T> =>
    ctx.serial(async () => {
      let planned!: Plan<T>;
      const events = await scope().append(() => {
        const state = current();
        const refused = writeRefusal(ctx.frozen, state);
        if (refused) throw refused;
        const made = plan(state, scope().fold);
        // A plan that waits (a file written first) stays one: the append reads again after it (`Scope.append`).
        if (made instanceof Promise) return made.then((p) => (planned = p).drafts);
        return (planned = made).drafts;
      });
      // Written: what follows cannot unwrite it, and what the notes show does not depend on it (space.ts's opening
      // comment).
      await planned.after?.().catch(() => undefined);
      return isFromEvents(planned.result) ? planned.result(events) : planned.result;
    });

  /**
   * Throws unless every one of `ids` is a thing of this Space now (a deleted one still is; one of a sibling in the
   * lineage, or never seen, is not).
   */
  const need = (fold: Fold, ...ids: string[]) => {
    for (const x of ids) if (!belongsTo(fold, id, x)) throw new RecordError("not-found", `${x} is not in this Space`);
  };
  /**
   * Throws unless `event` is an attempt or highlight of this Space: an attempt belongs if any of its key points does
   * (evidence shows by key point).
   */
  const needEvent = (fold: Fold, event: EventId, kind: "attempt" | "highlight") => {
    const owned =
      kind === "attempt"
        ? (fold.attempts.get(event)?.keyPoints ?? []).some((k) => belongsTo(fold, id, k))
        : belongsTo(fold, id, fold.highlights.get(event)?.idea ?? "");
    if (!owned) throw new RecordError("not-found", `${event} is not in this Space`);
  };
  const emit = (ids: string[], drafts: (fold: Fold, state: SpaceState) => Draft[]) =>
    change((state, fold) => {
      need(fold, ...ids);
      return { drafts: drafts(fold, state), result: undefined };
    });
  const homes = () => scope().homes;
  const home = spaceHome(id);
  return { id, ctx, rules, home, homes, mk, current, read, write, change, need, needEvent, emit };
}
