/**
 * Erasing a Space from the record's files: the one rule every files adapter
 * applies (the desktop's, the test fake), and the one the record asks before
 * it asks the port (`erasePlan`), so it is written once.
 *
 * The record's port has exactly one way to remove anything, `eraseSpace(id)`
 * (port.ts). It takes a Space's id, never a path, and removes `spaces/<id>/`
 * whole: the logs of every device, lessons, the overview, notes. Before it
 * removes a byte it makes sure the record-wide marker `erased/<id>.json` is
 * there, writing it if it is not. It writes a marker only when the Space's own
 * logs show it archived, deleted, or split or merged away, hold nothing
 * from a newer Jukpo, every Space it was split or merged into (which read
 * its logs) is marked already, and no other Space of its lineage that stays
 * reads them (`erasePlan`). Once a marker is there the request is always
 * granted: another device that has the marker but not yet the archive event
 * erases its copy all the same.
 *
 * A Space reads every log of its lineage, not only those of the Spaces it came from: an edit made on a device that had
 * not yet seen a split can put an area in one part while an idea in it was written to the other part's log. So whether
 * a Space that stays reads a log is judged the one way that matters, its state with and without it, whole (an archived
 * Space's content too, which unarchiving brings back), after each folder the erasure removes, since it may stop between
 * two. It is judged under the app's own learning rules, not this device's `rules.json`: the port cannot read the
 * device's files, and the record and the port must decide alike.
 *
 * When in doubt it does not erase: a marker whose bytes are not exactly a
 * marker's (torn, empty, a sync tool's placeholder) is no marker for erasing,
 * though it still stops writes into the folder; a marker write that loses to
 * a file it did not write erases only if that file is exactly the marker;
 * every file under the Space's `log/` is read, however it is named
 * (`everyFileOfLogs`), so a newer Jukpo's line in a log laid out in a way this
 * one does not read still stops it, though only the logs its readers read say
 * it is gone (a stale backup's archive event does not); a Space of its lineage still waiting
 * for its create, which will read its logs once it arrives, keeps it; and a
 * Space split or merged away that the port would not mark (its marker file
 * not exactly a marker, say) is not taken along, so nothing is refused once a
 * folder is gone.
 *
 * Nothing is erased in a record made by a newer Jukpo (its `jukpo-record.json`
 * says a later format), not even a Space marked already: the record is frozen
 * there, and the port must not do what the record would not.
 *
 * What must stay true, and what a caller may rely on:
 * - **The marker comes first.** A crash after it and before the folder is gone
 *   is finished by the next request (the core asks again whenever it reads),
 *   and a device that sees only the marker erases its own copy.
 * - **A marker is final.** Nothing writes under `erased/` but this rule (an
 *   adapter refuses every other write there), and nothing writes into the
 *   folder of a Space that has a marker file (`writeGuard`): a device that had
 *   not seen the marker and appends to its log in that Space is refused once it
 *   has, and never makes the folder again. Lines it wrote before are erased
 *   with the folder the next time it is asked, not kept aside.
 * - Nothing outside `spaces/<id>/` and the marker is touched.
 *
 * Against a renderer that is not the app's (the port is a boundary), this
 * guards the files, not the learner's intent: such a renderer could append a
 * archive event first. What it cannot do is name a path, erase a Space whose
 * logs do not say it is gone or that another Space still reads, or write a
 * marker by hand.
 */
import { Fold } from "./fold";
import { bool } from "./schema";
import { parseLine, type Parsed } from "./events";
import { isId, type SpaceId } from "../ids";
import { everyFileOfLogs, logFiles, readLines, spaceHome, SPACES_FOLDER, type LogReads } from "./log";
import { view, whole } from "./replay";
import { isRecordPath } from "./record-path";
import { DEFAULT_RULES } from "../learning/rules";
import { isFrozen, RECORD_MARKER } from "./record-marker";

/** The record's folder of markers. */
export const ERASED_FOLDER = "erased";
export const markerPath = (space: SpaceId): string => `${ERASED_FOLDER}/${space}.json`;
/**
 * The same bytes on every device, so two devices erasing at once write one file, not a sync conflict. No title: a
 * marker says only that the Space is gone.
 */
export const markerText = (space: SpaceId): string => `${JSON.stringify({ format: 1, space })}\n`;
/** Whether `text` is a marker for `space`: exactly its bytes, nothing torn or foreign. */
export const isMarker = (space: SpaceId, text: string | null): boolean => text === markerText(space);

/**
 * Every file under `erased/` named for a Space, with its text (null if it went before it was read): a Space is erased
 * only where `isMarker` says so.
 */
export async function markerFiles(files: LogReads): Promise<{ space: SpaceId; text: string | null }[]> {
  const out: { space: SpaceId; text: string | null }[] = [];
  for (const e of await files.list(ERASED_FOLDER)) {
    const space = e.kind === "file" && e.name.endsWith(".json") ? e.name.slice(0, -5) : null;
    if (isId("s", space)) out.push({ space, text: await files.readText(markerPath(space)) });
  }
  return out;
}

