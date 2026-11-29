/**
 * The record/ folder owns the learning record on disk and what it means: the
 * event catalogue and its checks (events, schema), the logs and their clock
 * (log, calendar), the fold and replay that turn events into a Space (fold,
 * replay, positions), one Space's changes (space), the hash that names a
 * generated file (sha256), the one line a learner adds to a report (note),
 * erasure (erase) and a Space it stranded (stranded), the open record's shared
 * queue (context), what a Space's colour is (colour), and readings of it
 * (history, home). The rest of the core opens the record through this
 * module and changes a Space through its handle.
 *
 * The learning record: the one module the UI uses to open the record, list,
 * create, split, merge and delete Spaces, hold the bridges between them, and
 * (through a `SpaceHandle`, space.ts) read and change one Space.
 *
 * The interface, written first
 * ----------------------------
 *   const record = await openRecord(port);
 *   record.id, record.device, record.readOnly, record.deviceNotice()
 *   const reading = await record.read()                // one pass: every Space's logs read once
 *   reading.spaces, reading.token                      // SpaceEntry[]; equal tokens mean nothing new
 *   await reading.state(id) / notes(id) / bridges() / bridgesOf(state) / activity(space?)  // from that pass, nothing read again
 *   await record.spaces()                              // (await record.read()).spaces
 *   await record.createSpace({ title, kind?, icon?, colour? })      // -> SpaceId
 *   await record.splitSpace(id, [{ title, areas }])    // -> SpaceId[]
 *   await record.mergeSpaces(from, into)
 *   await record.archiveSpace(id) / unarchiveSpace(id) // the Archive
 *   await record.eraseSpace(id)                        // Delete forever: -> the SpaceIds whose folders went
 *   await record.sweep()                               // what other devices erased: -> { erased, forgettable }
 *   await record.forgetKeptAside(spaces)               // the lines this device kept aside for erased Spaces
 *   const space = record.space(id)                     // a handle; nothing read yet
 *   await space.state()                                // SpaceState: areas > ideas > key points, evidence, lessons
 *   await space.addIdea(area, { title, kind })         // -> IdeaId
 *   await space.set(id, { title })                     // one method for every field change, typed by the kind of id
 *   await space.remove(id)
 *   await space.moveKeyPoint(kp, idea, { after: other })
 *   await space.splitIdea(idea, [{ title, keyPoints }])
 *   await space.setLesson / lesson / addQuestion / recordAttempt / readNote / writeNote ...
 *   await record.addBridge / setBridge / deleteBridge
 *
 * What it hides (each is one decision in one place):
 * - the event log: that every change is an event appended to this device's own
 *   file, that a Space's state is the replay of all devices' events, and
 *   everything about their order (ids, the hybrid clock, positions between
 *   siblings, versions). A caller holds ids of things, never events, clocks or
 *   paths, and never decides where a new sibling goes beyond "first", "last"
 *   or "after this one";
 * - sync: other devices' events arrive as files; reads fold in what changed.
 *   There are no conflicts for a caller to handle: concurrent edits resolve to
 *   a valid Space by replay's rules (replay.ts), so no edit method can fail
 *   because of what another device did;
 * - which files may be written and how: logs are only appended, generated
 *   content is written once under its hash, and the only file written again is a
 *   note, only if unchanged since it was read (the port gives the core no other
 *   way: port.ts);
 * - identity: this device's id, and the notice that it changed (a copied device
 *   folder, a clone writing as this device);
 * - erasure: which folders "Delete forever" takes (the Space's, and those of
 *   Spaces split or merged into it that nothing left reads), the record-wide
 *   markers that make every device do the same, and where the lines this device
 *   kept aside for them are (erase.ts holds the rule the port applies). Which
 *   erased Spaces this device may forget its leftovers for is said here, by
 *   `sweep()` and `eraseSpace()`: none on a record made by a newer Jukpo. The
 *   forgetting is the caller's to run, one owner's files each (these lines are
 *   `forgetKeptAside`; unsent answers and unsaved notes are their owners'), so
 *   a removal that fails or hangs never holds up a read of the record.
 *
 * What a caller may rely on: nothing here throws for a missing, torn or
 * unreadable part of the record (such lines and files are skipped, and never
 * overwritten); a Space that cannot be changed (deleted, retired, waiting for its
 * first event, or made by a newer Jukpo) says so in its state, and its edits
 * throw `RecordError("read-only")`; a record whose marker is damaged does not
 * open (`RecordError("damaged")`) and nothing is written to it.
 *
 * Design it twice
 * ---------------
 * Chosen: **intent methods** on a Space handle, kept where an intent means more
 * than one event or needs what only the module knows (`addIdea`, `moveKeyPoint`,
 * `splitIdea`, `recordAttempt`, lessons, notes), and `set(id, change)` /
 * `remove(id)` for the rest, so a field change is one method whatever it
 * changes (overloaded by the kind of id, so a change is typed per entity). Each
 * says what the learner or the model meant and returns what it made. Every id is
 * checked to be one this Space has, so a stray id writes nothing. Replay's rules work per field and per placement, so the unit of
 * change that matters is the intent ("move this key point"), and an intent is
 * exactly what the method says. A method can compute what only the module can
 * (where "after this one" is among the siblings as they are now, which key
 * points a split carries, which note to copy) and returns precise types
 * (`addIdea` an `IdeaId`, `recordAttempt` an `EventId`).
 *
 * Rejected: **one typed edit function**, `space.edit(change: Edit)` with `Edit`
 * a union (`{ op: "addIdea", ... } | { op: "moveKeyPoint", ... }`), or its
 * cousin, the first version's draft the caller edits and the core diffs. The
 * union is the same list of intents spelled as data plus a switch: no smaller to
 * learn, and one return type for every intent (so a created id comes back as
 * `unknown` or needs a type table). The draft-and-diff cannot tell a split or a
 * merge from a delete and some creates (successors, and what follows them, are
 * lost), cannot say where a sibling goes without exposing positions, and makes
 * a caller reason about the whole map to change one field.
 *
 * Reads are one method, `state()`, for the same reason from the other side: the
 * caller wants the Space, not a query language over events.
 *
 * What is read across Spaces (the list, its change token, the bridges, the
 * activity, every Space's state for Home and search) comes from one `read()`, a
 * `Reading`: each Space's logs are read from disk once per reading, however many
 * of those a window draws. Chosen over each method reading for itself (the
 * first version: a window's refresh read every Space fifteen times) and over a
 * cache kept between readings, which would have to guess when sync made it
 * stale; a reading is as fresh as the call that made it, and the caller decides
 * when to make the next (the window: when it is focused, and each minute).
 */
