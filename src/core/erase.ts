/**
 * Erasing a Space from the record's files: the one rule every files adapter
 * applies (the desktop's, the test fake), so it is written once.
 *
 * The record's port has exactly one way to remove anything, `eraseSpace(id)`
 * (port.ts). It takes a Space's id, never a path, and removes `spaces/<id>/`
 * whole: the logs of every device, lessons, the overview, notes. Before it
 * removes a byte it makes sure the record-wide marker `erased/<id>.json` is
 * there, writing it if it is not; and it writes a marker only for a Space its
 * own logs show in the trash, deleted, or retired (split or merged away), so a
 * live Space cannot be erased by asking. Once a marker is there, the request is
 * always granted: another device that has the marker but not yet the trash
 * event erases its copy all the same.
 *
 * What must stay true, and what a caller may rely on:
 * - **The marker comes first.** A crash after it and before the folder is gone
 *   is finished by the next request (the core asks again at every start), and
 *   a device that sees only the marker erases its own copy.
 * - **A marker is final.** Nothing writes under `erased/` but this rule (an
 *   adapter refuses every other write there), and nothing writes into the
 *   folder of a Space that has a marker (`writeRefused`): a device that had not
 *   seen the marker and appends to its log in that Space is refused once it
 *   has, and never makes the folder again. Lines it wrote before are erased
 *   with the folder the next time it is asked, not kept aside.
 * - Nothing outside `spaces/<id>/` and the marker is touched.
 */
import { Fold } from "./fold";
import { parseLine } from "./events";
import { isId, type SpaceId } from "./ids";

/** The record's folder of markers. */
export const ERASED_FOLDER = "erased";
export const markerPath = (space: SpaceId): string => `${ERASED_FOLDER}/${space}.json`;
/** The same bytes on every device, so two devices erasing at once write one file, not a sync conflict. No title: a marker says only that the Space is gone. */
export const markerText = (space: SpaceId): string => `${JSON.stringify({ format: 1, space })}\n`;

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
 * Why a write to `path` in the record must be refused, if it must: "marker" for anything under `erased/` (only `eraseSpace`
 * makes one), or the Space whose folder it is in (the caller then refuses it if that Space has a marker). Compared without
 * case, since a Mac's or Windows's folder names are.
 */
export function writeGuard(path: string): { kind: "marker" } | { kind: "space"; space: SpaceId } | null {
  const parts = segments(path);
  if (!parts || parts.length === 0) return null;
  const top = parts[0]!.toLowerCase();
  if (top === ERASED_FOLDER) return { kind: "marker" };
  const space = parts[1]?.toLowerCase();
  if (top === "spaces" && parts.length > 1 && isId("s", space)) return { kind: "space", space };
  return null;
}

/** Whether a Space's own log lines show it in the trash, deleted, or retired: the only Spaces a marker may be written for. */
export function mayErase(space: SpaceId, logTexts: Iterable<string>): boolean {
  const fold = new Fold();
  for (const text of logTexts) for (const line of text.split("\n")) if (line.trim() !== "") fold.add(parseLine(line));
  fold.settle();
  // Its create need not be here: a split's part is made by an event in its source's log.
  const e = fold.entities.get(space);
  if (!e) return false;
  return e.deleted !== null || e.retired !== null || (e.get<number | null>("trashed") ?? null) !== null;
}

/** What an adapter gives the rule: its own reads, a write that fails if the file is there, and the removal of one folder. */
export interface EraseOps {
  readText(path: string): Promise<string | null>;
  list(path: string): Promise<{ name: string; kind: "file" | "dir" }[]>;
  /** Writes the file only if nothing is there (true if it wrote). */
  writeAbsent(path: string, text: string): Promise<boolean>;
  /** Removes the folder and everything in it; succeeds if it is gone already. */
  removeFolder(path: string): Promise<void>;
}

/** Why `eraseSpace` refused: not an id, or a Space that is neither marked nor in the trash. */
export class EraseRefused extends Error {
  constructor(readonly code: "INVALID" | "NOT_TRASHED", space: string) {
    super(`${code}: eraseSpace ${code === "INVALID" ? "(not a Space id)" : space}`);
    this.name = "EraseRefused";
  }
}

/** The rule: the marker (if the Space may have one), then the folder. */
export async function eraseSpaceWith(ops: EraseOps, space: string): Promise<void> {
  if (!isId("s", space)) throw new EraseRefused("INVALID", space);
  const marker = markerPath(space);
  if ((await ops.readText(marker)) === null) {
    const texts: string[] = [];
    for (const dev of await ops.list(`spaces/${space}/log`)) {
      if (dev.kind !== "dir") continue;
      for (const file of await ops.list(`spaces/${space}/log/${dev.name}`)) {
        if (file.kind === "file" && file.name.endsWith(".jsonl")) texts.push((await ops.readText(`spaces/${space}/log/${dev.name}/${file.name}`)) ?? "");
      }
    }
    if (!mayErase(space, texts)) throw new EraseRefused("NOT_TRASHED", space);
    await ops.writeAbsent(marker, markerText(space));
  }
  await ops.removeFolder(`spaces/${space}`);
}
