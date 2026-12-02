/**
 * What the notes panel and All notes' note pane share around the one note they
 * show: its life on screen (`useShownNote`), the 30-minute rule's hint
 * (`NoteHint`), the cover over a note that should not be read yet
 * (`NoteCover`, `COVERED`), and an export's "Exported to" line (`useExport`,
 * `Exported`).
 *
 * Hides: that a shown note counts as read only while the window is shown and
 * the note is not covered, that a heartbeat keeps the reading time near once a
 * minute, that the notes are saved when the note leaves the screen, and that a
 * cover the learner chose to lift stays lifted only for what it covered.
 */
import { Clock, EyeOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { ExportScope, Notebook, NotebookView } from "../../core";
import { useWorkspace } from "../app/workspace";
import { Tooltip } from "../components/Tooltip";
import { cx } from "../components/cx";

const HEARTBEAT_MS = 60_000;

/**
 * The shown note on screen. `cover` is what it is covered for (a question being answered, a recall that is due), or
 * null when nothing covers it; `show` is the learner's Show notes: the cover is lifted for that `cover` only (the next
 * one covers again) and the shown note counts as read.
 */
export function useShownNote(notebook: Notebook, cover: string | null): { covered: boolean; show(): void } {
  const [shownFor, setShownFor] = useState<string | null>(null);
  const covered = cover !== null && shownFor !== cover;

  useEffect(() => {
    // A hidden or minimised window is not being read: nothing counts, and the heartbeat has nothing to beat.
    const show = () => notebook.setVisible(!document.hidden && !covered);
    show();
    document.addEventListener("visibilitychange", show);
    const beat = setInterval(() => {
      if (!document.hidden) notebook.tick();
    }, HEARTBEAT_MS);
    return () => {
      document.removeEventListener("visibilitychange", show);
      clearInterval(beat);
      notebook.setVisible(false);
      void notebook.saveAll();
    };
  }, [notebook, covered]);

  return {
    covered,
    show: () => {
      setShownFor(cover);
      notebook.touch(notebook.snapshot().current);
    },
  };
}

/**
 * The 30-minute rule's hint for the shown note (the notebook's `hint`): drawn where `place` is, the header's icon or
 * the line under it, and nowhere if the notebook asks for the other.
 */
export function NoteHint({ mode, place }: { mode: NotebookView["hint"]; place: "icon" | "line" }) {
  const hint = useWorkspace().notes.readsHint();
  if (mode !== place) return null;
  return place === "icon" ? (
    <Tooltip label={hint}>
      <span
        data-testid="practice-hint-icon"
        aria-label={hint}
        role="img"
        tabIndex={0}
        className="flex size-5.5 items-center justify-center rounded-chip text-faint"
      >
        <Clock className="size-3.5" aria-hidden />
      </span>
    </Tooltip>
  ) : (
    <p
      data-testid="practice-hint"
      className="flex shrink-0 items-start gap-1.5 border-b border-line px-5 py-1.5 text-tiny text-soft"
    >
      <Clock className="mt-0.5 size-3 shrink-0" aria-hidden /> {hint}
    </p>
  );
}

/** What a covered note's own content takes: blurred, faint, and not selectable. */
export const COVERED = "select-none opacity-40 blur-md motion-safe:transition-[filter,opacity]";

/**
 * Over a covered note: what is hidden, why in one line, and the ways to show it (`children`). Announced when it
 * appears.
 */
export function NoteCover({
  testId,
  title,
  line,
  children,
}: {
  testId: string;
  title: string;
  line: string;
  children: ReactNode;
}) {
  return (
    <div role="status" data-testid={testId} className="absolute inset-0 flex items-start justify-center px-6 pt-[18vh]">
      <div
        className={cx(
          "flex max-w-sm flex-col items-center gap-2 rounded-panel border border-line bg-card px-7 py-6",
          "text-center shadow-float",
        )}
      >
        <EyeOff className="size-5 text-faint" aria-hidden />
        <p className="text-body font-semibold">{title}</p>
        <p className="text-small text-soft">{line}</p>
        <div className="mt-2 flex gap-2">{children}</div>
      </div>
    </div>
  );
}

/** Exporting notes, and where the last export went (null until one is written; cleared as another starts). */
export function useExport(): { exported: string | null; exportNotes(scope: ExportScope): void } {
  const ws = useWorkspace();
  const [exported, setExported] = useState<string | null>(null);
  return {
    exported,
    exportNotes: (scope) => {
      setExported(null);
      void ws.notes.export(scope).then((where) => where && setExported(where));
    },
  };
}

/** "Exported to …", under the header, once an export is written. */
export function Exported({ where }: { where: string | null }) {
  if (!where) return null;
  return (
    <p role="status" data-testid="exported" className="shrink-0 border-b border-line px-5 py-1.5 text-small text-soft">
      Exported to {where}
    </p>
  );
}
