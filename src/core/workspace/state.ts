/**
 * The window's state: the one snapshot the UI draws, and telling those who draw it that it changed.
 *
 * Owns: the parts the workspace holds (the route, the sidebar, the appearance, the notices…) and their publication.
 * Hides: that each change replaces the snapshot with a new object, with the Spaces, the sidebar's rows and the Archive worked
 * out from the parts by `derive` (the Space list shown is the record's, so they are never held apart from it).
 * A caller may rely on: `set` publishes at once, one snapshot per call; between calls `snapshot()` is the same object (React's
 * `useSyncExternalStore` asks that); a listener is told after the snapshot is replaced.
 */
import { learnerMessage } from "../learner-message";
import type { FolderId, SpaceId } from "../ids";
import type { SpaceEntry } from "../record/record";
import type { Appearance } from "../device/appearance";
import type { Entry } from "../sidebar/folders";
import type { Sidebar } from "../sidebar/store";
import type { Route, SettingsSection } from "./route";

/**
 * A Space in the Archive. `unarchivable` is false for one deleted before the Archive existed (that delete is final): it can
 * only be deleted forever. A Space another Space still reads (it was split or merged into it) is not listed.
 */
export interface ArchivedSpace {
  readonly entry: SpaceEntry;
  /** Whole days since it was archived, as of when the list was drawn: 0 is "today". */
  readonly daysAgo: number;
  readonly unarchivable: boolean;
}

/** What is being renamed in place, if anything. */
export type Editing = { readonly kind: "space"; readonly id: SpaceId } | { readonly kind: "folder"; readonly id: FolderId } | null;

export interface Snapshot {
  readonly status: "loading" | "ready" | "failed";
  /** Why the record did not open, for "failed"; safe to show. */
  readonly problem: string | null;
  readonly readOnly: boolean;
  /** The live Spaces, in the sidebar's sort (one being deleted, still undoable, left out). */
  readonly spaces: readonly SpaceEntry[];
  /** The Archive: the archived Spaces, the most recently archived first. */
  readonly archive: readonly ArchivedSpace[];
  /** A Space just archived, still undoable for `seconds`; null if none. */
  readonly pendingArchive: { readonly id: SpaceId; readonly title: string; readonly seconds: number } | null;
  readonly sidebar: Sidebar;
  /** What the sidebar draws, top to bottom: folders and the Spaces in them that are open, then the Spaces in no folder. */
  readonly rows: readonly Entry<SpaceEntry>[];
  readonly appearance: Appearance;
  readonly route: Route;
  readonly settingsSection: SettingsSection;
  readonly editing: Editing;
  /** The notes panel beside a Space's pages is open, not only its rail (remembered on this device). */
  readonly notesOpen: boolean;
  /** Its width in CSS px, within `PANEL_WIDTH` (remembered on this device). */
  readonly notesWidth: number;
  /** All notes' first-visit line is still to be shown (until dismissed, remembered on this device). */
  readonly notesPageHint: boolean;
  /** A move of the record that failed at this start and was left undone, for Home to say once (with a way to Storage); null if none or dismissed. */
  readonly moveNotice: string | null;
  /** Bumped every time the record is read again: what a screen that shows a Space or Home reads again for. (Work in progress does not bump it.) */
  readonly revision: number;
  /** Something that went wrong, to say once; cleared by `dismissNotice` or the next action. */
  readonly notice: string | null;
}

/** What is held; the Spaces, rows and Archive of a snapshot are worked out from it. */
export type Parts = Omit<Snapshot, "spaces" | "rows" | "archive">;

export interface WindowState {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Publishes the parts with `change`. */
  set(change: Partial<Parts>): void;
  /** Says `e` to the learner once (`notice`). */
  fail(e: unknown): void;
}

/** `derive` works out the rest of a snapshot from its parts; it is first asked when the snapshot is (not while the workspace is being made). */
export function createWindowState(initial: Parts, derive: (parts: Parts) => Pick<Snapshot, "spaces" | "rows" | "archive">): WindowState {
  let parts = initial;
  let state: Snapshot | null = null;
  const listeners = new Set<() => void>();
  const set = (change: Partial<Parts>): void => {
    parts = { ...parts, ...change };
    state = { ...parts, ...derive(parts) };
    for (const l of listeners) l();
  };
  return {
    snapshot: () => (state ??= { ...parts, ...derive(parts) }),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set,
    fail: (e) => set({ notice: learnerMessage(e) }),
  };
}
