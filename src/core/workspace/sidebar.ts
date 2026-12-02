/**
 * The sidebar as the window keeps it, remembered on this device. Owns every change to `snapshot().sidebar` and
 * `snapshot().editing`, and writing the sidebar to the device folder (only when it changed, after earlier writes).
 * A change shows at once, in the same snapshot as whatever is published with it (`change`); a write that fails is a
 * notice, not a lost change on screen.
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
  edit(editing: Editing): void;
  createFolder(): void;
  renameFolder(id: FolderId, title: string): void;
  deleteFolder(id: FolderId): void;
  toggleFolder(id: FolderId): void;
  drop(space: SpaceId, onto: DropTarget): void;
  moveTo(space: SpaceId, row: PickerRow): void;
  setSort(sort: SortId): void;
  /** Sets and remembers the sidebar's width: only the end of a drag comes here. */
  setWidth(width: number): void;
  setCollapsed(collapsed: boolean): void;
}

export interface SidebarKeeper {
  readonly edits: SidebarEdits;
  /** Unfolds the folder `space` is in, publishing `change` with it. */
  reveal(space: SpaceId | null, change?: Partial<Parts>): void;
  /** Forgets the folder entries of Spaces this device may forget, publishing `change` with it. */
  forget(gone: ReadonlySet<SpaceId>, change?: Partial<Parts>): void;
  /** A new folder named `name`, holding `spaces`. */
  gather(name: string, spaces: readonly SpaceId[]): void;
}

export function createSidebar(state: WindowState, writes: DeviceWrites, random: Port["random"]): SidebarKeeper {
  const now = () => state.snapshot().sidebar;
  const folderId = (): FolderId => newId("f", random);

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