import { makeScopes, makeSerial, RecordError, type Ctx } from "./context";
import { Identity } from "../device/device";
import { compareEvents } from "./events";
import { Fold } from "./fold";
import { newId, type AreaId, type BridgeId, type DeviceId, type IdeaId, type RecordId, type SpaceId, isId } from "../ids";
import { activityOf, addActivity, historyOf, type ActivityDay } from "./history";
import { linesAfter, readEvents, readLines, spaceHome, type Scope } from "./log";
import type { Port } from "../port";
import type { BridgeChange, By, SpaceKind } from "../types";
import { SPACE_NOTEBOOK, type NoteCard } from "../notes/notes";
import { parseRules, type Rules } from "../learning/rules";
import { DEVICE_FILES } from "../device/device-files";
import { removeAll } from "../device/forget-once";
import { ERASED_FOLDER, isMarker, markerPath } from "./erase";
import { UNSORTED, view, whole, type IdeaView, type SpaceState } from "./replay";
import { spread } from "./positions";
import { openSpace, type OpenSpace, type SpaceHandle } from "./space";

const MARKER = "jukpo-record.json";
const FORMAT = 1;

interface NewSpace {
  title: string;
  /** Areas made with the Space, in this order, in the same write: the Space is never found with only some of them. */
  areas?: { title: string; afterThis?: string; by?: By }[];
  kind?: SpaceKind;
  icon?: string;
  colour?: string;
  /** The settings the question bank draws on, written with the Space. */
  contexts?: readonly string[];
}

/** What the list of Spaces needs of each: no areas, no ideas. */
export interface SpaceEntry {
  readonly id: SpaceId;
  readonly status: SpaceState["status"];
  readonly successor: SpaceId | null;
  readonly readOnly: boolean;
  readonly title: string;
  readonly kind: SpaceState["kind"];
  readonly icon: string | null;
  readonly colour: string | null;
  /** See `SpaceState`: what the sidebar's sort by time reads, so no sort reads a Space in full. */
  readonly created: number | null;
  readonly lastActivity: number | null;
  /** Devices whose clock is more than 24 hours ahead: "<device>'s clock is ahead". */
  readonly clockAhead: DeviceId[];
  /** For a Space in the Archive ("archived", or "deleted" before it existed): when (its event's `h[0]`, ms). Null otherwise. */
  readonly archivedAt: number | null;
  /**
   * Another Space that is not erased still reads this one's logs (it was split or merged into it): it cannot be erased yet,
   * so it is not listed in the Archive.
   */
  readonly stillRead: boolean;
  /** Part of it came from, or went to, another Space by a split or merge: that part stays in the other Space's folder while any Space of its lineage is left. */
  readonly sharesHistory: boolean;
  /** A deleted Space that a device wrote to without having seen the delete: those events are kept aside, on this device, not applied. */
  readonly keptAside: { devices: DeviceId[]; events: number; firstTime: boolean } | null;
}

export interface BridgeView {
  readonly id: BridgeId;
  readonly ends: [IdeaId, IdeaId];
  readonly sentence: string;
  readonly state: "suggested" | "kept" | "dismissed";
  readonly by: By | null;
}

