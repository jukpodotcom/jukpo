/**
 * The sidebar's rows: a folder, a Space, and the dashed "Move out of folder"
 * row. A Space row is a drag source; a folder row, a Space row and the dashed
 * row are drop targets, and what a drop means is the core's (`dropOnto`).
 * A row's "…" menu and its right-click menu are the same items; the menu key
 * (or Shift+F10) on a focused row opens the right-click one, and the "…" button
 * is shown whenever the row has focus, so everything is reachable by keyboard.
 *
 * Rows are memoised on what they draw, so one change (a rename, a folder
 * opened) draws that row and not every row.
 */
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { ChevronDown, ChevronRight, FolderOutput, FolderClosed, FolderOpen, MoreHorizontal, Palette, Pencil, Trash2 } from "lucide-react";
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Folder, SpaceId } from "../../core";
import { Button } from "../components/Button";
import { ContextMenu, DropdownMenu } from "../components/Menu";
import { cx } from "../components/cx";
import { useWorkspace } from "../workspace";
import { SpaceTile } from "../style/SpaceTile";
import { InlineRename } from "./InlineRename";
import { WORDS } from "../words";

const ROW = "group relative flex h-8 items-center gap-1.5 rounded-row px-2 text-sm";
const MORE = "size-6 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100";

