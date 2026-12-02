/**
 * The window's state: the one snapshot the UI draws, and telling those who draw it that it changed. Each change
 * replaces the snapshot with a new object, with the Spaces, rows and Archive worked out from the parts by `derive`, so
 * they are never held apart from the record. `set` publishes at once, one snapshot per call; between calls
 * `snapshot()` is the same object (`useSyncExternalStore` needs that); a listener is told after the replacement.
 */
import { learnerMessage } from "../learner-message";
import type { FolderId, SpaceId } from "../ids";
import type { SpaceEntry } from "../record/record";
import type { Appearance } from "../device/appearance";
import type { Entry } from "../sidebar/folders";
import type { Sidebar } from "../sidebar/store";
import type { ArchivedSpace } from "./archive";
import type { Route, SettingsSection } from "./route";

export type Editing =
  { readonly kind: "space"; readonly id: SpaceId } | { readonly kind: "folder"; readonly id: FolderId } | null;

export interface Snapshot {
  readonly status: "loading" | "ready" | "failed";
  /** Why the record did not open; safe to show. */
  readonly problem: string | null;
  readonly readOnly: boolean;
  /** The live Spaces, in the sidebar's sort, leaving out one held for Undo. */
  readonly spaces: readonly SpaceEntry[];
  readonly archive: readonly ArchivedSpace[];
  /** A Space just archived, still undoable for `seconds`; null if none. */
  readonly pendingArchive: { readonly id: SpaceId; readonly title: string; readonly seconds: number } | null;
  readonly sidebar: Sidebar;
  /** What the sidebar draws, top to bottom. */
  readonly rows: readonly Entry<SpaceEntry>[];
  readonly appearance: Appearance;
  readonly route: Route;
  readonly settingsSection: SettingsSection;
  readonly editing: Editing;
  /** The notes panel is open, not only its rail (remembered on this device). */
  readonly notesOpen: boolean;
  /** The panel's width in CSS px, within `PANEL_WIDTH` (remembered on this device). */
  readonly notesWidth: number;
  /** All notes' first-visit line is still to be shown (remembered on this device). */
  readonly notesPageHint: boolean;
  /** A move of the record that failed at this start, for Home to say once; null if none or dismissed. */
  readonly moveNotice: string | null;
  /** Bumped every time the record is read again, which a screen that shows a Space or Home reads again for. */
  readonly revision: number;
  /** Something that went wrong, to say once; cleared by `dismissNotice` or the next action. */
  readonly notice: string | null;
}

export type Parts = Omit<Snapshot, "spaces" | "rows" | "archive">;

export interface WindowState {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  set(change: Partial<Parts>): void;
  /** Says `e` to the learner once, as `notice`. */
  fail(e: unknown): void;
}

/** `derive` is first asked when the snapshot is, not while the workspace is being made. */
export function createWindowState(
  initial: Parts,
  derive: (parts: Parts) => Pick<Snapshot, "spaces" | "rows" | "archive">,
): WindowState {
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
