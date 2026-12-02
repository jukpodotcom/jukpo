/**
 * The note beside a highlight: a small box under the highlighted words (over them when there is no room under), where
 * the learner writes what the words made them think.
 *
 * Hides when it saves: as it is typed (after the notes' pause, `SAVE_AFTER_MS`), when the focus leaves it, and when it
 * closes; "Saved" shows only once the words in the box were written, and a save that failed says so and is tried again
 * at
 * the next of those. The words themselves are the session's (`note`, from `Study.marginNote`), not the box's: a box put
 * away before they were written leaves them there, and the next box on that highlight opens with them. Escape closes it
 * and asks for the focus to go back to the highlight; a press elsewhere closes it by the caller's doing (it unmounts,
 * and
 * saves as it goes). It holds no more than a note keeps (`MAX_MARGIN_NOTE`), so the words it says are saved are the
 * words
 * written.
 */
import { cx } from "../../components/cx";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { MAX_MARGIN_NOTE, type MarginNote } from "../../../core";
import { SAVE_AFTER_MS } from "../../notes/NoteView";
import { useAnchored } from "./anchored";

const WIDTH = 320;

export function NoteBeside({
  rect,
  quote,
  note,
  onClose,
}: {
  rect: DOMRect;
  quote: string;
  note: MarginNote;
  onClose(refocus: boolean): void;
}) {
  const text = useSyncExternalStore(note.subscribe, note.text);
  const state = useSyncExternalStore(note.subscribe, note.state);
  const save = () => void note.save();
  const box = useRef<HTMLDivElement>(null);
  const { top, left } = useAnchored(box, rect, "below", { w: WIDTH, h: 120 });

  useEffect(() => {
    if (note.state() === "saved") return;
    const t = setTimeout(() => void note.save(), SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [text, note]);
  // Put away however it is: what was typed is saved, and kept by the session until it is.
  useEffect(() => () => void note.save(), [note]);

  return (
    <div
      ref={box}
      data-note-beside=""
      data-testid="note-beside"
      role="group"
      aria-label="Note"
      style={{ top, left, width: WIDTH }}
      className="fixed z-40 flex flex-col gap-1.5 rounded-menu border border-line bg-page p-2 shadow-float"
    >
      <textarea
        aria-label="Your note on the highlight"
        aria-description={`On: ${quote}`}
        autoFocus
        rows={3}
        maxLength={MAX_MARGIN_NOTE}
        value={text}
        placeholder="What do these words make you think?"
        onChange={(e) => note.type(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
            e.preventDefault();
            e.stopPropagation();
            save();
            onClose(true);
          }
        }}
        className={cx(
          "w-full resize-none rounded-control border border-line bg-card p-2",
          "text-body text-ink placeholder:text-faint focus-visible:outline-2",
          "focus-visible:outline-ring",
        )}
      />
      <p data-testid="note-beside-status" className="flex justify-between px-0.5 text-small text-faint">
        <span className={state === "failed" ? "text-danger" : undefined}>
          {state === "failed" ? "Not saved yet" : state === "saved" && text.trim() !== "" ? "Saved" : ""}
        </span>
        <span>Esc to close</span>
      </p>
    </div>
  );
}
