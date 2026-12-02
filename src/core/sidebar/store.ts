/**
 * The sidebar/ folder owns how the learner arranges the sidebar on this device:
 * the sort (order), the folders and what a drop means (folders), and the file
 * that keeps them and what the sidebar draws from them (this module). None of it
 * is the learning record.
 *
 * What the sidebar remembers on this device: the sort, the width, whether it is
 * collapsed to its rail, and the folders, in the device folder's `sidebar.json`. Per device, never in the
 * record: a folder is how one learner arranges one screen, and syncing it
 * would make two devices argue.
 *
 * Hides: the file's shape and that reading never fails (a file that is missing,
 * torn or from a newer Jukpo is the defaults, field by field), and the width's
 * limits (a stored width outside them is brought inside, so a damaged file
 * cannot make a sidebar that cannot be dragged back), and that a closed folder's
 * Spaces are not drawn yet are still in the order (search finds them).
 */
import { arrange, noFolders, parseFolders, serializeFolders, type Entry, type Folders } from "./folders";
import { DEFAULT_SORT, validSort, type SortId } from "./order";

export const MIN_WIDTH = 180;
export const MAX_WIDTH = 420;
export const DEFAULT_WIDTH = 232;

export interface Sidebar {
  readonly sort: SortId;
  readonly width: number;
  readonly folders: Folders;
  /** Only the rail is drawn: the learner collapsed it. */
  readonly collapsed: boolean;
}

export const DEFAULT_SIDEBAR: Sidebar = {
  sort: DEFAULT_SORT,
  width: DEFAULT_WIDTH,
  folders: noFolders(),
  collapsed: false,
};

export const clampWidth = (width: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));

export function parseSidebar(text: string | null): Sidebar {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text ?? "null");
  } catch {
    // a file that does not parse is the defaults
  }
  const o = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    sort: validSort(o["sort"]),
    width: typeof o["width"] === "number" && Number.isFinite(o["width"]) ? clampWidth(o["width"]) : DEFAULT_WIDTH,
    folders: parseFolders(o),
    collapsed: o["collapsed"] === true,
  };
}

export const serializeSidebar = (s: Sidebar): string =>
  `${JSON.stringify({ format: 1, sort: s.sort, width: s.width, collapsed: s.collapsed, ...serializeFolders(s.folders) }, null, 2)}\n`;

/** `sidebar` with its folders changed by `change` (one of folders.ts's): the same object when they are unchanged. */
export function withFolders(sidebar: Sidebar, change: (folders: Folders) => Folders): Sidebar {
  const folders = change(sidebar.folders);
  return folders === sidebar.folders ? sidebar : { ...sidebar, folders };
}

/**
 * What the sidebar draws, top to bottom, for `ordered` (the Spaces in its sort): folders and the Spaces in them that are open,
 * then the Spaces in no folder. A closed folder's row still counts its Spaces.
 */
export function rows<S extends { readonly id: string }>(ordered: readonly S[], sidebar: Sidebar): Entry<S>[] {
  const open = new Set(sidebar.folders.folders.filter((f) => f.open).map((f) => f.id as string));
  return arrange(ordered, sidebar.folders, sidebar.sort).filter(
    (e) => e.kind === "folder" || e.folder === null || open.has(e.folder),
  );
}

/** `ordered` (the Spaces in the sidebar's sort) as the sidebar lists them, closed folders included: the order search goes through. */
export const inSidebarOrder = <S extends { readonly id: string }>(ordered: readonly S[], sidebar: Sidebar): S[] =>
  arrange(ordered, sidebar.folders, sidebar.sort).flatMap((e) => (e.kind === "space" ? [e.space] : []));
