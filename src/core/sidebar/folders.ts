/**
 * Folders: how a learner groups Spaces in the sidebar, one level deep, for
 * organising only. A folder has a name, an open or closed state and the Spaces
 * in it; it is not part of the learning record (it is kept per device, in
 * the device folder's sidebar.json) and holds no learning.
 *
 * Responsible for every rule about folders in one place: the stored shape, the
 * order they are listed in, where a Space can be moved and what a drop means.
 * Pure and immutable: each function returns the state it was given when
 * nothing changes.
 *
 * Defined out of existence: the state is never asked to be consistent. A Space
 * that is gone, or that names a folder that is gone, simply has no folder
 * (`arrange` ignores it), so no deletion has to repair it. A Space not here yet
 * (another device's, still syncing) keeps its folder until it arrives.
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

/** What a sidebar row is: a folder, or a Space and the folder it is drawn in (null: at the top level). */
/** A folder row says how many Spaces are in it, whether or not they are drawn. */
export type Entry<S> =
  | { readonly kind: "folder"; readonly folder: Folder; readonly count: number }
  | { readonly kind: "space"; readonly space: S; readonly folder: FolderId | null };

/** The state as stored, two fields of the sidebar's file (store.ts): what `parseFolders` reads back. */
export const serializeFolders = (
  state: Folders,
): { readonly folders: readonly Folder[]; readonly of: Readonly<Record<string, FolderId>> } => ({
  folders: state.folders,
  of: state.of,
});

/** A stored folder id: any non-empty string, as stored (the sidebar file's ids need not carry the `f_` prefix). */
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
 * The sidebar's order, as entries. `ordered` is the Spaces in the learner's
 * sort. Folders come first, ordered among themselves (order.ts), each followed
 * by its Spaces in the sort, an empty folder included; then the Spaces in no
 * folder, in the sort. A closed folder's Spaces are here too: what the
 * sidebar draws leaves them out (`rows`, store.ts), search keeps them.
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
 * A new, empty, open folder after the others, titled `named`, or "New folder", "New folder 2" and so on: the lowest
 * number no folder has.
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

/**
 * `state` with the folder of `space` open, so its row is drawn: a Space opened from search must be visible in the
 * sidebar.
 */
export function reveal(state: Folders, space: string): Folders {
  const folder = folderOf(state, space);
  return folder ? setOpen(state, folder.id, true) : state;
}

/**
 * `state` without the folder entries of Spaces erased from the record (Delete forever, here or on another device):
 * unlike a Space merely gone, one erased never comes back, so its entry is forgotten rather than ignored.
 */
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

/**
 * What a Space was dropped on: a folder row, a Space row, or anything else (the heading, Home, "Move out of folder",
 * empty room).
 */
export type DropTarget =
  { readonly kind: "folder"; readonly id: FolderId } | { readonly kind: "space"; readonly id: string } | null;

/**
 * What dropping `space` onto `onto` means, by what the sidebar drew: onto a
 * folder, into it; onto a Space listed under a folder, into that folder; onto
 * anything else (a Space at the top level, the heading, nothing), out of its folder.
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
 * The rows of the picker for `space` and what was typed: "No folder" first
 * (only for a Space in a folder), then every folder by name, A to Z (the
 * Space's own marked and not choosable), then the new-folder row last: what was
 * typed, unless a folder has exactly that name. Typing keeps the rows whose
 * name has every word.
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

/**
 * The row Up (-1) or Down (1) from `at`, passing over rows that cannot be chosen and staying put at the ends; `at` may
 * be -1 for none. -1 if no row can be chosen.
 */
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
 * Picking `row` for `space`: the folders after it, and `rename`, the id of a
 * folder just made without a name, which the caller then starts renaming
 * (else null). `makeId` is called only when a folder is made.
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
