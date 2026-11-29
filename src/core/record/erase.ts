/**
 * Erasing a Space from the record's files: the one rule every files adapter
 * applies (the desktop's, the test fake), so it is written once.
 *
 * The record's port has exactly one way to remove anything, `eraseSpace(id)`
 * (port.ts). It takes a Space's id, never a path, and removes `spaces/<id>/`
 * whole: the logs of every device, lessons, the overview, notes. Before it
 * removes a byte it makes sure the record-wide marker `erased/<id>.json` is
 * there, writing it if it is not. It writes a marker only when the Space's own
 * logs show it archived, deleted, or split or merged away, hold nothing
 * from a newer Jukpo, and every Space it was split or merged into (which read
 * its logs) is marked already. Once a marker is there the request is always
 * granted: another device that has the marker but not yet the archive event
 * erases its copy all the same.
 *
 * When in doubt it does not erase: a marker whose bytes are not exactly a
 * marker's (torn, empty, a sync tool's placeholder) is no marker for erasing,
 * though it still stops writes into the folder; and every file under the
 * Space's `log/` is judged, however it is named (`everyFileOfLogs`), so a
 * newer Jukpo's line in a log laid out in a way this one does not read still
 * stops it.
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
 * logs do not say it is gone, or write a marker by hand.
 */
import { Fold } from "./fold";
import { parseLine } from "./events";
import { isId, type SpaceId } from "../ids";
import { everyFileOfLogs, spaceHome, SPACES_FOLDER } from "./log";

/** The record's folder of markers. */
export const ERASED_FOLDER = "erased";
export const markerPath = (space: SpaceId): string => `${ERASED_FOLDER}/${space}.json`;
/** The same bytes on every device, so two devices erasing at once write one file, not a sync conflict. No title: a marker says only that the Space is gone. */
export const markerText = (space: SpaceId): string => `${JSON.stringify({ format: 1, space })}\n`;
/** Whether `text` is a marker for `space`: exactly its bytes, nothing torn or foreign. */
export const isMarker = (space: SpaceId, text: string | null): boolean => text === markerText(space);

/** A relative path as its segments, "." and ".." resolved; null if it climbs out of the root (the adapter refuses those anyway). */
function segments(path: string): string[] | null {
  const out: string[] = [];
  for (const part of path.split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out;
}

/**
 * Why a write to `path` in the record must be refused, if it must:
 * - "marker": anything under `erased/` (only `eraseSpace` makes one);
 * - "unsafe": a name a file system may read as another (a trailing dot or space, which Windows drops; ":" or "~", a stream
 *   or an 8.3 short name), or a folder under `spaces/` that is not exactly a Space's id, or `spaces` or `erased` spelt in
 *   other case: each could reach a folder the checks below would not recognise;
 * - "space": the Space whose folder it is in (the caller refuses it if that Space has a marker file).
 */
export function writeGuard(path: string): { kind: "marker" } | { kind: "unsafe" } | { kind: "space"; space: SpaceId } | null {
  const parts = segments(path);
  if (!parts || parts.length === 0) return null;
  if (parts.some((p) => /[. ]$/.test(p) || /[:~]/.test(p))) return { kind: "unsafe" };
  const top = parts[0]!;
  if (top.toLowerCase() === ERASED_FOLDER) return { kind: "marker" };
  if (top.toLowerCase() !== SPACES_FOLDER) return null;
  if (top !== SPACES_FOLDER) return { kind: "unsafe" };
  if (parts.length === 1) return null;
  const space = parts[1]!;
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
  const gone = !!e && (e.deleted !== null || e.retired !== null || e.get<boolean | null>("archived") === true);
  return { gone, newer: fold.unknownStructural, successors: fold.successorsOf(space) };
}

/** What an adapter gives the rule: its own reads, a write that fails if the file is there, and the removal of one folder. */
interface EraseOps {
  readText(path: string): Promise<string | null>;
  list(path: string): Promise<{ name: string; kind: "file" | "dir" }[]>;
  /** Writes the file only if nothing is there (true if it wrote). */
  writeAbsent(path: string, text: string): Promise<boolean>;
  /** Removes the folder and everything in it; succeeds if it is gone already. */
  removeFolder(path: string): Promise<void>;
}

type EraseRefusal = "INVALID" | "NOT_ARCHIVED" | "NEWER" | "STILL_READ" | "MARKER_DAMAGED";

/** Why `eraseSpace` refused, touching nothing. */
export class EraseRefused extends Error {
  constructor(readonly code: EraseRefusal, space: string) {
    super(`${code}: eraseSpace ${code === "INVALID" ? "(not a Space id)" : space}`);
    this.name = "EraseRefused";
  }
}

/** The rule: the marker (if the Space may have one), then the folder. */
export async function eraseSpaceWith(ops: EraseOps, space: string): Promise<void> {
  if (!isId("s", space)) throw new EraseRefused("INVALID", space);
  const marker = await ops.readText(markerPath(space));
  if (marker !== null && !isMarker(space, marker)) throw new EraseRefused("MARKER_DAMAGED", space);
  if (marker === null) {
    const texts: string[] = [];
    for await (const path of everyFileOfLogs(ops, spaceHome(space))) texts.push((await ops.readText(path)) ?? "");
    const check = eraseCheck(space, texts);
    if (!check.gone) throw new EraseRefused("NOT_ARCHIVED", space);
    if (check.newer) throw new EraseRefused("NEWER", space);
    for (const s of check.successors) if (!isMarker(s, await ops.readText(markerPath(s)))) throw new EraseRefused("STILL_READ", space);
    await ops.writeAbsent(markerPath(space), markerText(space));
  }
  await ops.removeFolder(spaceHome(space));
}
