/**
 * The sidebar: logo and search at the top; Home; the Spaces group (a sort menu
 * and a + menu) with its folders and Spaces; at the bottom, Archived (with its
 * count, only while something is archived) and Settings. Its width
 * is dragged on its right edge and remembered by the workspace.
 *
 * Drag and drop is dnd-kit: Spaces drag; folders, Spaces, Home, the "Spaces"
 * heading and the dashed move-out row are targets. This file only
 * turns what was dropped on into the core's `DropTarget`; what a drop means is
 * `dropOnto` in the core.
 */
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { Archive, Home, ListFilter, PanelLeftClose, Plus, Search, Settings as SettingsIcon, FolderPlus } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { clampWidth, isInFolder, SORTS, DEFAULT_WIDTH, MAX_WIDTH, MIN_WIDTH, type DropTarget, type FolderId, type SortId, type SpaceId } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { DropdownMenu } from "../components/Menu";
import { Tooltip } from "../components/Tooltip";
import { useSnapshot, useWork, useWorkspace } from "../workspace";
import { usePlatform } from "../core";
import { WORDS } from "../words";
import wordmark from "../brand/jukpo-wordmark.svg";
import wordmarkInverse from "../brand/jukpo-wordmark-inverse.svg";
import { SpaceTile } from "../style/SpaceTile";
import { Marker } from "./Marker";
import { StyleDialog } from "../style/StyleDialog";
import { MoveDialog } from "./MoveDialog";
import { FolderRow, MoveOutRow, SpaceRow } from "./Rows";

/** What a drop target's id says it is. */
function targetOf(id: string): DropTarget {
  if (id.startsWith("folder:")) return { kind: "folder", id: id.slice(7) as FolderId };
  if (id.startsWith("space:")) return { kind: "space", id: id.slice(6) };
  return null; // Home, the heading, the move-out row: out of a folder
}

const navRow = "relative flex h-7.5 w-full items-center gap-2 rounded-control px-2 text-left text-body";

function Nav({ id, label, icon: Icon, selected, onClick }: { id: string; label: string; icon: typeof Home; selected: boolean; onClick(): void }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <button ref={setNodeRef} type="button" onClick={onClick} aria-current={selected ? "page" : undefined} className={cx(navRow, selected ? "bg-selected font-semibold text-ink" : "text-faint hover:bg-hover hover:text-ink", isOver && "outline outline-2 outline-peach")}>
      {selected && <Marker />}
      <Icon className="size-3.5 shrink-0" />
      {label}
    </button>
  );
}

