/**
 * A Space's logs, read and appended: its replay set on disk. This is where
 * events get their clock and their line, and where the fold is kept current
 * without rereading what has not changed.
 *
 * Layout: `<home>/log/<deviceId>/<yyyy-mm>.jsonl`, `<home>` a Space's folder
 * (`spaceHome`: `spaces/<id>`) or the record's root for its own log, one
 * change per line (an event, or a batch of a change's events: events.ts
 * `pack`), written only by the device it is named for; a new month starts a
 * new file. Every reader of the record walks the logs through `logFiles`, so
 * what counts as a log is decided once; erasure alone reads every file under
 * `log/` (`everyFileOfLogs`), whatever its name. A Space's replay set is its
 * own logs plus those of every Space it came from (a split's source and its
 * other successors, a merge's sources), transitively; the record's bridges are
 * a log of their own with no sources.
 *
 * Hides: files, sizes and parsing; the hybrid logical clock; the order of a
 * write (device identity first, then `lastWritten`, then the append). What a
 * caller may rely on:
 * - `refresh` reads only files whose size changed and folds only events not
 *   seen; a torn last line is skipped now and read when the rest arrives;
 * - `append` writes one change as one line, so a write cut short (a crash,
 *   or a sync tool part-way through copying it) shows none of the change;
 *   it first refreshes, so an event is ordered after every event this
 *   device could have seen; its `h` is `[now, 0]` if now is ahead of the
 *   latest event in the set by this device, by others whose clock is at
 *   most 24 hours ahead of now, and the last this device wrote anywhere
 *   (`Identity.floor`), else the next counter after it. A device's own events
 *   never go backwards, in one Space or across them, and a far-future clock
 *   elsewhere does not drag this device's forward (it is ordered by its `h`,
 *   but not adopted);
 * - nothing is ever rewritten: a log file is only appended to.
 */
import {
  compareEvents,
  compareHlc,
  CURRENT_VERSION,
  type Draft,
  type Envelope,
  type Event,
  type Hlc,
  isStructuralKind,
  type Line,
  pack,
  parseLine,
  type Parsed,
  type SingleEvent,
  type Stamp,
  unpack,
} from "./events";
import type { Identity } from "../device/device";
import { Fold } from "./fold";
import { isId, newId, type DeviceId, type SpaceId } from "../ids";
import { monthOf } from "./calendar";
import type { Port, RecordFiles } from "../port";

const DAY = 86_400_000;

/** The record's folder of Spaces, one folder each, named by its id. */
export const SPACES_FOLDER = "spaces";
export const spaceHome = (space: SpaceId) => `${SPACES_FOLDER}/${space}`;
/** The folder a log lives in: a Space's, or "" for the record's own (the bridges). */
const homeOf = (space: SpaceId | undefined) => (space ? spaceHome(space) : "");
const logDir = (home: string) => (home === "" ? "log" : `${home}/log`);
/** The log `dev` writes in `home` during `month`. */
export const logPath = (home: string, dev: DeviceId, month: string) => `${logDir(home)}/${dev}/${month}.jsonl`;

/**
 * Every log file in `home`, as `files` lists them. Only a folder named by a device id is a device's, and only a file
 * named `<month>.jsonl` in it is a log: anything else there (a sync tool's folder, a stray file) is never read as one,
 * by any reader of the record. Erasure alone looks further (`everyFileOfLogs`).
 */
export async function* logFiles<E extends { name: string; kind: "file" | "dir" }>(
  files: { list(path: string): Promise<E[]> },
  home: string,
): AsyncGenerator<{ path: string; dev: DeviceId; month: string; entry: E }> {
  for (const dev of await files.list(logDir(home))) {
    const name = dev.name;
    if (dev.kind !== "dir" || !isId("d", name)) continue;
    for (const file of await files.list(`${logDir(home)}/${name}`)) {
      if (file.kind !== "file" || !file.name.endsWith(".jsonl")) continue;
      const month = file.name.slice(0, -".jsonl".length);
      yield { path: logPath(home, name, month), dev: name, month, entry: file };
    }
  }
}

