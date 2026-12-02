/**
 * The sidebar/ folder: the sidebar (this module), its rows (Rows, Marker), its
 * foot (Foot) and the Move to… picker (MoveDialog). The sort, the folders and
 * what a drop means are the core's (core/sidebar/).
 *
 * The sidebar: logo and search at the top; Home and All notes; the Spaces group (a sort menu
 * and a + menu) with its folders and Spaces; at the bottom, its foot (Foot.tsx):
 * the Archive and Settings. Its width
 * is dragged on its right edge and remembered by the workspace.
 *
 * Drag and drop is dnd-kit: Spaces drag; folders, Spaces, Home, the "Spaces"
 * heading and the dashed move-out row are targets. This file only
 * turns what was dropped on into the core's `DropTarget`; what a drop means is
 * `dropOnto` in the core.
 */
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { Home, LibraryBig, ListFilter, PanelLeftClose, Plus, Search, FolderPlus } from "lucide-react";
import { Foot } from "./Foot";
import { useCallback, useRef, useState, type Ref } from "react";
import {
  clampWidth,
  isInFolder,
  SORTS,
  DEFAULT_WIDTH,
  MAX_WIDTH,
  MIN_WIDTH,
  type DropTarget,
  type FolderId,
  type SpaceId,
} from "../../../core";
import { Button } from "../../components/Button";
import { cx } from "../../components/cx";
import { DropdownMenu } from "../../components/Menu";
import { Tooltip } from "../../components/Tooltip";
import { useSnapshot, useWork, useWorkspace } from "../../app/workspace";
import { usePlatform } from "../../app/core";
import { WORDS } from "../../app/words";
import wordmark from "../../brand/jukpo-wordmark.svg";
import wordmarkInverse from "../../brand/jukpo-wordmark-inverse.svg";
import { SpaceTile } from "../../style/SpaceTile";
import { Marker } from "./Marker";
import { StyleDialog } from "../../style/StyleDialog";
import { MoveDialog } from "./MoveDialog";
import { FolderRow, MoveOutRow, SpaceRow } from "./Rows";

const isSpaceId = (id: string): id is SpaceId => id.startsWith("s_");
const isFolderId = (id: string): id is FolderId => id.startsWith("f_");

/** The Space a dragged row's id (`space:<id>`) stands for. */
function draggedSpace(id: UniqueIdentifier): SpaceId | null {
  const space = String(id).slice(6);
  return isSpaceId(space) ? space : null;
}

/** What a drop target's id says it is. */
function targetOf(id: string): DropTarget {
  const folder = id.slice(7);
  if (id.startsWith("folder:") && isFolderId(folder)) return { kind: "folder", id: folder };
  if (id.startsWith("space:")) return { kind: "space", id: id.slice(6) };
  return null; // Home, the heading, the move-out row: out of a folder
}

const navRow = "relative flex h-7.5 w-full items-center gap-2 rounded-control px-2 text-left text-body";

/**
 * `drop`: a Space dropped on it comes out of its folder (Home); All notes is no place for a Space, so takes no drop.
 */
function Nav({
  id,
  label,
  icon: Icon,
  selected,
  onClick,
  drop = true,
}: {
  id: string;
  label: string;
  icon: typeof Home;
  selected: boolean;
  onClick(): void;
  drop?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !drop });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      aria-current={selected ? "page" : undefined}
      className={cx(
        navRow,
        selected ? "bg-selected font-semibold text-ink" : "text-faint hover:bg-hover hover:text-ink",
        isOver && "outline outline-2 outline-peach",
      )}
    >
      {selected && <Marker />}
      <Icon className="size-3.5 shrink-0" />
      {label}
    </button>
  );
}

/**
 * The "Spaces" heading with its sort and + menus; it is a drop target (a Space dropped on it comes out of its folder).
 * A component of its own because a drop target must be inside the drag context.
 */