/**
 * Why a write to `path` in the record must be refused, if it must:
 * - "marker": anything under `erased/` (only `eraseSpace` makes one);
 * - "unsafe": a path not spelt as a record path (record-path.ts), which the file system could read as another; a name a
 *   file system may read as another (a trailing dot or space, which Windows drops; ":" or "~", a stream or an 8.3 short
 *   name), or a folder under `spaces/` that is not exactly a Space's id, or `spaces` or `erased` spelt in other case:
 *   each could reach a folder the checks below would not recognise;
 * - "space": the Space whose folder it is in (the caller refuses it if that Space has a marker file).
 */
export function writeGuard(
  path: string,
): { kind: "marker" } | { kind: "unsafe" } | { kind: "space"; space: SpaceId } | null {
  if (!isRecordPath(path)) return { kind: "unsafe" };
  if (path === "") return null;
  const parts = path.split("/");
  if (parts.some((p) => /[. ]$/.test(p) || /[:~]/.test(p))) return { kind: "unsafe" };
  const [top = "", space = ""] = parts;
  if (top.toLowerCase() === ERASED_FOLDER) return { kind: "marker" };
  if (top.toLowerCase() !== SPACES_FOLDER) return null;
  if (top !== SPACES_FOLDER) return { kind: "unsafe" };
  if (parts.length === 1) return null;
  return isId("s", space) ? { kind: "space", space } : { kind: "unsafe" };
}

/** What a Space's own logs say about erasing it. */
interface EraseCheck {
  /** Archived, deleted, or split or merged away. */
  readonly gone: boolean;
  /** A line from a newer Jukpo that may have changed it: it is not this app's to judge. */
  readonly newer: boolean;
  /** Every Space it was split or merged into: each reads its logs, so each must be marked first. */
  readonly successors: readonly SpaceId[];
}

export function eraseCheck(space: SpaceId, logTexts: Iterable<string>): EraseCheck {
  const fold = new Fold();
  for (const text of logTexts) for (const line of text.split("\n")) if (line.trim() !== "") fold.add(parseLine(line));
  fold.settle();
  // Its create need not be here: a split's part is made by an event in its source's log.
  const e = fold.entities.get(space);
  const gone = !!e && (e.deleted !== null || e.retired !== null || e.get("archived", bool) === true);
  return { gone, newer: fold.unknownStructural, successors: fold.successorsOf(space) };
}

/** What Delete forever of a Space takes, and what stops it. */
export interface ErasePlan {
  /**
   * The folders it erases, in the order the port must be asked: the Space's, then those of its lineage split or merged
   * away into Spaces that go too or are gone, each one the port would mark when its turn comes.
   */
  readonly ids: readonly SpaceId[];
  /**
   * The Spaces that stay yet read the logs of `ids`: what it was split or merged into, then any whose state would
   * change once the first of them is gone, or the first two, and so on to all. Nothing is erased while there is one.
   */
  readonly readers: readonly SpaceId[];
}

/**
 * What erasing `space` would take, from the record's files as they are now: one read of every Space's logs and the
 * markers. Spaces of its lineage split or merged away go with it once everything they were split or merged into is
 * going too or gone, and only if the port would mark each when its turn comes (`markRefusal`, and no marker file there
 * that is not a marker, nor a folder), so the port never refuses one after a folder is gone; one that is live,
 * archived, waiting, made by a newer Jukpo or without a folder is never taken, and is a reader if its state would
 * change. The port removes the folders one at a time and may be stopped between two, so a Space that stays is judged
 * after each, not only after the last: two folders that cancel out together may not when one is gone. The logs that
 * stay are folded first in every fold compared, so they meet every shared thing in the same order and equal states
 * serialise alike.
 */
