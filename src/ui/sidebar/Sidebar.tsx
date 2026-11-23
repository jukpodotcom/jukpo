/**
 * The sidebar: logo and search at the top; Home; the Spaces group (a sort menu
 * and a + menu) with its folders and Spaces; Settings at the bottom. Its width
 * is dragged on its right edge and remembered by the workspace.
 *
 * Drag and drop is dnd-kit: Spaces drag; folders, Spaces, Home, the "Spaces"
 * heading and the dashed move-out row are targets. This file only
 * turns what was dropped on into the core's `DropTarget`; what a drop means is
 * `dropOnto` in the core.
 */
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { ArrowDownUp, Home, Layers, PanelLeftClose, Plus, Search, Settings as SettingsIcon, FolderPlus } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { clampWidth, isInFolder, SORTS, MAX_WIDTH, MIN_WIDTH, type DropTarget, type FolderId, type SortId, type SpaceId } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { DropdownMenu } from "../components/Menu";
import { Tooltip } from "../components/Tooltip";
import { usePlatform } from "../core";
import { useSnapshot, useWorkspace } from "../workspace";
import { WORDS } from "../words";
import icon from "../../../build/icon.png";
import { StyleDialog } from "../style/StyleDialog";
import { MoveDialog } from "./MoveDialog";
import { FolderRow, MoveOutRow, SpaceRow } from "./Rows";

/** What a drop target's id says it is. */
function targetOf(id: string): DropTarget {
  if (id.startsWith("folder:")) return { kind: "folder", id: id.slice(7) as FolderId };
  if (id.startsWith("space:")) return { kind: "space", id: id.slice(6) };
  return null; // Home, the heading, the move-out row: out of a folder
}

const navRow = "flex h-8 w-full items-center gap-2 rounded-row px-2 text-sm text-left";

function Nav({ id, label, icon: Icon, selected, onClick }: { id: string; label: string; icon: typeof Home; selected: boolean; onClick(): void }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <button ref={setNodeRef} type="button" onClick={onClick} aria-current={selected ? "page" : undefined} className={cx(navRow, selected ? "bg-selected" : "hover:bg-hover", isOver && "outline outline-2 outline-peach")}>
      <Icon className="size-4 text-faint" />
      {label}
    </button>
  );
}

