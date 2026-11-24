/**
 * The sidebar/ folder owns how the learner arranges the sidebar on this device:
 * the sort (order), the folders and what a drop means (folders), and the file
 * that keeps them (this module). None of it is the learning record.
 *
 * What the sidebar remembers on this device: the sort, the width, whether it is
 * collapsed to its rail, and the folders, in the device folder's `sidebar.json`. Per device, never in the
 * record: a folder is how one learner arranges one screen, and syncing it
 * would make two devices argue.
 *
 * Hides: the file's shape and that reading never fails (a file that is missing,
 * torn or from a newer Jukpo is the defaults, field by field), and the width's
 * limits (a stored width outside them is brought inside, so a damaged file
 * cannot make a sidebar that cannot be dragged back).
 */
import { noFolders, parseFolders, type Folders } from "./folders";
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

export const DEFAULT_SIDEBAR: Sidebar = { sort: DEFAULT_SORT, width: DEFAULT_WIDTH, folders: noFolders(), collapsed: false };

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

export const serializeSidebar = (s: Sidebar): string => `${JSON.stringify({ format: 1, sort: s.sort, width: s.width, collapsed: s.collapsed, folders: s.folders.folders, of: s.folders.of }, null, 2)}\n`;