/** The "Spaces" heading with its sort and + menus; it is a drop target (a Space dropped on it comes out of its folder). A component of its own because a drop target must be inside the drag context. */
function Heading() {
  const ws = useWorkspace();
  const snap = useSnapshot();
  const { setNodeRef, isOver } = useDroppable({ id: "heading" });
  const writing = useWork().newSpace.open;
  return (
    <div ref={setNodeRef} className={cx("flex items-center gap-0.5 rounded-control pb-[3px] pl-2 pr-0 pt-2", isOver && "outline outline-2 outline-peach")}>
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
          <DropdownMenu.RadioGroup value={snap.sidebar.sort} onValueChange={(v) => ws.setSort(v as SortId)}>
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
          <DropdownMenu.Item icon={<FolderPlus className="size-3.5" />} onSelect={() => ws.createFolder()}>
            {WORDS.newFolder}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
}

export function Sidebar({ onSearch, onCollapse, searching }: { onSearch(): void; onCollapse(): void; /** The search palette is open: its button is pressed. */ searching: boolean }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const [dragging, setDragging] = useState<SpaceId | null>(null);
  const [moving, setMoving] = useState<SpaceId | null>(null);
  const [movedId, setMovedId] = useState<SpaceId | null>(null);
  const [styling, setStyling] = useState<SpaceId | null>(null);
  // The Space whose dialog was last open, so the focus can go back to its row after the dialog has closed.
  const styled = useRef<SpaceId | null>(null);
  const onStyle = useCallback((id: SpaceId) => {
    styled.current = id;
    setStyling(id);
  }, []);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // On the New space page nothing in the sidebar is the current place (the + that opened it is pressed).
  const writing = useWork().newSpace.open;
  const { route: current, editing } = snap;
  const route = writing ? ({ page: "none" } as unknown as typeof current) : current;
  const archived = snap.archive.length;
  const platform = usePlatform();
  const dragged = snap.spaces.find((s) => s.id === dragging);
  const inFolder = dragging !== null && isInFolder(snap.sidebar.folders, dragging);
  const onMove = useCallback((id: SpaceId) => {
    setMovedId(id);
    setMoving(id);
  }, []);

  const onDragStart = (e: DragStartEvent) => setDragging(String(e.active.id).slice(6) as SpaceId);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    if (e.over) ws.drop(String(e.active.id).slice(6) as SpaceId, targetOf(String(e.over.id)));
  };

  // The width being dragged is the sidebar's own until the pointer is let go: only then does the workspace (and everything that reads it) hear of it.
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
        ws.setWidth(ev.clientX - left);
        setDragWidth(null);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [ws],
  );
  const width = dragWidth ?? snap.sidebar.width;

  return (
    <aside ref={asideRef} aria-label="Sidebar" style={{ width }} className="relative flex h-full shrink-0 flex-col bg-surface text-ink">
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
          <Button variant="quiet" icon aria-label="Collapse the sidebar" onClick={onCollapse}>
            <PanelLeftClose className="size-3.5" />
          </Button>
        </Tooltip>
      </div>

      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <nav aria-label="Spaces" className="flex min-h-0 flex-1 flex-col gap-px px-2">
          <Nav id="home" label={WORDS.home} icon={Home} selected={route.page === "home"} onClick={() => ws.go({ page: "home" })} />
          <Heading />
          <div className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto pb-2">
            {snap.status === "failed" && <p role="alert" className="px-2 py-1 text-tiny text-danger">The record could not be opened. {snap.problem}</p>}
            {snap.rows.map((row) =>
              row.kind === "folder" ? (
                <FolderRow key={row.folder.id} folder={row.folder} count={row.count} renaming={editing?.kind === "folder" && editing.id === row.folder.id} />
              ) : (
                <SpaceRow key={row.space.id} space={row.space} depth={row.folder ? 1 : 0} selected={route.page === "space" && route.space === row.space.id} renaming={editing?.kind === "space" && editing.id === row.space.id} onMove={onMove} onStyle={onStyle} />
              ),
            )}
            {dragging && inFolder && <MoveOutRow />}
                      </div>
        </nav>
        <DragOverlay dropAnimation={null}>{dragged && <div className="flex h-7.5 items-center gap-2 rounded-control border border-line bg-card px-2 text-body shadow-float"><SpaceTile space={dragged} size="xs" />{dragged.title}</div>}</DragOverlay>
      </DndContext>

      <div className="shrink-0 border-t border-line p-2">
        {archived > 0 && (
          <button type="button" onClick={() => ws.go({ page: "archive" })} aria-current={route.page === "archive" ? "page" : undefined} className={cx(navRow, route.page === "archive" ? "bg-selected font-semibold text-ink" : "text-faint hover:bg-hover hover:text-ink")}>
            {route.page === "archive" && <Marker />}
            <Archive className="size-3.5 shrink-0" />
            <span className="flex-1 text-left">{WORDS.archived}</span>
            <span className="text-tiny tabular-nums text-faint" aria-label={`${archived} archived`}>
              {archived}
            </span>
          </button>
        )}
        <button type="button" onClick={() => ws.go({ page: "settings" })} aria-current={route.page === "settings" ? "page" : undefined} className={cx(navRow, route.page === "settings" ? "bg-selected font-semibold text-ink" : "text-faint hover:bg-hover hover:text-ink")}>
          {route.page === "settings" && <Marker />}
          <SettingsIcon className="size-3.5 shrink-0" />
          {WORDS.settings}
        </button>
      </div>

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
            ws.setWidth(width + (e.key === "ArrowRight" ? 16 : -16));
          }
        }}
        className="group/grip absolute right-0 top-0 z-10 h-full w-1.5 cursor-col-resize after:absolute after:inset-y-0 after:right-0 after:w-0.5 after:bg-transparent after:content-[''] hover:after:bg-edge focus-visible:after:bg-sage"
        onDoubleClick={() => ws.setWidth(DEFAULT_WIDTH)}
      />
      <StyleDialog space={styling} onClose={() => setStyling(null)} returnFocus={() => (styled.current ? document.querySelector<HTMLElement>(`aside [data-space-id="${CSS.escape(styled.current)}"] button`) : null)} />
      <MoveDialog space={moving} returnTo={movedId} onClose={() => setMoving(null)} />
    </aside>
  );
}