/** A bridge as one Space sees it: from one of its ideas to an idea in another live Space, that end found (its title and Space). */
export interface SpaceBridge {
  readonly id: BridgeId;
  readonly sentence: string;
  readonly state: BridgeView["state"];
  readonly by: BridgeView["by"];
  /** The end in this Space. */
  readonly mine: IdeaId;
  /** The end in the other Space. */
  readonly other: { readonly idea: IdeaId; readonly title: string; readonly space: SpaceId; readonly spaceTitle: string };
}

/**
 * One reading of the record: the Spaces listed, and each one's logs read from disk once, in the record's queue, with the bridges.
 * What it answers is that reading, with what this device wrote since (it is folded in as written); nothing is read from disk again,
 * but a Space erased since is read afresh. Another device's changes arriving by sync are the next reading's.
 */
export interface Reading {
  /**
   * A token that differs whenever anything this device has read of the record changed (a Space's logs, the bridges): equal tokens
   * mean nothing new. It is local to this device and says nothing about the record's content, so it is never part of a Space's
   * entry (two devices with the same events would differ); a screen only compares it with the last one it saw. It is of the same
   * moment as `spaces`.
   */
  readonly token: string;
  readonly spaces: readonly SpaceEntry[];
  /**
   * A Space's state; one this reading did not list is read now, as its handle's `state()` would. Each Space folds its own scope:
   * where Spaces share logs (a split or merge), a write through one is in the others' states only from the next reading.
   */
  state(id: SpaceId): Promise<SpaceState>;
  /** A Space's notes, as its handle's `notes()` lists them, against `state(id)`. */
  notes(id: SpaceId): Promise<NoteCard[]>;
  /**
   * How many answers and changes (History's lines) each day had across the live Spaces and the archived ones (they can come
   * back), or in `space` alone, oldest first: what the activity grids draw. An erased Space's days are gone with it. A day is
   * the writer's own (their offset from UTC). Each Space's days are kept until its logs change.
   */
  activity(space?: SpaceId): Promise<ActivityDay[]>;
  /** Bridges between ideas in different Spaces, while both ideas are live, wherever they now are. */
  bridges(): Promise<BridgeView[]>;
  /**
   * The bridges with one end among the ideas of `state`, a Space as the caller read it, each with its other end found (dismissed
   * ones included): what the Space's page lists. Its ends are taken from `state`, not read again, so a page drawn from `state` and
   * these bridges is one reading of its Space, whatever arrived meanwhile.
   */
  bridgesOf(state: SpaceState): Promise<SpaceBridge[]>;
}

export interface LearningRecord {
  readonly id: RecordId;
  /** This device's id; it changes if this device's folder is found to have been copied. */
  readonly device: DeviceId;
  /** The record was made by a newer Jukpo: nothing in it may be written. */
  readonly readOnly: boolean;
  /** The learning rules in force: the defaults with the learner's `rules.json` over them. */
  readonly rules: Rules;
  /** Why this device's id changed since the app started, to say once; null if it did not. */
  deviceNotice(): "machine" | "clone" | null;

  /** Reads the record once: see `Reading`. */
  read(): Promise<Reading>;
  /** `(await read()).spaces`. */
  spaces(): Promise<SpaceEntry[]>;
  space(id: SpaceId): SpaceHandle;
  createSpace(space: NewSpace): Promise<SpaceId>;
  /** Splits a Space: each part names the areas it takes. The source is retired (hidden, read-only) and kept, its descendants read it; the notes of the ideas that move, and the notebook, are copied to the Space that takes them. */
  splitSpace(source: SpaceId, parts: { title: string; areas: AreaId[] }[], opts?: { expect?: readonly AreaId[] }): Promise<SpaceId[]>;
  /** Merges Spaces into `into`, which then reads them; they are retired. */
  mergeSpaces(from: SpaceId[], into: SpaceId): Promise<void>;
  /** Archives a live Space: hidden and read-only on every device as the event arrives, kept whole until it is unarchived or deleted forever. */
  archiveSpace(id: SpaceId): Promise<void>;
  /** Takes a Space out of the Archive, as it was. */
  unarchiveSpace(id: SpaceId): Promise<void>;
  /**
   * Delete forever, the only way anything is erased: erases an archived Space (or one deleted before the Archive existed). Its folder goes, and with it every
   * log, lesson, overview, note and highlight in it; so do the folders of Spaces split or merged into it that no Space left
   * still reads. A record-wide marker goes first for each, so every other device erases its copy when it syncs, and drops
   * whatever it wrote there meanwhile. Returns the Spaces erased: what this device kept for them (`forgetKeptAside`, unsent
   * answers, unsaved notes) may be forgotten. Refuses ("read-only"), touching nothing, a Space that is not archived, and one whose
   * logs a Space that stays still reads (it would change): a Space it was split or merged into, or any other of its lineage.
   */
  eraseSpace(id: SpaceId): Promise<SpaceId[]>;
  /**
   * Erases here every Space another device erased (a marker without its folder gone yet, or a folder sync brought back). Says
   * `erased`, every Space erased from the record on any device (never listed, never written to again), and `forgettable`, those
   * whose leftovers on this device (kept-aside lines, unsent answers, unsaved notes, its sidebar entry) may be forgotten: all of
   * them, or none on a record made by a newer Jukpo, which is left exactly as it is (its `erased` still says what is gone, so a
   * Space stranded by an erasure is told of there too). Both are every such Space on every call, not only new ones: forgetting
   * each once is the caller's (device/forget-once.ts). The app calls it at start and when it reads the record again.
   */
  sweep(): Promise<{ readonly erased: ReadonlySet<SpaceId>; readonly forgettable: ReadonlySet<SpaceId> }>;
  /** Removes the lines this device kept aside for these erased Spaces (`SpaceEntry.keptAside`); tries every one, and rejects if any failed. */
  forgetKeptAside(spaces: ReadonlySet<string>): Promise<void>;