/**
 * Every file anywhere under `home`'s log folder, whatever its folder or name: what erasure reads for a newer Jukpo's
 * line, which stops it (never to find it gone). A newer Jukpo may lay its logs out in a way `logFiles` does not
 * recognise, and Delete forever cannot be undone, so nothing there goes unread before it.
 */
export async function* everyFileOfLogs(
  files: { list(path: string): Promise<{ name: string; kind: "file" | "dir" }[]> },
  home: string,
): AsyncGenerator<string> {
  const folders = [logDir(home)];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    for (const entry of await files.list(folder)) {
      const path = `${folder}/${entry.name}`;
      if (entry.kind === "dir") folders.push(path);
      else yield path;
    }
  }
}

/** What a reader of logs needs of the record's files: `port.record`, or an adapter's own reads (erasure, erase.ts). */
export type LogReads = Pick<RecordFiles, "list" | "readText">;

/** One folder of logs: which files it has read, to what size. */
class LogFolder {
  private readonly sizes = new Map<string, number>();
  readonly home: string;
  /** `space`: the Space whose log this is; none for the record's own. */
  constructor(
    private readonly files: LogReads,
    private readonly space: SpaceId | undefined,
  ) {
    this.home = homeOf(space);
  }

  /**
   * Reads what changed and hands every parsed line to `sink`, an event marked with this folder's Space as the log it
   * was read from.
   */
  async refresh(sink: (line: Parsed) => void): Promise<void> {
    const files = this.files;
    for await (const { path, entry } of logFiles(files, this.home)) {
      if (this.sizes.get(path) === entry.size) continue;
      const text = await files.readText(path);
      if (text === null) continue;
      // The size is from before the read: a file that grew in between is read again next time.
      this.sizes.set(path, entry.size);
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        const parsed = parseLine(line);
        sink(parsed.kind === "event" && this.space ? { ...parsed, log: this.space } : parsed);
      }
    }
  }

  setSize(path: string, size: number) {
    this.sizes.set(path, size);
  }
}

interface ScopeOptions {
  /**
   * The Space whose replay set this is, if it is a Space's (its lineage's folders are read too); none for the record's
   * own log.
   */
  space?: SpaceId;
  /** Which Spaces name this one in their lineage, for a Space whose own log does not say (see `refresh`). */
  discover?: (space: SpaceId) => Promise<SpaceId[]>;
}

export class Scope {
  readonly fold = new Fold();
  private readonly folders = new Map<string, LogFolder>();
  private ownMax: Hlc | null = null;
  private maxOther: Hlc | null = null;
  private readonly maxByDevice = new Map<DeviceId, Hlc>();
  /** Every other writer's `h`, kept only so a clock far ahead can be left out of the adoption rule. */
  private readonly others: Hlc[] = [];

  constructor(
    private readonly port: Port,
    private readonly identity: Identity,
    private readonly options: ScopeOptions,
  ) {}

  private readonly seeds = new Set<SpaceId>();
  private readonly asked = new Set<SpaceId>();
  private listing = "";

  /**
   * Names a Space this one is known to come from, for a Space whose own log does not exist yet or does not say (a
   * successor found in its source's split).
   */
  seed(source: SpaceId): boolean {
    const had = this.seeds.has(source);
    this.seeds.add(source);
    return !had;
  }

  /** The folders of this scope's replay set that have been read: its own, then its sources'. */
  get homes(): string[] {
    return [...this.folders.keys()];
  }

  private track(event: Line) {
    this.identity.see(event);
    if (event.dev === this.identity.id) {
      if (this.ownMax === null || compareHlc(event.h, this.ownMax) > 0) this.ownMax = event.h;
    } else {
      if (this.maxOther === null || compareHlc(event.h, this.maxOther) > 0) this.maxOther = event.h;
      this.others.push(event.h);
      const had = this.maxByDevice.get(event.dev);
      if (!had || compareHlc(event.h, had) > 0) this.maxByDevice.set(event.dev, event.h);
    }
  }

