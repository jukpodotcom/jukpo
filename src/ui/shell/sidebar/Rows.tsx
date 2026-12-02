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
import { Archive, ChevronDown, ChevronRight, FolderOutput, MoreHorizontal, Palette, Pencil } from "lucide-react";
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Folder, SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { ContextMenu, DropdownMenu } from "../../components/Menu";
import { cx } from "../../components/cx";
import { colourVar, SpaceTile } from "../../style/SpaceTile";
import { useWorkspace } from "../../app/workspace";
import { Marker } from "./Marker";
import { InlineRename } from "../../components/InlineRename";
import { WORDS } from "../../app/words";

const ROW = "group relative flex h-7.5 items-center gap-2 rounded-control px-2 text-body";
const MORE = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100";

/** Delete asks in place: the row becomes the question, Cancel has the focus, Escape cancels. */
function Confirm({
  label,
  question,
  indent,
  onDelete,
  onCancel,
}: {
  label: string;
  question: ReactNode;
  indent: string;
  onDelete(): void;
  onCancel(): void;
}) {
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
    <div
      role="alertdialog"
      aria-label={label}
      onKeyDown={keys}
      className={cx("flex flex-col gap-2.5 rounded-control bg-hover p-2.5 text-body", indent)}
    >
      <span className="min-w-0 text-small leading-[1.5] [&>b]:mb-1 [&>b]:block">{question}</span>
      {/* Delete comes first in the document (Shift+Tab from Cancel reaches it) and is drawn after Cancel. */}
      <div className="flex flex-row-reverse gap-2">
        <Button variant="danger" onClick={onDelete}>
          Delete
        </Button>
        <Button ref={cancel} variant="secondary" className="h-6 rounded-chip px-2" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The items both menus share, as a function of the kit that renders them. */
function SpaceItems({
  kit,
  onRename,
  onStyle,
  onMove,
  onArchive,
}: {
  kit: typeof DropdownMenu;
  onRename(): void;
  onStyle(): void;
  onMove(): void;
  onArchive(): void;
}) {
  return (
    <>
      <kit.Item icon={<Pencil className="size-3.5" />} onSelect={onRename}>
        Rename
      </kit.Item>
      <kit.Item icon={<Palette className="size-3.5" />} onSelect={onStyle}>
        Icon and colour…
      </kit.Item>
      <kit.Item icon={<FolderOutput className="size-3.5" />} onSelect={onMove}>
        Move to…
      </kit.Item>
      <kit.Separator />
      <kit.Item icon={<Archive className="size-3.5" />} onSelect={onArchive}>
        {WORDS.archive}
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
  /** Told the row's own button (the one the focus goes back to) as it is drawn, and null as it goes. */
  buttonRef(id: SpaceId, button: HTMLButtonElement | null): void;
}

export const SpaceRow = memo(
  function SpaceRow({ space, depth, selected, renaming, onMove, onStyle, buttonRef }: SpaceRowProps) {
    const ws = useWorkspace();
    const { attributes, listeners, setNodeRef: dragRef, isDragging } = useDraggable({ id: `space:${space.id}` });
    const { setNodeRef: dropRef, isOver } = useDroppable({ id: `space:${space.id}` });
    const indent = depth === 1 ? "pl-5.5" : "";

    const rename = () => ws.sidebar.edit({ kind: "space", id: space.id });
    const items = (kit: typeof DropdownMenu) => (
      <SpaceItems
        kit={kit}
        onRename={rename}
        onStyle={() => onStyle(space.id)}
        onMove={() => onMove(space.id)}
        onArchive={() => void ws.archive.archive(space.id)}
      />
    );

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
            data-depth={depth}
            data-selected={selected || undefined}
            className={cx(
              ROW,
              indent,
              selected ? "bg-selected font-semibold text-ink" : "text-faint hover:bg-hover hover:text-ink",
              isDragging && "opacity-40",
              isOver && !isDragging && "outline outline-2 outline-peach",
            )}
            {...attributes}
            {...listeners}
            // Dragging is for the pointer; the row's own button and "…" menu are what the keyboard and screen readers
            // use.
            role={undefined}
            tabIndex={undefined}
            aria-roledescription={undefined}
            aria-describedby={undefined}
          >
            {selected && <Marker colour={colourVar(space.colour)} />}
            <SpaceTile space={space} size="xs" />
            {renaming ? (
              <InlineRename
                initial={space.title}
                label="Space name"
                onCommit={(name) => void ws.spaces.rename(space.id, name)}
                onCancel={() => ws.sidebar.edit(null)}
              />
            ) : (
              <button
                ref={(el) => buttonRef(space.id, el)}
                type="button"
                onClick={() => ws.navigation.go({ page: "space", space: space.id })}
                aria-current={selected ? "page" : undefined}
                className="min-w-0 flex-1 truncate rounded-chip text-left"
                title={space.title}
              >
                {space.title}
              </button>
            )}
            {!renaming && (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button
                    variant="quiet"
                    icon
                    className={cx(MORE, selected && "opacity-100")}
                    aria-label={`More for ${space.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <MoreHorizontal className="size-3.5" />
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
  },
  (a, b) =>
    a.space.id === b.space.id &&
    a.space.title === b.space.title &&
    a.space.icon === b.space.icon &&
    a.space.colour === b.space.colour &&
    a.depth === b.depth &&
    a.selected === b.selected &&
    a.renaming === b.renaming &&
    a.onMove === b.onMove &&
    a.onStyle === b.onStyle &&
    a.buttonRef === b.buttonRef,
);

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
    return (
      <Confirm
        label={`Delete ${folder.title}`}
        indent=""
        question={`Delete “${folder.title}”? Its ${count === 1 ? "Space stays" : `${count} Spaces stay`}.`}
        onDelete={() => ws.sidebar.deleteFolder(folder.id)}
        onCancel={cancel}
      />
    );
  }

  // A folder with Spaces in it asks first (they stay, but the learner should know); an empty one goes at once.
  const remove = () => (count > 0 ? setConfirming(true) : ws.sidebar.deleteFolder(folder.id));
  const items = (kit: typeof DropdownMenu): ReactNode => (
    <>
      <kit.Item
        icon={<Pencil className="size-3.5" />}
        onSelect={() => ws.sidebar.edit({ kind: "folder", id: folder.id })}
      >
        Rename
      </kit.Item>
      <kit.Separator />
      <kit.Item danger onSelect={remove}>
        Delete
      </kit.Item>
    </>
  );
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={setNodeRef}
          data-folder={folder.title}
          className={cx(
            ROW,
            "gap-1.5 pl-1.5 text-faint hover:bg-hover hover:text-ink",
            isOver && "outline outline-2 outline-peach",
          )}
        >
          <button
            ref={toggle}
            type="button"
            aria-label={`${folder.open ? "Close" : "Open"} ${folder.title}`}
            aria-expanded={folder.open}
            onClick={() => ws.sidebar.toggleFolder(folder.id)}
            className="flex size-5 shrink-0 items-center justify-center rounded-chip text-faint hover:text-ink"
          >
            {folder.open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
          {renaming ? (
            <InlineRename
              initial={folder.title}
              label="Folder name"
              onCommit={(name) => ws.sidebar.renameFolder(folder.id, name)}
              onCancel={() => ws.sidebar.edit(null)}
            />
          ) : (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => ws.sidebar.toggleFolder(folder.id)}
              className="min-w-0 flex-1 truncate text-left"
              title={folder.title}
            >
              {folder.title}
            </button>
          )}
          {!renaming && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="quiet" icon className={MORE} aria-label={`More for ${folder.title}`}>
                  <MoreHorizontal className="size-3.5" />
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
    <div
      ref={setNodeRef}
      className={cx(
        "flex h-7.5 items-center gap-2 rounded-control border border-dashed border-line px-2 text-small text-faint",
        isOver && "border-peach bg-hover text-ink",
      )}
    >
      <FolderOutput className="size-3.5" />
      {WORDS.moveOut}
    </div>
  );
}
