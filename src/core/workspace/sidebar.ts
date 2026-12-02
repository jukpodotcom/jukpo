/**
 * The sidebar as the window keeps it: its folders, sort, width and whether it is collapsed, what is being renamed in
 * place in it, and remembering them on this device.
 *
 * Owns: every change to `snapshot().sidebar` and `snapshot().editing`, and writing the sidebar to the device folder.
 * Hides: the folder rules (sidebar/folders: a Space in one folder at most, a new folder renamed at once, a closed
 * folder opened to show a Space in it), and that the sidebar is written only when it changed, after the writes before
 * it. A caller may rely on: a change shows at once, with whatever else is published with it (`change`) in the same
 * snapshot; a write that fails is a notice, not a lost change on screen.
 */
import { DEVICE_FILES } from "../device/device-files";
import { newId, type FolderId, type SpaceId } from "../ids";
import type { Port } from "../port";
import {
  addFolder,
  deleteFolder,
  dropOnto,
  forgetSpaces,
  moveTo,
  pick,
  renameFolder,
  reveal,
  setOpen,
  type DropTarget,
  type PickerRow,
} from "../sidebar/folders";
import type { SortId } from "../sidebar/order";
import { clampWidth, serializeSidebar, withFolders, type Sidebar } from "../sidebar/store";
import type { DeviceWrites } from "./device-writes";
import type { Editing, Parts, WindowState } from "./state";

export interface SidebarEdits {
  /** Starts or ends renaming in place (a Space or a folder). */
  edit(editing: Editing): void;
  /** A new folder, renamed in place at once. */
  createFolder(): void;
  renameFolder(id: FolderId, title: string): void;
  deleteFolder(id: FolderId): void;
  /** Opens a closed folder, or closes an open one. */
  toggleFolder(id: FolderId): void;
  drop(space: SpaceId, onto: DropTarget): void;
  /** Picking a row of the Move to… picker. */
  moveTo(space: SpaceId, row: PickerRow): void;
  setSort(sort: SortId): void;
  /**
   * Sets and remembers the sidebar's width (a drag in progress is the sidebar's own business, and only its end comes
   * here).
   */
  setWidth(width: number): void;
  /** Collapses the sidebar to its rail, or brings it back, and remembers which. */
  setCollapsed(collapsed: boolean): void;
}

/** The sidebar's edits, and what the rest of the workspace changes in it. */
export interface SidebarKeeper {
  readonly edits: SidebarEdits;
  /** Unfolds the folder `space` is in (none: as it is), publishing `change` with it. */
  reveal(space: SpaceId | null, change?: Partial<Parts>): void;
  /** Forgets the folder entries of Spaces this device may forget, publishing `change` with it. */
  forget(gone: ReadonlySet<SpaceId>, change?: Partial<Parts>): void;
  /** A new folder named `name`, holding `spaces` (a Space split puts its new Spaces in one named for the old). */
  gather(name: string, spaces: readonly SpaceId[]): void;
}

export function createSidebar(state: WindowState, writes: DeviceWrites, random: Port["random"]): SidebarKeeper {
  const now = () => state.snapshot().sidebar;
  const folderId = (): FolderId => newId("f", random);

  /** Shows `sidebar` (with `change`), and writes it if it changed. */
  function show(sidebar: Sidebar, change: Partial<Parts> = {}): void {
    const changed = sidebar !== now();
    state.set({ sidebar, ...change });
    if (changed) writes.write(DEVICE_FILES.sidebar, serializeSidebar(sidebar));
  }

  return {
    reveal: (space, change) => show(space ? withFolders(now(), (f) => reveal(f, space)) : now(), change),
    forget: (gone, change) =>
      show(
        withFolders(now(), (f) => forgetSpaces(f, gone)),
        change,
      ),
    gather(name, spaces) {
      const id = folderId();
      show(withFolders(now(), (f) => spaces.reduce((next, s) => moveTo(next, s, id), addFolder(f, id, name))));
    },
    edits: {
      edit: (editing) => state.set({ editing }),
      createFolder() {
        const id = folderId();
        show(
          withFolders(now(), (f) => addFolder(f, id)),
          { editing: { kind: "folder", id }, notice: null },
        );
      },
      renameFolder: (id, title) =>
        show(
          withFolders(now(), (f) => renameFolder(f, id, title)),
          { editing: null },
        ),
      deleteFolder: (id) => show(withFolders(now(), (f) => deleteFolder(f, id))),
      toggleFolder(id) {
        const open = now().folders.folders.find((f) => f.id === id)?.open ?? true;
        show(withFolders(now(), (f) => setOpen(f, id, !open)));
      },
      drop: (space, onto) => show(withFolders(now(), (f) => dropOnto(f, space, onto))),
      moveTo(space, row) {
        const picked = pick(now().folders, space, row, folderId);
        show(
          withFolders(now(), () => picked.state),
          picked.rename ? { editing: { kind: "folder", id: picked.rename } } : {},
        );
      },
      setSort: (sort) => show({ ...now(), sort }),
      setWidth: (width) => show({ ...now(), width: clampWidth(width) }),
      setCollapsed(collapsed) {
        if (now().collapsed !== collapsed) show({ ...now(), collapsed });
      },
    },
  };
}