  /**
   * Reads what changed on disk, the whole lineage included; true if the fold
   * changed. A member of the lineage that has no create in its own log (a
   * split's successor) cannot say where it came from, so the record is asked
   * which Space does (`discover`, unless this is that asking).
   */
  async refresh(discover = true): Promise<boolean> {
    let changed = false;
    const sink = (line: Parsed) => {
      if (this.fold.add(line)) {
        changed = true;
        if (line.kind === "event") this.track(line.event);
      }
    };
    const space = this.options.space;
    /** The folders of the replay set, as the fold knows it now, not yet read. */
    const unread = () =>
      [space, ...this.seeds, ...(space ? this.fold.lineageOf(space) : [])].filter(
        (member) => !this.folders.has(homeOf(member)),
      );
    for (;;) {
      for (const member of unread()) this.folders.set(homeOf(member), new LogFolder(this.port.record, member));
      for (const folder of this.folders.values()) await folder.refresh(sink);
      // Read again only if what was read names a folder not yet read (a lineage found), not once more for every folder
      // just added.
      let learned = unread().length > 0;
      if (discover && this.options.discover && space) {
        const lacking = [space, ...this.fold.lineageOf(space)].filter(
          (member) => !this.fold.entities.get(member)?.created,
        );
        if (lacking.length > 0) {
          // Asked once per member until the list of Spaces changes: a Space that cannot be placed yet does not make
          // every read look at all the others.
          const listing = (await this.port.record.list(SPACES_FOLDER)).map((e) => `${e.name}:${e.modified}`).join(",");
          if (listing !== this.listing) {
            this.listing = listing;
            this.asked.clear();
          }
        }
        for (const member of lacking) {
          if (this.asked.has(member)) continue;
          this.asked.add(member);
          for (const found of await this.options.discover(member)) if (this.seed(found)) learned = true;
        }
      }
      if (!learned) return changed;
    }
  }

  /**
   * Devices whose clock, as their events show it, is more than 24 hours ahead of `now`: "<device>'s clock is ahead".
   */
  devicesAhead(now: number): DeviceId[] {
    return [...this.maxByDevice].filter(([, h]) => h[0] > now + DAY).map(([dev]) => dev);
  }

  /** The clock for the next event this device writes, given what it has seen. */
  nextHlc(now: number, batchLast: Hlc | null): Hlc {
    let m =
      batchLast !== null && (this.ownMax === null || compareHlc(batchLast, this.ownMax) > 0) ? batchLast : this.ownMax;
    const reach = now + DAY;
    if (this.maxOther !== null && this.maxOther[0] <= reach) {
      if (m === null || compareHlc(this.maxOther, m) > 0) m = this.maxOther;
    } else {
      for (const h of this.others) if (h[0] <= reach && (m === null || compareHlc(h, m) > 0)) m = h;
    }
    return m === null || now > m[0] ? [now, 0] : [m[0], m[1] + 1];
  }