export async function erasePlan(files: LogReads, space: SpaceId): Promise<ErasePlan> {
  const markers = await markerFiles(files);
  const gone = new Set(markers.filter((m) => isMarker(m.space, m.text)).map((m) => m.space));
  const damaged = new Set(markers.filter((m) => m.text !== null && !isMarker(m.space, m.text)).map((m) => m.space));
  // A folder where a marker goes is no marker either, and the port could not read one there once it reached that Space.
  for (const e of await files.list(ERASED_FOLDER)) {
    const named = e.name.slice(0, -".json".length);
    if (e.kind === "dir" && e.name.endsWith(".json") && isId("s", named)) damaged.add(named);
  }
  const lines = new Map<SpaceId, Parsed[]>();
  for (const dir of await files.list(SPACES_FOLDER))
    if (dir.kind === "dir" && isId("s", dir.name)) lines.set(dir.name, await readLines(files, dir.name));
  const foldOf = (members: readonly SpaceId[]) => {
    const fold = new Fold();
    for (const m of members) for (const line of lines.get(m) ?? []) fold.add(line);
    return fold;
  };
  // Its lineage is linked by a split or a merge in some Space's log, its own or (for a split's part) its source's.
  const lineage = foldOf([...lines.keys()])
    .lineageOf(space)
    .filter((m) => !gone.has(m));
  const members = foldOf([space, ...lineage]);
  const successors = members.successorsOf(space).filter((m) => !gone.has(m));
  if (successors.length > 0) return { ids: [space], readers: successors };
  const ids: SpaceId[] = [space];
  // Marked by the time the port reaches a Space the plan takes: gone already, or erased before it.
  const markedFirst = async (s: SpaceId) => gone.has(s) || ids.includes(s);
  for (let more = true; more;) {
    more = false;
    for (const m of lineage) {
      if (ids.includes(m) || !lines.has(m) || damaged.has(m)) continue;
      const theirs = view(members, m, DEFAULT_RULES);
      const into = members.successorsOf(m);
      if (
        (theirs.status === "retired" || theirs.status === "deleted") &&
        !theirs.readOnly &&
        into.length > 0 &&
        into.every((x) => gone.has(x) || ids.includes(x)) &&
        (await markRefusal(files, m, markedFirst)) === null
      ) {
        ids.push(m);
        more = true;
      }
    }
  }
  const staying = lineage.filter((m) => !ids.includes(m));
  const all = foldOf([...staying, ...ids]);
  const afterEach = ids.map((_, k) => foldOf([...staying, ...ids.slice(k + 1)]));
  // One still waiting for its create shows nothing either way, yet will read these logs once it arrives: it cannot be
  // judged now, so it is a reader until it can.
  const readers = staying.filter((m) => {
    const now = whole(all, m, DEFAULT_RULES);
    if (now.status === "waiting") return true;
    const said = JSON.stringify(now);
    return afterEach.some((fold) => JSON.stringify(whole(fold, m, DEFAULT_RULES)) !== said);
  });
  return { ids, readers };
}

/**
 * What an adapter gives the rule: its own reads, a write that fails if the file is there, and the removal of one
 * folder.
 */
interface EraseOps extends LogReads {
  /** Writes the file only if nothing is there (true if it wrote). */
  writeAbsent(path: string, text: string): Promise<boolean>;
  /** Removes the folder and everything in it; succeeds if it is gone already. */
  removeFolder(path: string): Promise<void>;
}

type EraseRefusal = "INVALID" | "NOT_ARCHIVED" | "NEWER" | "STILL_READ" | "MARKER_DAMAGED";

/**
 * Why the port would not mark `space`, its marker file not there, by its own logs (gone by the logs its readers read,
 * `logFiles`; a newer Jukpo's line in any file under them, `everyFileOfLogs`) and whether `marked` says each Space it
 * was split or merged into has its marker; null if it would, once no Space that stays reads it (`erasePlan`). Asked by
 * the port of the Space it is to erase, and by the plan of each Space it takes along.
 */
async function markRefusal(
  files: LogReads,
  space: SpaceId,
  marked: (s: SpaceId) => Promise<boolean>,
): Promise<EraseRefusal | null> {
  // Gone, and into what, is what the Space's readers see (`logFiles`); every other file under its logs may only stop
  // it.
  const read: string[] = [];
  for await (const { path } of logFiles(files, spaceHome(space))) read.push((await files.readText(path)) ?? "");
  const check = eraseCheck(space, read);
  if (!check.gone) return "NOT_ARCHIVED";
  const all: string[] = [];
  for await (const path of everyFileOfLogs(files, spaceHome(space))) all.push((await files.readText(path)) ?? "");
  if (eraseCheck(space, all).newer) return "NEWER";
  for (const s of check.successors) if (!(await marked(s))) return "STILL_READ";
  return null;
}

/** Why `eraseSpace` refused, touching nothing. */
export class EraseRefused extends Error {
  constructor(
    readonly code: EraseRefusal,
    space: string,
  ) {
    super(`${code}: eraseSpace ${code === "INVALID" ? "(not a Space id)" : space}`);
    this.name = "EraseRefused";
  }
}

/** The rule: the marker (if the Space may have one), then the folder. */
export async function eraseSpaceWith(ops: EraseOps, space: string): Promise<void> {
  if (!isId("s", space)) throw new EraseRefused("INVALID", space);
  // The record freezes the same way (record.ts): what a newer Jukpo wrote is not this one's to erase, marked or not.
  if (isFrozen(await ops.readText(RECORD_MARKER))) throw new EraseRefused("NEWER", space);
  const marker = await ops.readText(markerPath(space));
  if (marker !== null && !isMarker(space, marker)) throw new EraseRefused("MARKER_DAMAGED", space);
  if (marker === null) {
    const refused = await markRefusal(ops, space, async (s) => isMarker(s, await ops.readText(markerPath(s))));
    if (refused) throw new EraseRefused(refused, space);
    if ((await erasePlan(ops, space)).readers.length > 0) throw new EraseRefused("STILL_READ", space);
    // A write that lost found a file that came in between (another device's marker, or something torn): only a marker
    // erases.
    if (
      !(await ops.writeAbsent(markerPath(space), markerText(space))) &&
      !isMarker(space, await ops.readText(markerPath(space)))
    )
      throw new EraseRefused("MARKER_DAMAGED", space);
  }
  await ops.removeFolder(spaceHome(space));
}