function Heading() {
  const ws = useWorkspace();
  const snap = useSnapshot();
  const { setNodeRef, isOver } = useDroppable({ id: "heading" });
  const writing = useWork((w) => w.newSpace.open);
  return (
    <div
      ref={setNodeRef}
      className={cx(
        "flex items-center gap-0.5 rounded-control pb-[3px] pl-2 pr-0 pt-2",
        isOver && "outline outline-2 outline-peach",
      )}
    >
      <span className="flex-1 text-tiny font-medium text-faint">{WORDS.spaces}</span>
      <DropdownMenu.Root>
        <Tooltip label="Sort">
          <DropdownMenu.Trigger asChild>
            <Button variant="quiet" icon aria-label="Sort">
              <ListFilter className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Content align="start">
          <DropdownMenu.Label>Sort by</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={snap.sidebar.sort}
            onValueChange={(v) => {
              const sort = SORTS.find((s) => s.id === v);
              if (sort) ws.sidebar.setSort(sort.id);
            }}
          >
            {SORTS.map((s) => (
              <DropdownMenu.RadioItem key={s.id} value={s.id}>
                {s.label}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <DropdownMenu.Root>
        <Tooltip label="New space or folder">
          <DropdownMenu.Trigger asChild>
            <Button variant="quiet" icon aria-label="New space or folder" aria-pressed={writing}>
              <Plus className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Content align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
          <DropdownMenu.Item icon={<Plus className="size-3.5" />} onSelect={() => ws.work.openNewSpace()}>
            {WORDS.newSpace}
          </DropdownMenu.Item>
          <DropdownMenu.Item icon={<FolderPlus className="size-3.5" />} onSelect={() => ws.sidebar.createFolder()}>
            {WORDS.newFolder}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
}

/** `collapseRef` is given the Collapse button, which the window focuses when the sidebar comes back. */
export function Sidebar({
  onSearch,
  onCollapse,
  searching,
  collapseRef,
}: {
  onSearch(): void;
  onCollapse(): void;
  /** The search palette is open: its button is pressed. */ searching: boolean;
  collapseRef: Ref<HTMLButtonElement>;
}) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const [dragging, setDragging] = useState<SpaceId | null>(null);
  const [moving, setMoving] = useState<SpaceId | null>(null);
  const [styling, setStyling] = useState<SpaceId | null>(null);
  // Each Space row's own button, by Space, so the focus can go back to a row found by id: a rename or a move does not
  // lose it.
  const buttons = useRef(new Map<SpaceId, HTMLButtonElement>());
  const buttonRef = useCallback((id: SpaceId, button: HTMLButtonElement | null) => {
    if (button) buttons.current.set(id, button);
    else buttons.current.delete(id);
  }, []);
  // The Space whose dialog was last open, so the focus can go back to its row after the dialog has closed.
  const opened = useRef<SpaceId | null>(null);
  const row = () => (opened.current ? (buttons.current.get(opened.current) ?? null) : null);
  const onStyle = useCallback((id: SpaceId) => {
    opened.current = id;
    setStyling(id);
  }, []);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // On the New space page nothing in the sidebar is the current place (the + that opened it is pressed).
  const writing = useWork((w) => w.newSpace.open);
  const { route: current, editing } = snap;
  const route = writing ? null : current;
  const platform = usePlatform();
  const dragged = snap.spaces.find((s) => s.id === dragging);
  const inFolder = dragging !== null && isInFolder(snap.sidebar.folders, dragging);
  const onMove = useCallback((id: SpaceId) => {
    opened.current = id;
    setMoving(id);
  }, []);

  const onDragStart = (e: DragStartEvent) => setDragging(draggedSpace(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const space = draggedSpace(e.active.id);
    if (e.over && space) ws.sidebar.drop(space, targetOf(String(e.over.id)));
  };

  // The width being dragged is the sidebar's own until the pointer is let go: only then does the workspace (and
  // everything that reads it) hear of it.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  const startResize = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const left = asideRef.current?.getBoundingClientRect().left ?? 0;
      const move = (ev: PointerEvent) => setDragWidth(clampWidth(ev.clientX - left));
      const up = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        ws.sidebar.setWidth(ev.clientX - left);
        setDragWidth(null);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [ws],
  );
  const width = dragWidth ?? snap.sidebar.width;

  return (
    <aside
      ref={asideRef}
      aria-label="Sidebar"
      style={{ width }}
      className="relative flex h-full shrink-0 flex-col bg-surface text-ink"
    >
      <div className="flex h-11.5 shrink-0 items-center gap-1 pl-4 pr-2.5">
        <img src={wordmark} alt="Jukpo" className="hidden h-7 light:block" />
        <img src={wordmarkInverse} alt="Jukpo" className="h-7 light:hidden" />
        <span className="flex-1" />
        <Tooltip label={`${WORDS.search} (${platform === "macos" ? "⌘K" : "Ctrl K"})`}>
          <Button variant="quiet" icon aria-label={WORDS.search} aria-pressed={searching} onClick={onSearch}>
            <Search className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip label="Collapse the sidebar">
          <Button ref={collapseRef} variant="quiet" icon aria-label="Collapse the sidebar" onClick={onCollapse}>
            <PanelLeftClose className="size-3.5" />
          </Button>
        </Tooltip>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        <nav aria-label="Spaces" className="flex min-h-0 flex-1 flex-col gap-px px-2">
          <Nav
            id="home"
            label={WORDS.home}
            icon={Home}
            selected={route?.page === "home"}
            onClick={() => ws.navigation.go({ page: "home" })}
          />
          <Nav
            id="notes"
            label={WORDS.allNotes}
            icon={LibraryBig}
            drop={false}
            selected={route?.page === "notes"}
            onClick={() => ws.navigation.go(route?.page === "notes" ? route : { page: "notes" })}
          />
          <Heading />
          <div className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto pb-2">
            {snap.status === "failed" && (
              <p role="alert" className="px-2 py-1 text-tiny text-danger">
                The record could not be opened. {snap.problem}
              </p>
            )}
            {snap.rows.map((row) =>
              row.kind === "folder" ? (
                <FolderRow
                  key={row.folder.id}
                  folder={row.folder}
                  count={row.count}
                  renaming={editing?.kind === "folder" && editing.id === row.folder.id}
                />
              ) : (
                <SpaceRow
                  key={row.space.id}
                  space={row.space}
                  depth={row.folder ? 1 : 0}
                  selected={route?.page === "space" && route.space === row.space.id}
                  renaming={editing?.kind === "space" && editing.id === row.space.id}
                  onMove={onMove}
                  onStyle={onStyle}
                  buttonRef={buttonRef}
                />
              ),
            )}
            {dragging && inFolder && <MoveOutRow />}
          </div>
        </nav>
        <DragOverlay dropAnimation={null}>
          {dragged && (
            <div
              className={cx(
                "flex h-7.5 items-center gap-2 rounded-control border border-line bg-card px-2 text-body",
                "shadow-float",
              )}
            >
              <SpaceTile space={dragged} size="xs" />
              {dragged.title}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <Foot />

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the sidebar"
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            ws.sidebar.setWidth(width + (e.key === "ArrowRight" ? 16 : -16));
          }
        }}
        className={cx(
          "group/grip absolute right-0 top-0 z-10 h-full w-1.5 cursor-col-resize after:absolute after:inset-y-0",
          "after:right-0 after:w-0.5 after:bg-transparent after:content-[''] hover:after:bg-edge",
          "focus-visible:after:bg-sage",
        )}
        onDoubleClick={() => ws.sidebar.setWidth(DEFAULT_WIDTH)}
      />
      <StyleDialog space={styling} onClose={() => setStyling(null)} returnFocus={row} />
      {/* A folder the move made is being named: its field keeps the focus, not the row. */}
      <MoveDialog
        space={moving}
        onClose={() => setMoving(null)}
        returnFocus={() => (ws.snapshot().editing ? null : row())}
      />
    </aside>
  );
}