/** The "Spaces" heading with its sort and + menus; it is a drop target (a Space dropped on it comes out of its folder). A component of its own because a drop target must be inside the drag context. */
function Heading() {
  const ws = useWorkspace();
  const snap = useSnapshot();
  const { setNodeRef, isOver } = useDroppable({ id: "heading" });
  return (
    <div ref={setNodeRef} className={cx("mt-2 flex h-7 items-center rounded-row px-2", isOver && "outline outline-2 outline-peach")}>
      <span className="flex-1 text-xs font-medium uppercase tracking-wide text-faint">{WORDS.spaces}</span>
      <DropdownMenu.Root>
        <Tooltip label="Sort">
          <DropdownMenu.Trigger asChild>
            <Button variant="quiet" icon className="size-6" aria-label="Sort">
              <ArrowDownUp className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Content align="start">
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
            <Button variant="quiet" icon className="size-6" aria-label="New space or folder">
              <Plus className="size-4" />
            </Button>
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Content align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
          <DropdownMenu.Item icon={<Layers className="size-4" />} onSelect={() => ws.work.openNewSpace()}>
            {WORDS.newSpace}
          </DropdownMenu.Item>
          <DropdownMenu.Item icon={<FolderPlus className="size-4" />} onSelect={() => ws.createFolder()}>
            {WORDS.newFolder}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
}

export function Sidebar({ onSearch, onCollapse }: { onSearch(): void; onCollapse(): void }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const [dragging, setDragging] = useState<SpaceId | null>(null);
  const [moving, setMoving] = useState<SpaceId | null>(null);
  const [movedId, setMovedId] = useState<SpaceId | null>(null);
  const [styling, setStyling] = useState<SpaceId | null>(null);
  // The Space whose dialog was last open, so the focus can go back to its row after the dialog has closed.
  const styled = useRef<SpaceId | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const { route, editing } = snap;
  const platform = usePlatform();
  const dragged = snap.spaces.find((s) => s.id === dragging);
  const inFolder = dragging !== null && isInFolder(snap.sidebar.folders, dragging);
  const onMove = useCallback((id: SpaceId) => {
    setMovedId(id);
    setMoving(id);
  }, []);

  const onStyle = useCallback((id: SpaceId) => {
    styled.current = id;
    setStyling(id);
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
    <aside ref={asideRef} aria-label="Sidebar" style={{ width }} className="relative flex h-full shrink-0 flex-col bg-sidebar text-ink">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <img src={icon} alt="" className="size-6 rounded-chip" />
        <span className="flex-1 text-base font-semibold tracking-tight">Jukpo</span>
        <Tooltip label="Collapse the sidebar">
          <Button variant="quiet" icon aria-label="Collapse the sidebar" onClick={onCollapse}>
            <PanelLeftClose className="size-4" />
          </Button>
        </Tooltip>
      </div>
      <div className="px-2 pb-2">
        <button type="button" onClick={onSearch} aria-label={WORDS.search} className="flex h-8 w-full items-center gap-2 rounded-control border border-line bg-well px-2 text-sm text-faint hover:border-line-strong">
          <Search className="size-4" />
          <span className="flex-1 text-left">{WORDS.search}</span>
          <kbd className="rounded-chip border border-line px-1 text-xs">{platform === "macos" ? "⌘K" : "Ctrl K"}</kbd>
        </button>
      </div>

      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <nav aria-label="Spaces" className="flex min-h-0 flex-1 flex-col gap-0.5 px-2">
          <Nav id="home" label={WORDS.home} icon={Home} selected={snap.route.page === "home"} onClick={() => ws.go({ page: "home" })} />
          <Heading />
          <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-2">
            {snap.status === "failed" && <p role="alert" className="px-2 py-1 text-xs text-danger">The record could not be opened. {snap.problem}</p>}
            {snap.rows.map((row) =>
              row.kind === "folder" ? (
                <FolderRow key={row.folder.id} folder={row.folder} count={row.count} renaming={editing?.kind === "folder" && editing.id === row.folder.id} />
              ) : (
                <SpaceRow key={row.space.id} space={row.space} depth={row.folder ? 1 : 0} selected={route.page === "space" && route.space === row.space.id} renaming={editing?.kind === "space" && editing.id === row.space.id} onMove={onMove} onStyle={onStyle} />
              ),
            )}
            {dragging && inFolder && <MoveOutRow />}
            {snap.status === "ready" && snap.rows.length === 0 && <p className="px-2 py-1 text-xs text-faint">No Spaces yet. Use + to make one.</p>}
          </div>
        </nav>
        <DragOverlay dropAnimation={null}>{dragged && <div className="flex h-8 items-center gap-2 rounded-row border border-line-strong bg-panel px-2 text-sm shadow-float"><Layers className="size-4 text-faint" />{dragged.title}</div>}</DragOverlay>
      </DndContext>

      <div className="border-t border-line p-2">
        <button type="button" onClick={() => ws.go({ page: "settings" })} aria-current={snap.route.page === "settings" ? "page" : undefined} className={cx(navRow, snap.route.page === "settings" ? "bg-selected" : "hover:bg-hover")}>
          <SettingsIcon className="size-4 text-faint" />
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
        className="absolute right-0 top-0 h-full w-1 cursor-col-resize bg-transparent hover:bg-sage/40 focus-visible:bg-sage/60"
      />
      <StyleDialog space={styling} onClose={() => setStyling(null)} returnFocus={() => (styled.current ? document.querySelector<HTMLElement>(`aside [data-space-id="${CSS.escape(styled.current)}"] button`) : null)} />
      <MoveDialog space={moving} returnTo={movedId} onClose={() => setMoving(null)} />
    </aside>
  );
}

