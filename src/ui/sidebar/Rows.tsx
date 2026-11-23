/**
 * The sidebar's rows: a folder, a Space, and the dashed "Move out of folder"
 * row. A Space row is a drag source; a folder row, a Space row and the dashed
 * row are drop targets, and what a drop means is the core's (`dropOnto`).
 * A row's "…" menu and its right-click menu are the same items.
 */
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { ChevronDown, ChevronRight, FolderOutput, FolderClosed, FolderOpen, Layers, MoreHorizontal, Palette, Pencil, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Folder, SpaceEntry } from "../../core";
import { Button } from "../components/Button";
import { ContextMenu, DropdownMenu } from "../components/Menu";
import { cx } from "../components/cx";
import { useSnapshot, useWorkspace } from "../workspace";
import { InlineRename } from "./InlineRename";
import { WORDS } from "../words";

const ROW = "group relative flex h-8 items-center gap-1.5 rounded-row px-2 text-sm";

/** The items both menus share, as a function of the kit that renders them. */
function SpaceItems({ kit, onRename, onMove, onDelete }: { kit: typeof DropdownMenu; onRename(): void; onMove(): void; onDelete(): void }) {
  return (
    <>
      <kit.Item icon={<Pencil className="size-4" />} onSelect={onRename}>
        Rename
      </kit.Item>
      <kit.Item icon={<Palette className="size-4" />} disabled hint="Soon">
        Icon and colour
      </kit.Item>
      <kit.Item icon={<FolderOutput className="size-4" />} onSelect={onMove}>
        Move to…
      </kit.Item>
      <kit.Separator />
      <kit.Item icon={<Trash2 className="size-4" />} danger onSelect={onDelete}>
        Delete
      </kit.Item>
    </>
  );
}

export function SpaceRow({ space, depth, onMove }: { space: SpaceEntry; depth: 0 | 1; onMove(): void }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const [confirming, setConfirming] = useState(false);
  const drag = useDraggable({ id: `space:${space.id}` });
  const drop = useDroppable({ id: `space:${space.id}` });
  const selected = snap.route.page === "space" && snap.route.space === space.id;
  const renaming = snap.editing?.kind === "space" && snap.editing.id === space.id;
  const indent = depth === 1 ? "pl-7" : "";

  if (confirming) {
    return (
      <div role="alertdialog" aria-label={`Delete ${space.title}`} className={cx(ROW, "h-auto flex-wrap gap-y-1.5 bg-hover py-1.5", indent)}>
        <span className="min-w-0 flex-1 truncate text-sm">Delete “{space.title}”?</span>
        <Button variant="danger" className="h-6 px-2 text-xs" onClick={() => void ws.deleteSpace(space.id)}>
          Delete
        </Button>
        <Button variant="secondary" className="h-6 px-2 text-xs" onClick={() => setConfirming(false)}>
          Cancel
        </Button>
      </div>
    );
  }

  const menu = <SpaceItems kit={DropdownMenu} onRename={() => ws.edit({ kind: "space", id: space.id })} onMove={onMove} onDelete={() => setConfirming(true)} />;
  const contextMenu = <SpaceItems kit={ContextMenu} onRename={() => ws.edit({ kind: "space", id: space.id })} onMove={onMove} onDelete={() => setConfirming(true)} />;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={(el) => {
            drag.setNodeRef(el);
            drop.setNodeRef(el);
          }}
          data-space={space.title}
          data-selected={selected || undefined}
          className={cx(ROW, indent, selected ? "bg-selected" : "hover:bg-hover", drag.isDragging && "opacity-40", drop.isOver && !drag.isDragging && "outline outline-2 outline-peach")}
          {...drag.attributes}
          {...drag.listeners}
          // Dragging is for the pointer; the row's own button and "…" menu are what the keyboard and screen readers use.
          role={undefined}
          tabIndex={undefined}
          aria-roledescription={undefined}
          aria-describedby={undefined}
        >
          <Layers className="size-4 shrink-0 text-faint" />
          {renaming ? (
            <InlineRename initial={space.title} label="Space name" onCommit={(name) => void ws.renameSpace(space.id, name)} onCancel={() => ws.edit(null)} />
          ) : (
            <button type="button" onClick={() => ws.go({ page: "space", space: space.id })} aria-current={selected ? "page" : undefined} className="min-w-0 flex-1 truncate rounded-chip text-left" title={space.title}>
              {space.title}
            </button>
          )}
          {!renaming && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="quiet" icon className={cx("size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100", selected && "opacity-100")} aria-label={`More for ${space.title}`} onPointerDown={(e) => e.stopPropagation()}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start" sideOffset={4} onCloseAutoFocus={(e) => e.preventDefault()}>
                {menu}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content onCloseAutoFocus={(e) => e.preventDefault()}>{contextMenu}</ContextMenu.Content>
    </ContextMenu.Root>
  );
}

export function FolderRow({ folder, count }: { folder: Folder; count: number }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const { setNodeRef, isOver } = useDroppable({ id: `folder:${folder.id}` });
  const renaming = snap.editing?.kind === "folder" && snap.editing.id === folder.id;
  const items = (kit: typeof DropdownMenu): ReactNode => (
    <>
      <kit.Item icon={<Pencil className="size-4" />} onSelect={() => ws.edit({ kind: "folder", id: folder.id })}>
        Rename
      </kit.Item>
      <kit.Item icon={<Trash2 className="size-4" />} danger onSelect={() => ws.deleteFolder(folder.id)}>
        Delete
      </kit.Item>
    </>
  );
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div ref={setNodeRef} data-folder={folder.title} className={cx(ROW, "hover:bg-hover", isOver && "outline outline-2 outline-peach")}>
          <button type="button" aria-label={`${folder.open ? "Close" : "Open"} ${folder.title}`} aria-expanded={folder.open} onClick={() => ws.toggleFolder(folder.id)} className="flex size-5 shrink-0 items-center justify-center rounded-chip text-faint hover:text-ink">
            {folder.open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
          {folder.open ? <FolderOpen className="size-4 shrink-0 text-faint" /> : <FolderClosed className="size-4 shrink-0 text-faint" />}
          {renaming ? (
            <InlineRename initial={folder.title} label="Folder name" onCommit={(name) => ws.renameFolder(folder.id, name)} onCancel={() => ws.edit(null)} />
          ) : (
            <button type="button" onClick={() => ws.toggleFolder(folder.id)} className="min-w-0 flex-1 truncate text-left" title={folder.title}>
              {folder.title}
            </button>
          )}
          {!renaming && count > 0 && <span className="text-xs text-faint group-hover:hidden">{count}</span>}
          {!renaming && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="quiet" icon className="hidden size-6 group-hover:flex focus-visible:flex data-[state=open]:flex" aria-label={`More for ${folder.title}`}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start" sideOffset={4} onCloseAutoFocus={(e) => e.preventDefault()}>
                {items(DropdownMenu)}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content onCloseAutoFocus={(e) => e.preventDefault()}>{items(ContextMenu)}</ContextMenu.Content>
    </ContextMenu.Root>
  );
}

/** Shown only while a Space that is in a folder is being dragged: the way out, as a target. */
export function MoveOutRow() {
  const { setNodeRef, isOver } = useDroppable({ id: "moveout" });
  return (
    <div ref={setNodeRef} className={cx("flex h-8 items-center gap-2 rounded-row border border-dashed border-line-strong px-2 text-sm text-faint", isOver && "border-peach bg-peach-wash text-ink")}>
      <FolderOutput className="size-4" />
      {WORDS.moveOut}
    </div>
  );
}