  /**
   * Appends the events `plan` says, in order, to this device's log for this
   * scope, as one line: all of them or, cut short, none; returns them as
   * written. Their clocks follow one another, so the batch keeps the order it
   * was given. `also` names other scopes that get the very same line (a merge
   * is one event with one id, in the target's log and in each source's); its
   * clock then follows every one of them.
   *
   * `plan` runs after this scope and each of `also` have read what is on disk,
   * just before the write, so whatever it decides from (whether a Space may be
   * written, where a new sibling goes, what a split holds) includes what
   * another device wrote that this one can see: no precondition is checked
   * against an older reading. A plan that waits (it writes a file first) is
   * decided again if what it read changed while it waited. It throws to write
   * nothing; an empty plan writes nothing. It may also run again if a clone
   * was found meanwhile (nothing was written; the events are made again,
   * under a new id).
   */
  async append(
    plan: () => readonly Draft[] | Promise<readonly Draft[]>,
    also: readonly Scope[] = [],
  ): Promise<Event[]> {
    const scopes = [this, ...also.filter((s) => s !== this)];
    for (;;) {
      // Read first, so a clone's events are seen before the id is used; then make a new id if it was.
      for (const scope of scopes) await scope.refresh();
      const planned = plan();
      let drafts: readonly Draft[];
      if (planned instanceof Promise) {
        drafts = await planned;
        let moved = false;
        for (const scope of scopes) if (await scope.refresh()) moved = true;
        if (moved) continue;
      } else drafts = planned;
      if (drafts.length === 0) return [];
      await this.identity.ensure();
      const now = this.port.clock.now();
      const dev = this.identity.id;
      const events: Event[] = [];
      for (const draft of drafts) {
        // After the batch's last, or else after the last this device wrote anywhere: never below it, in any Space.
        const floor = events.at(-1)?.h ?? this.identity.floor;
        const h = scopes.map((s) => s.nextHlc(now, floor)).reduce((a, b) => (compareHlc(a, b) >= 0 ? a : b));
        const envelope: Omit<Envelope, "kind" | "v"> & { v: typeof CURRENT_VERSION } = {
          id: newId("e", this.port.random),
          v: CURRENT_VERSION,
          h,
          dev,
          at: now,
          tz: this.port.clock.utcOffset(now),
          ...(isStructuralKind(draft.kind) ? { map: true } : {}),
        };
        events.push({ ...envelope, ...draft });
      }
      const line = pack(events);
      if (
        !(await this.identity.willWrite(
          line.h,
          events.map((e) => e.id),
        ))
      )
        continue;
      for (const scope of scopes) await scope.write(line, now);
      return events;
    }
  }

  private async write(line: Line, now: number) {
    const home = homeOf(this.options.space);
    const path = logPath(home, this.identity.id, monthOf(now));
    await this.port.record.appendText(path, `${JSON.stringify(line)}\n`);
    const after = await this.port.record.stat(path);
    if (after) this.folders.get(home)?.setSize(path, after.size);
    if (this.fold.add({ kind: "event", event: line, ...(this.options.space ? { log: this.options.space } : {}) }))
      this.track(line);
  }
}

/**
 * Every line of one Space's logs as a fold takes it, an event marked with that Space as its log, repeats and unknown
 * lines kept: what this log adds to any replay set it is in.
 */
export async function readLines(files: LogReads, space: SpaceId): Promise<Parsed[]> {
  const out: Parsed[] = [];
  await new LogFolder(files, space).refresh((line) => out.push(line));
  return out;
}

/**
 * Every event in these folders' logs, once each (a repeated id is one event), in the order of events, each change of a
 * batch or a teaching as its own event (`unpack`). Unreadable and unknown lines are skipped, as everywhere.
 */
export async function readEvents(port: Port, homes: readonly string[]): Promise<SingleEvent[]> {
  const out = new Map<string, Line>();
  for (const home of homes) {
    for await (const { path } of logFiles(port.record, home)) {
      for (const line of ((await port.record.readText(path)) ?? "").split("\n")) {
        const parsed = line.trim() === "" ? null : parseLine(line);
        if (parsed?.kind === "event") out.set(parsed.event.id, parsed.event);
      }
    }
  }
  // Unpacked first: a batch's parts each keep their own place in the order (the sort is stable, so a teaching's keep
  // theirs).
  return [...out.values()].flatMap(unpack).sort(compareEvents);
}

/** Lines of a Space's own logs that are ordered after `stamp`: what a device wrote without having seen it deleted. */
export async function linesAfter(
  port: Port,
  space: SpaceId,
  stamp: Stamp,
): Promise<{ dev: DeviceId; month: string; lines: string[] }[]> {
  const out: { dev: DeviceId; month: string; lines: string[] }[] = [];
  const seen = new Set<string>(); // a repeated event (a file copied under another name) is one event
  for await (const { path, dev, month } of logFiles(port.record, spaceHome(space))) {
    const lines = ((await port.record.readText(path)) ?? "").split("\n").filter((line) => {
      const parsed = parseLine(line);
      if (parsed.kind !== "event" || compareEvents(parsed.event, stamp) <= 0 || seen.has(parsed.event.id)) return false;
      seen.add(parsed.event.id);
      return true;
    });
    if (lines.length > 0) out.push({ dev, month, lines });
  }
  return out;
}