  addBridge(ends: [IdeaId, IdeaId], sentence: string, by?: By): Promise<BridgeId>;
  setBridge(bridge: BridgeId, change: BridgeChange): Promise<void>;
  deleteBridge(bridge: BridgeId): Promise<void>;
}

/** The learner's `rules.json` over the app's rules, key by key (see `parseRules`). */
async function loadRules(port: Port): Promise<Rules> {
  // Rules that cannot be read are the app's own.
  return parseRules(await port.device.readText(DEVICE_FILES.rules).catch(() => null));
}

/**
 * The record's marker (and a `.stignore` keeping `.tmp` from syncing): made once, only on a first run (this device has never
 * written, and the folder is empty); left alone if it does not parse; a newer
 * format freezes the record. A folder with no marker that is not a first run
 * is refused, not filled: a sync folder that has not arrived, or a wrong
 * folder, must never look like a learner with no Spaces.
 */
async function openMarker(port: Port, identity: Identity): Promise<{ id: RecordId; frozen: boolean }> {
  for (let tries = 0; tries < 3; tries++) {
    const text = await port.record.readText(MARKER);
    if (text === null) {
      if (identity.hasWritten || (await port.record.list("")).length > 0) {
        throw new RecordError("missing", `the record has no ${MARKER}: it may not have synced yet, or this is the wrong folder. Nothing was made`);
      }
      const id = newId("r", port.random);
      if (await port.record.writeText(MARKER, `${JSON.stringify({ format: FORMAT, id, created: port.clock.now() }, null, 2)}\n`, "absent")) {
        // Syncthing reads this; other tools need `.tmp` excluded by hand (CONTRIBUTING).
        await port.record.writeText(".stignore", ".tmp\n", "absent");
        return { id, frozen: false };
      }
      continue; // another device made it first
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      raw = null;
    }
    const o = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
    if (!o || typeof o["format"] !== "number" || !isId("r", o["id"])) throw new RecordError("damaged", `${MARKER} does not parse; it was left alone`);
    return { id: o["id"], frozen: o["format"] > FORMAT };
  }
  throw new RecordError("damaged", `${MARKER} could not be read`);
}

