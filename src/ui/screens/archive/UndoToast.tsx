/**
 * The toast that follows archiving a Space: what was archived, where it went,
 * and Undo. The workspace holds the archiving back (`pendingArchive`) until this
 * says the time is over: its seconds run out, the learner closes it, or the page
 * goes. Only then is it written, so an Undo writes nothing.
 *
 * Ctrl+Z (⌘Z on a Mac) undoes too, except while typing in a field or a note,
 * whose own undo it leaves alone. The time is the workspace's (the rules'), the
 * timer the window's: the core has no clock that wakes it.
 */
import { cx } from "../../components/cx";
import { Undo2, X } from "lucide-react";
import { useEffect } from "react";
import { Button, Keycap } from "../../components/Button";
import { usePlatform } from "../../app/core";
import { useSnapshot, useWorkspace } from "../../app/workspace";

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function UndoToast() {
  const { pendingArchive: pending } = useSnapshot();
  const ws = useWorkspace();
  const mac = usePlatform() === "macos";

  useEffect(() => {
    if (!pending) return;
    const over = setTimeout(() => void ws.archive.commit(), pending.seconds * 1000);
    const onKey = (e: KeyboardEvent) => {
      if (!(mac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || typing(e.target))
        return;
      e.preventDefault();
      ws.archive.undo();
    };
    // A reload ends the page without asking the window: the delete is written as it goes.
    const leaving = () => void ws.archive.commit();
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", leaving);
    return () => {
      clearTimeout(over);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", leaving);
    };
  }, [pending, ws, mac]);

  if (!pending) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="undo-toast"
      className={cx(
        "fixed bottom-4 left-1/2 z-30 flex max-w-[min(480px,calc(100vw-2rem))]",
        "-translate-x-1/2 items-center gap-3 rounded-panel border border-line",
        "bg-card py-2.5 pl-4 pr-2.5 text-body shadow-float",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-ink">“{pending.title}” archived</div>
        <div className="text-tiny text-faint">It is kept, whole, under Archived at the foot of the sidebar.</div>
      </div>
      <Button onClick={() => ws.archive.undo()} aria-keyshortcuts={mac ? "Meta+Z" : "Control+Z"}>
        <Undo2 className="size-3.5" />
        Undo
        <Keycap>{mac ? "⌘Z" : "Ctrl+Z"}</Keycap>
      </Button>
      <Button variant="quiet" icon aria-label="Close" onClick={() => void ws.archive.commit()}>
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
