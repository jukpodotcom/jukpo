/**
 * The notes beside a Space's pages: the one thing a page mounts, as its `aside`. Closed, a slim rail on the right edge;
 * open, the panel at the width the learner left it. Ctrl+Shift+N opens or closes it from anywhere, the editor included.
 * The notes/ folder holds the open panel (NotesPanel), the shown note (NoteView) and the editor (editor/).
 *
 * Open or closed and the width are the workspace's (per device); what is shown and what counts as read are the
 * notebook session's (`useNotebook`). Neither the rail nor opening the panel counts as reading: only choosing a note
 * or putting the cursor in it does. It never closes by itself: while a question is answered it stays and its note is
 * covered.
 */
import { NotebookPen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { coverOf, PANEL_WIDTH, type SpaceId } from "../../core";
import { cx } from "../components/cx";
import { Tooltip } from "../components/Tooltip";
import { useSitting, useSnapshot, useStudy, useWorkspace } from "../app/workspace";
import { NotesPanel } from "./NotesPanel";
import { useNotebook } from "./useNotebook";

/** The page keeps at least this much beside an open panel, however wide it was left. */
const PAGE_KEEPS = 360;
/** A step of the arrow keys on the handle; with Shift, four. */
const STEP = 16;

/** `idea`: the idea the page is about (an idea's page, a question in a sitting), shown when the page changes to it. */
export function Notes({ space, idea }: { space: SpaceId; idea: string | null }) {
  const ws = useWorkspace();
  const { notesOpen: open, route } = useSnapshot();
  // While a question is being answered the panel keeps its place and width, and only its note is hidden (see
  // core/notes/notes-cover.ts).
  const cover = coverOf(
    route.page === "space" || route.page === "idea" || route.page === "sitting" ? route.page : "other",
    useStudy(),
    useSitting(),
  );
  const rail = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<"picker" | "editor" | "rail" | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        const next = !ws.snapshot().notesOpen;
        focusAfter.current = next ? "editor" : "rail";
        ws.notes.setOpen(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ws]);

  // The focus follows the panel: into it when it opens, back to the rail when it closes.
  useEffect(() => {
    const want = focusAfter.current;
    focusAfter.current = null;
    if (!want) return;
    const t = setTimeout(() => {
      if (want === "rail") rail.current?.focus();
      else if (want === "picker") document.querySelector<HTMLElement>('[data-testid="note-picker"]')?.focus();
      else {
        const nb = ws.notes.notebook(space);
        nb.show(nb.snapshot().current);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [open, ws, space]);

  if (!open) {
    return (
      <Rail
        ref={rail}
        space={space}
        onOpen={() => {
          focusAfter.current = "picker";
          ws.notes.setOpen(true);
        }}
      />
    );
  }
  return (
    <Sized>
      <NotesPanel
        space={space}
        idea={idea}
        cover={cover}
        onClose={() => {
          focusAfter.current = "rail";
          ws.notes.setOpen(false);
        }}
      />
    </Sized>
  );
}

function Rail({ space, onOpen, ref }: { space: SpaceId; onOpen(): void; ref: React.Ref<HTMLButtonElement> }) {
  const { view } = useNotebook(space);
  const written = view.cards.filter((c) => c.firstLine !== "").length;
  const label = written === 0 ? "Open the notes" : `Open the notes, ${written} with writing`;
  return (
    <aside
      aria-label="Notes"
      data-testid="notes-rail"
      className="flex w-9 shrink-0 flex-col border-l border-line bg-card"
    >
      <Tooltip label="Open the notes (Ctrl+Shift+N)">
        <button
          ref={ref}
          type="button"
          aria-label={label}
          aria-expanded={false}
          onClick={onOpen}
          className={cx(
            "group flex flex-1 flex-col items-center gap-2 pt-3 text-faint outline-none hover:bg-hover",
            "hover:text-ink focus-visible:bg-hover focus-visible:text-ink",
          )}
        >
          <NotebookPen className="size-4 shrink-0" aria-hidden />
          <span aria-hidden className="text-small font-medium [writing-mode:vertical-rl]">
            Notes
          </span>
          {written > 0 && (
            <span
              aria-hidden
              data-testid="notes-count"
              className={cx(
                "min-w-4.5 rounded-full bg-selected px-1 text-center text-tiny font-medium text-soft",
                "group-hover:text-ink",
              )}
            >
              {written}
            </span>
          )}
        </button>
      </Tooltip>
    </aside>
  );
}

/** The open panel at the learner's width, with a handle on its left edge to resize it. */
function Sized({ children }: { children: React.ReactNode }) {
  const ws = useWorkspace();
  const saved = useSnapshot().notesWidth;
  const [live, setLive] = useState<number | null>(null);
  const box = useRef<HTMLElement>(null);
  /** Ends the drag under way without keeping its width: its window listeners and the page's cursor are the panel's. */
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);
  const width = live ?? saved;

  /** The most the panel can be now: its bound, and the room the page must keep. */
  const most = () => {
    const row = box.current?.parentElement?.getBoundingClientRect().width ?? Infinity;
    return Math.max(PANEL_WIDTH.min, Math.min(PANEL_WIDTH.max, row - PAGE_KEEPS));
  };
  const fit = (px: number) => Math.round(Math.min(most(), Math.max(PANEL_WIDTH.min, px)));
  const commit = (px: number) => {
    setLive(null);
    ws.notes.setWidth(fit(px));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    endDrag.current?.();
    // The drag is followed on the window, as the sidebar's is: if the panel draws its edge again mid-drag, the old
    // element's capture and listeners go with it, and the width would stop where it was.
    e.currentTarget.setPointerCapture(e.pointerId);
    const pointer = e.pointerId;
    const startX = e.clientX;
    const startW = box.current?.getBoundingClientRect().width ?? width;
    let last = startW;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      last = fit(startW + (startX - ev.clientX));
      setLive(last);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      // Moves are delivered once a frame, so under load the last one may only be told by the release: take its place
      // too. A cancel's place is not the pointer's.
      if (ev.type === "pointerup") move(ev);
      end();
      commit(last);
    };
    const end = () => {
      endDrag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.removeProperty("cursor");
    };
    endDrag.current = end;
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? STEP * 4 : STEP;
    const now = box.current?.getBoundingClientRect().width ?? width;
    const to =
      e.key === "ArrowLeft"
        ? now + step
        : e.key === "ArrowRight"
          ? now - step
          : e.key === "Home"
            ? PANEL_WIDTH.min
            : e.key === "End"
              ? most()
              : e.key === "Enter"
                ? PANEL_WIDTH.initial
                : null;
    if (to === null) return;
    e.preventDefault();
    commit(to);
  };

  return (
    <aside
      ref={box}
      aria-label="Notes"
      data-testid="notes-panel"
      data-resizing={live !== null || undefined}
      style={{ width, maxWidth: `calc(100% - ${PAGE_KEEPS}px)` }}
      className="relative flex min-w-[280px] shrink-0 flex-col border-l border-line bg-card"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the notes"
        aria-valuemin={PANEL_WIDTH.min}
        aria-valuemax={PANEL_WIDTH.max}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        title="Drag to resize · double-click for the first width"
        data-testid="notes-resize"
        onPointerDown={onPointerDown}
        onDoubleClick={() => commit(PANEL_WIDTH.initial)}
        onKeyDown={onKeyDown}
        className="group absolute -left-[3px] bottom-0 top-0 z-10 w-1.5 cursor-col-resize touch-none outline-none"
      >
        <span
          aria-hidden
          className={cx(
            "absolute bottom-0 left-[2px] top-0 w-0.5 transition-colors group-hover:bg-edge",
            "group-focus-visible:bg-focus",
            live !== null ? "bg-edge" : "bg-transparent",
          )}
        />
      </div>
      {children}
    </aside>
  );
}
