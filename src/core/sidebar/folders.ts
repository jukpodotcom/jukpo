/**
 * Folders: how a learner groups Spaces in the sidebar, one level deep, kept per device and not part of the record.
 * Owns every rule about them: the stored shape, the order, where a Space can move and what a drop means. Immutable:
 * a function returns the state it was given when nothing changes.
 *
 * The state is never asked to be consistent: a Space that is gone, or names a folder that is gone, simply has no
 * folder, so no deletion has to repair it. A Space not here yet (still syncing) keeps its folder until it arrives.
 */
import type { FolderId } from "../ids";
import { orderFolders, plain, type SortId } from "./order";
import { isObject } from "../record/schema";

export interface Folder {
  readonly id: FolderId;
  readonly title: string;
  readonly open: boolean;
}

export interface Folders {
  readonly folders: readonly Folder[];
  /** The folder a Space is in; a Space with no entry is in none. */
  readonly of: Readonly<Record<string, FolderId>>;
}

const NEW_FOLDER = "New folder";

export const noFolders = (): Folders => ({ folders: [], of: {} });

/**
 * A sidebar row: a folder (with how many Spaces are in it, drawn or not), or a Space and its folder (null: top level).
 */
export type Entry<S> =
  | { readonly kind: "folder"; readonly folder: Folder; readonly count: number }
  | { readonly kind: "space"; readonly space: S; readonly folder: FolderId | null };

/** The state as stored: what `parseFolders` reads back. */
export const serializeFolders = (
  state: Folders,
): { readonly folders: readonly Folder[]; readonly of: Readonly<Record<string, FolderId>> } => ({
  folders: state.folders,
  of: state.of,
});

/** Any non-empty string: stored ids need not carry the `f_` prefix. */
const isStoredFolderId = (x: unknown): x is FolderId => typeof x === "string" && x !== "";

/** The state as stored: anything unreadable is no folders; a malformed entry is dropped. */
export function parseFolders(raw: unknown): Folders {
  if (!isObject(raw)) return noFolders();
  const seen = new Set<string>();
  const folders: Folder[] = [];
  const stored: unknown = raw["folders"];
  for (const f of Array.isArray(stored) ? stored : []) {
    if (!isObject(f) || !isStoredFolderId(f["id"]) || seen.has(f["id"]) || typeof f["title"] !== "string") continue;
    seen.add(f["id"]);
    folders.push({ id: f["id"], title: f["title"], open: f["open"] !== false });
  }
  const of: Record<string, FolderId> = {};
  for (const [space, folder] of Object.entries(isObject(raw["of"]) ? raw["of"] : {})) {
    if (isStoredFolderId(folder) && seen.has(folder)) of[space] = folder;
  }
  return { folders, of };
}

const folderOf = (state: Folders, space: string): Folder | undefined =>
  state.folders.find((f) => f.id === state.of[space]);

/** Whether `space` is in a folder that exists: what makes the "Move out of folder" row show while it is dragged. */
export const isInFolder = (state: Folders, space: string): boolean => folderOf(state, space) !== undefined;

/** The title of the folder `space` is in, or null: what a search result says before the Space's name. */
export const folderTitleOf = (state: Folders, space: string): string | null => folderOf(state, space)?.title ?? null;

/**
 * The sidebar's order, as entries: folders first, each followed by its Spaces, then the Spaces in no folder.
 * `ordered` is the Spaces in the learner's sort. A closed folder's Spaces are here too; `rows` leaves them out.
 */
export function arrange<S extends { readonly id: string }>(
  ordered: readonly S[],
  state: Folders,
  sort: SortId,
): Entry<S>[] {
  const entries: Entry<S>[] = [];
  for (const folder of orderFolders(state.folders, sort)) {
    const inside = ordered.filter((space) => state.of[space.id] === folder.id);
    entries.push({ kind: "folder", folder, count: inside.length });
    for (const space of inside) entries.push({ kind: "space", space, folder: folder.id });
  }
  for (const space of ordered) if (!folderOf(state, space.id)) entries.push({ kind: "space", space, folder: null });
  return entries;
}

/** `space` in folder `folder`, or in none when that is null or not a folder. */
export function moveTo(state: Folders, space: string, folder: FolderId | null): Folders {
  const to = state.folders.some((f) => f.id === folder) ? (folder ?? undefined) : undefined;
  if (state.of[space] === to) return state;
  const rest = Object.fromEntries(Object.entries(state.of).filter(([id]) => id !== space));
  return { ...state, of: to ? { ...rest, [space]: to } : rest };
}

/**
 * A new, empty, open folder titled `named`, or "New folder", "New folder 2" and so on: the lowest number no folder has.
 */
export function addFolder(state: Folders, id: FolderId, named?: string): Folders {
  const titles = new Set(state.folders.map((f) => f.title));
  let title = named ?? NEW_FOLDER;
  if (named === undefined) for (let n = 2; titles.has(title); n++) title = `${NEW_FOLDER} ${n}`;
  return { ...state, folders: [...state.folders, { id, title, open: true }] };
}