export async function openRecord(port: Port): Promise<LearningRecord> {
  const identity = await Identity.open(port);
  const { id, frozen } = await openMarker(port, identity);
  const rules = await loadRules(port);
  /** The Spaces whose lineage names `sid`: where a split's successor, which has no log of its own to say, came from. */
  const discover = async (sid: SpaceId): Promise<SpaceId[]> => {
    const found: SpaceId[] = [];
    for (const dir of await port.record.list("spaces")) {
      if (dir.kind !== "dir" || !isId("s", dir.name) || dir.name === sid) continue;
      const other = scopes.scope(dir.name);
      await other.refresh(false);
      if (other.fold.lineageOf(dir.name).includes(sid)) found.push(dir.name);
    }
    return found;
  };
  const scopes = makeScopes(port, identity, discover);
  const ctx: Ctx = { port, identity, frozen, rules, serial: makeSerial(), scope: scopes.scope, bridgeScope: scopes.bridgeScope, refreshAll: scopes.refreshAll };
  const handles = new Map<SpaceId, OpenSpace>();
  const activityKept = new Map<SpaceId, { version: number; days: ActivityDay[] }>();
  const asideChecked = new Map<SpaceId, { version: number; aside: SpaceEntry["keptAside"] }>();

  const opened = (sid: SpaceId): OpenSpace => {
    let h = handles.get(sid);
    if (!h) handles.set(sid, (h = openSpace(ctx, sid, rules)));
    return h;
  };
  const space = (sid: SpaceId): SpaceHandle => opened(sid).handle;
  const guard = () => {
    if (frozen) throw new RecordError("read-only", "the record was made by a newer Jukpo: update to change it");
  };
  const mk = <P extends string>(prefix: P) => newId(prefix, port.random);

  /** Copies events written to a deleted Space after its delete to this device's `orphans/`, once, and says what was found. */
  async function setAside(sid: SpaceId): Promise<SpaceEntry["keptAside"]> {
    const fold = ctx.scope(sid).fold;
    const had = asideChecked.get(sid);
    if (had && had.version === fold.version) return had.aside;
    const deleted = fold.entities.get(sid)?.deleted;
    let aside: SpaceEntry["keptAside"] = null;
    if (deleted) {
      const late = await linesAfter(port, spaceHome(sid), deleted);
      if (late.length > 0) {
        let firstTime = false;
        for (const { dev, month, lines } of late) {
          const path = `orphans/${sid}/${dev}-${month}.jsonl`;
          if ((await port.device.stat(path)) === null) firstTime = true;
          await port.device.writeText(path, `${lines.join("\n")}\n`);
        }
        aside = { devices: [...new Set(late.map((l) => l.dev))], events: late.reduce((n, l) => n + l.lines.length, 0), firstTime };
      }
    }
    // Said once: asked again with nothing new, the same finding is not "first time" any more.
    asideChecked.set(sid, { version: fold.version, aside: aside ? { ...aside, firstTime: false } : null });
    return aside;
  }

  /**
   * Every Space: those with a folder, and the successors of a split, which
   * have none until their first write. A successor is found in its source's
   * fold (and told where it came from, so it reads the source's logs). Each
   * Space's scope is refreshed once (again only if a pass learns of a new
   * member); its entry, its state and the token are then taken together in one
   * job of the queue, from what was read, so they are of one moment.
   */
  async function read(): Promise<Reading> {
    const dirs = await port.record.list("spaces");
    const gone = await erased();
    const all = new Set(dirs.filter((d) => d.kind === "dir" && isId("s", d.name) && !gone.has(d.name)).map((d) => d.name as SpaceId));
    // Until nothing new is learned: a successor reads its source, and through it the rest of its lineage. Only what a Space's
    // fold teaches is read again (a successor found, or told its source after it was read), never every Space once more.
    const waiting = [...all];
    const read = new Set<SpaceId>();
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      const fold = await ctx.serial(async () => (await ctx.scope(id!).refresh(), ctx.scope(id!).fold));
      read.add(id);
      for (const [from, successors] of fold.splitInto) {
        for (const successor of successors) {
          if (ctx.scope(successor).seed(from) && read.has(successor)) {
            read.delete(successor);
            waiting.push(successor);
          }
          if (!all.has(successor) && !gone.has(successor)) {
            all.add(successor);
            waiting.push(successor);
          }
        }
      }
    }
    return ctx.serial(async () => {
      await ctx.bridgeScope.refresh();
      const ids = [...all].sort();
      const scopesRead = new Map(ids.map((sid) => [sid, ctx.scope(sid)] as const));
      const token = [...ids.map((sid) => `${sid}:${scopesRead.get(sid)!.fold.version}`), `bridges:${ctx.bridgeScope.fold.version}`].join(",");
      const entries: SpaceEntry[] = [];
      for (const sid of ids) entries.push(await entry(sid, gone));
      return reading(token, entries, scopesRead);
    });
  }

  /** A Space's entry, from its scope as just read; in the queue. */
  async function entry(sid: SpaceId, gone: ReadonlySet<SpaceId>): Promise<SpaceEntry> {
    const state = opened(sid).held();
    const scope = ctx.scope(sid);
    const clockAhead = scope.devicesAhead(port.clock.now());
    const keptAside = await setAside(sid);
    return { id: sid, status: state.status, successor: state.successor, readOnly: state.readOnly, title: state.title, kind: state.kind, icon: state.icon, colour: state.colour, created: state.created, lastActivity: state.lastActivity, archivedAt: state.archivedAt, stillRead: scope.fold.successorsOf(sid).some((m) => !gone.has(m)), sharesHistory: scope.fold.lineageOf(sid).length > 0, clockAhead, keptAside };
  }

  /** Marker files whose bytes are not a marker's, set aside once each (to `damaged/`): they erase nothing. */
  const damagedMarkers = new Set<string>();

  /**
   * The record's markers: the Spaces erased on any device. Read, never written, here: only the port's `eraseSpace` makes one.
   * Only a file that is exactly a marker counts; a torn, empty or foreign one erases nothing (and the adapter still refuses
   * writes into that Space's folder), and is copied to `damaged/` once for a person to look at.
   */
  async function erased(): Promise<Set<SpaceId>> {
    const out = new Set<SpaceId>();
    for (const e of await port.record.list(ERASED_FOLDER)) {
      const id = e.kind === "file" && e.name.endsWith(".json") ? e.name.slice(0, -5) : null;
      if (!isId("s", id)) continue;
      const text = await port.record.readText(markerPath(id));
      if (isMarker(id, text)) out.add(id);
      else if (text !== null && !damagedMarkers.has(id)) {
        damagedMarkers.add(id);
        // A copy of a damaged marker is for a person to look at; if it cannot be made the marker is still refused.
        await port.device.writeText(`damaged/erased-${id}.json`, text).catch(() => undefined);
      }
    }
    return out;
  }

  /**
   * The Spaces of `lineage` that stay, yet whose state would change were the logs of `ids` erased. A Space reads every log of
   * its lineage, not only those of the Spaces it came from: an edit made on a device that had not yet seen a split can put
   * an area in one part while an idea in it was written to the other part's log. Such a Space is a reader as a successor is,
   * whatever links it: the test is the one that matters, its state with and without those logs, whole (an archived Space's
   * content too, which unarchiving brings back, though its view shows none). The logs that stay are folded first in both, so
   * the two folds meet every shared thing in the same order and equal states serialise alike.
   */
  async function keptReaders(ids: readonly SpaceId[], lineage: readonly SpaceId[]): Promise<SpaceId[]> {
    const staying = lineage.filter((m) => !ids.includes(m));
    if (staying.length === 0) return [];
    const all = new Fold();
    const kept = new Fold();
    for (const m of staying) {
      for (const line of await readLines(port, m)) {
        all.add(line);
        kept.add(line);
      }
    }
    for (const m of ids) for (const line of await readLines(port, m)) all.add(line);
    // One still waiting for its create shows nothing either way, yet will read these logs once it arrives: it cannot be judged
    // now, so it is a reader until it can (when in doubt, nothing is erased).
    return staying.filter((m) => {
      const now = whole(all, m, rules);
      return now.status === "waiting" || JSON.stringify(now) !== JSON.stringify(whole(kept, m, rules));
    });
  }

  /**
   * Erases the folders of `ids` (markers first: the port's rule). Every scope is read afresh afterwards: a fold never forgets an
   * event, so the folds that read the erased folders are dropped instead.
   */
  async function eraseFolders(ids: readonly SpaceId[]): Promise<void> {
    try {
      for (const sid of ids) await port.record.eraseSpace(sid);
    } finally {
      scopes.forgetAll();
      handles.clear();
      for (const sid of ids) {
        asideChecked.delete(sid);
        activityKept.delete(sid);
      }
    }
  }

  const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

  /**
   * What a reading answers, from the scopes it read (`scopesRead`): a Space's state is its fold's now, so what this device wrote
   * since is in it and nothing is read from disk; a scope dropped since (an erasure) is read afresh. Every method runs in the queue.
   */
  function reading(token: string, spaces: readonly SpaceEntry[], scopesRead: ReadonlyMap<SpaceId, Scope>): Reading {
    /** In the queue: the scope of `sid`, as read by this reading or, if it was not (or was dropped since), read now. */
    const scopeOf = async (sid: SpaceId): Promise<Scope> => {
      const scope = ctx.scope(sid);
      await fresh(scope);
      return scope;
    };
    const readScopes = new Set(scopesRead.values());
    /** In the queue: reads `scope` only if this reading did not (a source or sibling a split Space's notes look at, say). */
    const fresh = async (scope: Scope): Promise<void> => {
      if (!readScopes.has(scope)) await scope.refresh();
    };
    const stateOf = async (sid: SpaceId): Promise<SpaceState> => (await scopeOf(sid), opened(sid).held());
    /** In the queue: every live Space but `except`, with its state, in the order of `spaces`: what a bridge's ends are looked for in. */
    const liveStates = async (except?: SpaceId): Promise<{ entry: SpaceEntry; state: SpaceState }[]> => {
      const out: { entry: SpaceEntry; state: SpaceState }[] = [];
      for (const entry of spaces.filter((x) => x.status === "live" && x.id !== except)) out.push({ entry, state: await stateOf(entry.id) });
      return out;
    };
    return {
      token,
      spaces,
      state: (sid) => ctx.serial(() => stateOf(sid)),
      notes: (sid) => ctx.serial(async () => (await scopeOf(sid), opened(sid).heldNotes(fresh))),
      async activity(only) {
        // Each Space's days are kept until its logs change (its fold's version moves): a read when nothing changed reads no log.
        const lists: ActivityDay[][] = [];
        for (const e of spaces.filter((s) => (only === undefined || s.id === only) && (s.status === "live" || s.status === "archived" || s.status === "deleted"))) {
          const mine = await ctx.serial(async () => {
            const scope = await scopeOf(e.id);
            const had = activityKept.get(e.id);
            if (had && had.version === scope.fold.version) return had.days;
            const fresh = activityOf(historyOf(await readEvents(port, scope.homes), { space: e.id }));
            activityKept.set(e.id, { version: scope.fold.version, days: fresh });
            return fresh;
          });
          lists.push(mine);
        }
        return addActivity(lists);
      },
      bridges: () => ctx.serial(async () => bridgesAmong(new Set((await liveStates()).flatMap(({ state }) => ideasOf(state).map((i) => i.id as string))))),
      bridgesOf: (state) =>
        ctx.serial(async () => {
          const mine = new Set(ideasOf(state).map((i) => i.id as string));
          const others = await liveStates(state.id);
          // The other end, in another live Space (one shown by two is the later's in the list).
          const elsewhere = new Map(others.flatMap(({ entry, state: theirs }) => ideasOf(theirs).map((i) => [i.id as string, { idea: i.id, title: i.title, space: entry.id, spaceTitle: entry.title }] as const)));
          // Both ends live: this Space's only if it is.
          const live = new Set([...(state.status === "live" ? mine : []), ...elsewhere.keys()]);
          const crossing = bridgesAmong(live).filter((b) => mine.has(b.ends[0]) !== mine.has(b.ends[1]));
          const out: SpaceBridge[] = [];
          for (const b of crossing) {
            const [mineEnd, otherEnd] = mine.has(b.ends[0]) ? b.ends : [b.ends[1], b.ends[0]];
            const other = elsewhere.get(otherEnd);
            if (other) out.push({ id: b.id, sentence: b.sentence, state: b.state, by: b.by, mine: mineEnd, other });
          }
          return out;
        }),
    };
  }

  /** In the queue: the bridges whose two ends are both among `live`, one per pair of ideas, from the bridges as last read. */
  const bridgesAmong = (live: ReadonlySet<string>): BridgeView[] => {
    const fold = ctx.bridgeScope.fold;
    const seen = new Set<string>();
    const out: BridgeView[] = [];
    const all = [...fold.entities].filter(([bid, e]) => bid.startsWith("b_") && e.created && !e.deleted);
    // Two bridges on one pair: the earlier in the order is the bridge.
    all.sort(([, a], [, b]) => compareEvents(a.created!, b.created!));
    for (const [bid, e] of all) {
      const ends = e.get<[IdeaId, IdeaId]>("ends");
      if (!ends || !live.has(ends[0]) || !live.has(ends[1])) continue;
      const pair = `${ends[0]}|${ends[1]}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push({ id: bid as BridgeId, ends, sentence: e.get<string>("sentence") ?? "", state: e.get<BridgeView["state"]>("state") ?? "suggested", by: e.by });
    }
    return out;
  };

  /** Writes `kind` if the Space is `from` now; a Space already where it was asked to go is left as it is. */
  const toggleArchive = (sid: SpaceId, from: "live" | "archived", kind: "space.archive" | "space.unarchive"): Promise<void> =>
    ctx.serial(async () => {
      guard();
      await ctx.refreshAll();
      const scope = ctx.scope(sid);
      await scope.refresh();
      const state = view(scope.fold, sid, rules);
      if (state.status === (from === "live" ? "archived" : "live")) return;
      if (state.status !== from) throw new RecordError("read-only", `${sid} is ${state.status}`);
      if (state.readOnly) throw new RecordError("read-only", "made by a newer Jukpo: update to change it");
      await scope.append([{ kind, space: sid }]);
    });

  const bridgeChange = <T>(draft: () => Parameters<typeof ctx.bridgeScope.append>[0], result: T): Promise<T> =>
    ctx.serial(async () => {
      guard();
      await ctx.refreshAll();
      if (ctx.bridgeScope.fold.unknownStructural) throw new RecordError("read-only", "the bridges were made by a newer Jukpo: update to change them");
      await ctx.bridgeScope.append(draft());
      return result;
    });

  return {
    id,
    get device() {
      return identity.id;
    },
    readOnly: frozen,
    rules,
    deviceNotice: () => identity.changed,

    read,
    spaces: async () => [...(await read()).spaces],
    space,

    async createSpace({ title, kind, icon, colour, contexts, areas = [] }) {
      guard();
      const sid = mk("s");
      const places = spread(areas.length);
      await ctx.serial(async () => {
        await ctx.refreshAll();
        return ctx.scope(sid).append([
          { kind: "space.create", space: sid, title, ...(kind ? { spaceKind: kind } : {}) },
          ...(icon !== undefined || colour !== undefined || (contexts && contexts.length > 0)
            ? [{ kind: "space.set" as const, space: sid, set: { ...(icon !== undefined ? { icon } : {}), ...(colour !== undefined ? { colour } : {}), ...(contexts && contexts.length > 0 ? { contexts: [...contexts] } : {}) } }]
            : []),
          ...areas.map((a, i) => ({ kind: "area.create" as const, area: mk("a"), space: sid, pos: places[i]!, title: a.title, afterThis: a.afterThis ?? "", by: a.by ?? ("learner" as const) })),
        ]);
      });
      return sid;
    },

    async splitSpace(source, parts, opts) {
      guard();
      const into = parts.map(() => mk("s"));
      const before = await space(source).state();
      const { kind } = before;
      // One event retires the source and makes every successor: a crash cannot leave one without the other.
      await ctx.serial(async () => {
        await ctx.refreshAll();
        // Only the areas the plan placed: if another device added, removed or deleted one since, nothing is written.
        if (opts?.expect) {
          const now = view(ctx.scope(source).fold, source, ctx.rules).areas.filter((a) => a.id !== UNSORTED).map((a) => a.id as string);
          if (now.length !== opts.expect.length || !opts.expect.every((a) => now.includes(a))) throw new RecordError("stale", "the Space's areas are not what the split was worked out from");
        }
        await ctx.scope(source).append([{ kind: "space.split", from: source, into: parts.map((p, i) => ({ space: into[i]!, title: p.title, spaceKind: kind, areas: p.areas })) }]);
        for (const id of into) ctx.scope(id).seed(source);
      });
      // The notes follow (each new Space copies what it was given, see space.ts); a copy cut short is made again at the next read of that Space's notes.
      for (const id of into) await space(id).readNote(SPACE_NOTEBOOK).catch(() => undefined);
      return into;
    },

    async mergeSpaces(listed, target) {
      guard();
      const from = listed.filter((s) => s !== target); // a Space is never merged into itself
      if (from.length === 0) return;
      // One event, one id, in the target's log and in each source's. The target's copy is written first, so a crash leaves
      // a source still live (and read by the target too), never a source retired with nothing reading it.
      await ctx.serial(async () => {
        await ctx.refreshAll();
        await ctx.scope(target).append([{ kind: "space.merge", from, into: target }], from.map((s) => ctx.scope(s)));
      });
    },

    // A Space's own handle refuses every change once it is not live, so the Archive's two events are written here, each checked against the Space as it is now.
    archiveSpace: (sid) => toggleArchive(sid, "live", "space.archive"),
    unarchiveSpace: (sid) => toggleArchive(sid, "archived", "space.unarchive"),

    async eraseSpace(sid) {
      guard();
      return ctx.serial(async () => {
        await ctx.refreshAll();
        const scope = ctx.scope(sid);
        await scope.refresh();
        const state = view(scope.fold, sid, rules);
        if (state.status !== "archived" && state.status !== "deleted") throw new RecordError("read-only", `${sid} is ${state.status}: only an archived Space can be deleted forever`);
        if (state.readOnly) throw new RecordError("read-only", "made by a newer Jukpo: update to erase it");
        const gone = await erased();
        // A Space that another Space not erased reads (it was split or merged into it) is never erased before that Space.
        const readers = scope.fold.successorsOf(sid).filter((m) => !gone.has(m));
        if (readers.length > 0) throw new RecordError("read-only", `${sid} is still read by ${readers.join(", ")}`, readers);
        // Spaces of its lineage split or merged away go with it once everything they were split or merged into is going too.
        // Each is judged from its own scope (its own logs and its lineage's), never from this one's fold; one that is live,
        // archived, waiting or hidden is never taken, and is a reader that keeps its sources.
        const ids: SpaceId[] = [sid];
        for (let more = true; more; ) {
          more = false;
          for (const m of scope.fold.lineageOf(sid)) {
            if (ids.includes(m) || gone.has(m)) continue;
            const own = ctx.scope(m);
            await own.refresh();
            const theirs = view(own.fold, m, rules);
            const successors = own.fold.successorsOf(m);
            const takes = (theirs.status === "retired" || theirs.status === "deleted") && !theirs.readOnly && successors.length > 0 && successors.every((x) => gone.has(x) || ids.includes(x));
            if (takes && (await port.record.stat(spaceHome(m))) !== null) {
              ids.push(m);
              more = true;
            }
          }
        }
        const kept = await keptReaders(ids, [sid, ...scope.fold.lineageOf(sid)].filter((m) => !gone.has(m)));
        if (kept.length > 0) throw new RecordError("read-only", `${sid} is still read by ${kept.join(", ")}`, kept);
        await eraseFolders(ids);
        return ids;
      });
    },

    async sweep() {
      if (frozen) return { erased: await erased(), forgettable: new Set<SpaceId>() };
      return ctx.serial(async () => {
        const gone = await erased();
        if (gone.size > 0) {
          const here = (await port.record.list("spaces")).filter((d) => d.kind === "dir" && gone.has(d.name as SpaceId)).map((d) => d.name as SpaceId);
          if (here.length > 0) await eraseFolders(here);
        }
        return { erased: gone, forgettable: gone };
      });
    },

    // Not in the record's queue: a removal that hangs holds up nothing else.
    forgetKeptAside: (spaces) => removeAll([...spaces].map((sid) => port.device.remove(`orphans/${sid}`))),

    addBridge: (ends, sentence, by = "learner") => {
      const bridge = mk("b");
      const sorted: [IdeaId, IdeaId] = ends[0] <= ends[1] ? [ends[0], ends[1]] : [ends[1], ends[0]];
      return bridgeChange(() => [{ kind: "bridge.add", bridge, ends: sorted, sentence, by }], bridge);
    },
    setBridge: (bridge, set) => bridgeChange(() => [{ kind: "bridge.set", bridge, set }], undefined),
    deleteBridge: (bridge) => bridgeChange(() => [{ kind: "bridge.delete", bridge }], undefined),
  };
}

export type { SpaceHandle, NewIdea } from "./space";
export { RecordError } from "./context";