/** Delete asks in place: the row becomes the question, Cancel has the focus, Escape cancels. */
function Confirm({ label, question, indent, onDelete, onCancel }: { label: string; question: ReactNode; indent: string; onDelete(): void; onCancel(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  // A turn late: the menu that asked is still holding the focus.
  useEffect(() => {
    const t = setTimeout(() => cancel.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div role="alertdialog" aria-label={label} onKeyDown={keys} className={cx(ROW, "h-auto flex-wrap gap-y-1.5 bg-hover py-1.5", indent)}>
      <span className="min-w-0 flex-1 text-sm">{question}</span>
      <Button variant="danger" className="h-6 px-2 text-xs" onClick={onDelete}>
        Delete
      </Button>
      <Button ref={cancel} variant="secondary" className="h-6 px-2 text-xs" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

/** The items both menus share, as a function of the kit that renders them. */
function SpaceItems({ kit, onRename, onStyle, onMove, onDelete }: { kit: typeof DropdownMenu; onRename(): void; onStyle(): void; onMove(): void; onDelete(): void }) {
  return (
    <>
      <kit.Item icon={<Pencil className="size-4" />} onSelect={onRename}>
        Rename
      </kit.Item>
      <kit.Item icon={<Palette className="size-4" />} onSelect={onStyle}>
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

/** A menu keeps the focus where its action put it (a rename field, the question's Cancel), not on its button. */
const keepFocus = (e: Event) => e.preventDefault();

export interface SpaceRowProps {
  space: { readonly id: SpaceId; readonly title: string; readonly icon: string | null; readonly colour: string | null };
  depth: 0 | 1;
  selected: boolean;
  renaming: boolean;
  onMove(id: SpaceId): void;
  onStyle(id: SpaceId): void;
}

export const SpaceRow = memo(function SpaceRow({ space, depth, selected, renaming, onMove, onStyle }: SpaceRowProps) {
  const ws = useWorkspace();
  const [confirming, setConfirming] = useState(false);
  const title = useRef<HTMLButtonElement>(null);
  const { attributes, listeners, setNodeRef: dragRef, isDragging } = useDraggable({ id: `space:${space.id}` });
  const { setNodeRef: dropRef, isOver } = useDroppable({ id: `space:${space.id}` });
  const indent = depth === 1 ? "pl-7" : "";

  if (confirming) {
    const cancel = () => {
      setConfirming(false);
      setTimeout(() => title.current?.focus(), 0);
    };
    return <Confirm label={`Delete ${space.title}`} indent={indent} question={`Delete “${space.title}”?`} onDelete={() => void ws.deleteSpace(space.id)} onCancel={cancel} />;
  }

  const rename = () => ws.edit({ kind: "space", id: space.id });
  const items = (kit: typeof DropdownMenu) => <SpaceItems kit={kit} onRename={rename} onStyle={() => onStyle(space.id)} onMove={() => onMove(space.id)} onDelete={() => setConfirming(true)} />;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={(el) => {
            dragRef(el);
            dropRef(el);
          }}
          data-space={space.title}
          data-space-id={space.id}
          data-selected={selected || undefined}
          className={cx(ROW, indent, selected ? "bg-selected" : "hover:bg-hover", isDragging && "opacity-40", isOver && !isDragging && "outline outline-2 outline-peach")}
          {...attributes}
          {...listeners}
          // Dragging is for the pointer; the row's own button and "…" menu are what the keyboard and screen readers use.
          role={undefined}
          tabIndex={undefined}
          aria-roledescription={undefined}
          aria-describedby={undefined}
        >
          <SpaceTile space={space} size="xs" />
          {renaming ? (
            <InlineRename initial={space.title} label="Space name" onCommit={(name) => void ws.renameSpace(space.id, name)} onCancel={() => ws.edit(null)} />
          ) : (
            <button ref={title} type="button" onClick={() => ws.go({ page: "space", space: space.id })} aria-current={selected ? "page" : undefined} className="min-w-0 flex-1 truncate rounded-chip text-left" title={space.title}>
              {space.title}
            </button>
          )}
          {!renaming && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="quiet" icon className={cx(MORE, selected && "opacity-100")} aria-label={`More for ${space.title}`} onPointerDown={(e) => e.stopPropagation()}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start" sideOffset={4} onCloseAutoFocus={keepFocus}>
                {items(DropdownMenu)}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content onCloseAutoFocus={keepFocus}>{items(ContextMenu)}</ContextMenu.Content>
    </ContextMenu.Root>
  );
}, (a, b) => a.space.id === b.space.id && a.space.title === b.space.title && a.space.icon === b.space.icon && a.space.colour === b.space.colour && a.depth === b.depth && a.selected === b.selected && a.renaming === b.renaming && a.onMove === b.onMove && a.onStyle === b.onStyle);

export interface FolderRowProps {
  folder: Folder;
  count: number;
  renaming: boolean;
}

export const FolderRow = memo(function FolderRow({ folder, count, renaming }: FolderRowProps) {
  const ws = useWorkspace();
  const [confirming, setConfirming] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const { setNodeRef, isOver } = useDroppable({ id: `folder:${folder.id}` });

  if (confirming) {
    const cancel = () => {
      setConfirming(false);
      setTimeout(() => toggle.current?.focus(), 0);
    };
    return <Confirm label={`Delete ${folder.title}`} indent="" question={`Delete “${folder.title}”? Its ${count === 1 ? "Space stays" : `${count} Spaces stay`}.`} onDelete={() => ws.deleteFolder(folder.id)} onCancel={cancel} />;
  }

  // A folder with Spaces in it asks first (they stay, but the learner should know); an empty one goes at once.
  const remove = () => (count > 0 ? setConfirming(true) : ws.deleteFolder(folder.id));
  const items = (kit: typeof DropdownMenu): ReactNode => (
    <>
      <kit.Item icon={<Pencil className="size-4" />} onSelect={() => ws.edit({ kind: "folder", id: folder.id })}>
        Rename
      </kit.Item>
      <kit.Item icon={<Trash2 className="size-4" />} danger onSelect={remove}>
        Delete
      </kit.Item>
    </>
  );
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div ref={setNodeRef} data-folder={folder.title} className={cx(ROW, "hover:bg-hover", isOver && "outline outline-2 outline-peach")}>
          <button ref={toggle} type="button" aria-label={`${folder.open ? "Close" : "Open"} ${folder.title}`} aria-expanded={folder.open} onClick={() => ws.toggleFolder(folder.id)} className="flex size-5 shrink-0 items-center justify-center rounded-chip text-faint hover:text-ink">
            {folder.open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
          {folder.open ? <FolderOpen className="size-4 shrink-0 text-faint" /> : <FolderClosed className="size-4 shrink-0 text-faint" />}
          {renaming ? (
            <InlineRename initial={folder.title} label="Folder name" onCommit={(name) => ws.renameFolder(folder.id, name)} onCancel={() => ws.edit(null)} />
          ) : (
            <button type="button" tabIndex={-1} onClick={() => ws.toggleFolder(folder.id)} className="min-w-0 flex-1 truncate text-left" title={folder.title}>
              {folder.title}
            </button>
          )}
          {!renaming && count > 0 && <span className="text-xs text-faint">{count}</span>}
          {!renaming && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="quiet" icon className={MORE} aria-label={`More for ${folder.title}`}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start" sideOffset={4} onCloseAutoFocus={keepFocus}>
                {items(DropdownMenu)}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content onCloseAutoFocus={keepFocus}>{items(ContextMenu)}</ContextMenu.Content>
    </ContextMenu.Root>
  );
});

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