/** Folder `id` renamed. A blank title, or the same one, is no change. */
export function renameFolder(state: Folders, id: FolderId, title: string): Folders {
  const text = title.trim();
  if (!text || state.folders.every((f) => f.id !== id || f.title === text)) return state;
  return { ...state, folders: state.folders.map((f) => (f.id === id ? { ...f, title: text } : f)) };
}

/** Folder `id` open or closed. */
export function setOpen(state: Folders, id: FolderId, open: boolean): Folders {
  if (state.folders.every((f) => f.id !== id || f.open === open)) return state;
  return { ...state, folders: state.folders.map((f) => (f.id === id ? { ...f, open } : f)) };
}

/** `state` with the folder of `space` open: a Space opened from search must be visible in the sidebar. */
export function reveal(state: Folders, space: string): Folders {
  const folder = folderOf(state, space);
  return folder ? setOpen(state, folder.id, true) : state;
}

/** `state` without the entries of erased Spaces: unlike one merely gone, an erased Space never comes back. */
export function forgetSpaces(state: Folders, gone: ReadonlySet<string>): Folders {
  if (!Object.keys(state.of).some((s) => gone.has(s))) return state;
  return { ...state, of: Object.fromEntries(Object.entries(state.of).filter(([s]) => !gone.has(s))) };
}

/** Folder `id` deleted; its Spaces are in no folder. */
export function deleteFolder(state: Folders, id: FolderId): Folders {
  if (state.folders.every((f) => f.id !== id)) return state;
  return {
    folders: state.folders.filter((f) => f.id !== id),
    of: Object.fromEntries(Object.entries(state.of).filter(([, folder]) => folder !== id)),
  };
}

/** What a Space was dropped on: a folder row, a Space row, or anything else (null). */
export type DropTarget =
  { readonly kind: "folder"; readonly id: FolderId } | { readonly kind: "space"; readonly id: string } | null;

/**
 * What dropping `space` onto `onto` means: onto a folder or a Space under one, into that folder; onto anything else,
 * out of its folder.
 */
export function dropOnto(state: Folders, space: string, onto: DropTarget): Folders {
  if (onto?.kind === "folder") return moveTo(state, space, onto.id);
  if (onto?.kind === "space") return moveTo(state, space, state.of[onto.id] ?? null);
  return moveTo(state, space, null);
}

/** One row of the "Move to…" picker. */
export type PickerRow =
  | { readonly kind: "none" }
  | { readonly kind: "folder"; readonly id: FolderId; readonly title: string; readonly current: boolean }
  /** `title` is what was typed, trimmed; null for an empty search, which makes a numbered "New folder". */
  | { readonly kind: "new"; readonly title: string | null };

/** Whether every word of `query` is somewhere in `title`, in any order. */
function matches(title: string, query: string): boolean {
  const name = plain(title);
  return plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => name.includes(word));
}

/**
 * The rows of the picker for `space` and what was typed: "No folder" (only for a Space in a folder), every folder by
 * name (the Space's own is not choosable), then a new-folder row unless a folder has exactly the typed name.
 */
export function pickerRows(state: Folders, space: string, query: string): PickerRow[] {
  const typed = query.trim();
  const current = folderOf(state, space);
  const rows: PickerRow[] = [];
  if (current && matches("No folder", typed)) rows.push({ kind: "none" });
  for (const f of orderFolders(state.folders))
    if (matches(f.title, typed)) rows.push({ kind: "folder", id: f.id, title: f.title, current: f === current });
  if (!typed || !state.folders.some((f) => plain(f.title) === plain(typed)))
    rows.push({ kind: "new", title: typed || null });
  return rows;
}

/** Whether a picker row can be picked: all but the Space's own folder. */
export const choosable = (row: PickerRow): boolean => !(row.kind === "folder" && row.current);

/** The row Up (-1) or Down (1) from `at` (-1 for none), skipping rows that cannot be chosen; -1 if none can. */
export function stepRow(rows: readonly PickerRow[], at: number, delta: 1 | -1): number {
  for (let i = at + delta; i >= 0 && i < rows.length; i += delta) {
    const row = rows[i];
    if (row && choosable(row)) return i;
  }
  const here = rows[at];
  if (here && choosable(here)) return at;
  return rows.findIndex(choosable);
}

/**
 * Picking `row` for `space`: the folders after it, and `rename`, a folder just made without a name for the caller to
 * rename.
 */
export function pick(
  state: Folders,
  space: string,
  row: PickerRow,
  makeId: () => FolderId,
): { state: Folders; rename: FolderId | null } {
  if (!choosable(row)) return { state, rename: null };
  if (row.kind === "none") return { state: moveTo(state, space, null), rename: null };
  if (row.kind === "folder") return { state: moveTo(state, space, row.id), rename: null };
  const id = makeId();
  return { state: moveTo(addFolder(state, id, row.title ?? undefined), space, id), rename: row.title ? null : id };
}
