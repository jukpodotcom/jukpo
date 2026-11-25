/**
 * The note beside a highlight: a small box under the highlighted words (over them when there is no room under), where
 * the learner writes what the words made them think.
 *
 * Hides when it saves: as it is typed (after the notes' pause, `SAVE_AFTER_MS`), when the focus leaves it, and when it
 * closes, so nothing typed is lost however it is put away; "Saved" shows only once the words in the box were written,
 * and a save that failed says so and is tried again at the next of those (`noteSaver`). What a save writes (and that
 * the same words twice write nothing) is the caller's. Escape closes it and asks for the focus to go back to the highlight; a press elsewhere
 * closes it by the caller's doing (it unmounts, and saves as it goes).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SAVE_AFTER_MS } from "../../notes/NoteView";
import { noteSaver, type SaveState } from "./noteSaver";
import { useSize } from "./SelectionToolbar";

const GAP = 6;
const WIDTH = 320;

export function NoteBeside({ rect, quote, initial, onSave, onClose }: { rect: DOMRect; quote: string; initial: string; onSave(text: string): Promise<boolean>; onClose(refocus: boolean): void }) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<SaveState>("saved");
  const save = useRef(onSave);
  useLayoutEffect(() => {
    save.current = onSave;
  });
  // One saver for the box's life; it outlives the box only to finish what it was given.
  const [saver] = useState(() => {
    const made = noteSaver(initial, () => setState(made.state()));
    return made;
  });
  const flush = () => void saver.flush(save.current);
  const box = useRef<HTMLDivElement>(null);
  const { h: height } = useSize(box, { w: WIDTH, h: 120 });

  useEffect(() => {
    if (saver.state() === "saved") return;
    const t = setTimeout(() => void saver.flush(save.current), SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [text, saver]);
  // Put away however it is: what was typed is kept.
  useEffect(() => () => void saver.flush(save.current), [saver]);

  const below = rect.bottom + GAP;
  const top = below + height <= window.innerHeight - GAP ? below : Math.max(GAP, rect.top - height - GAP);
  const left = Math.max(GAP, Math.min(rect.left, window.innerWidth - WIDTH - GAP));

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
        value={text}
        placeholder="What do these words make you think?"
        onChange={(e) => {
          setText(e.target.value);
          saver.type(e.target.value);
        }}
        onBlur={flush}
        onKeyDown={(e) => {
          if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
            e.preventDefault();
            e.stopPropagation();
            flush();
            onClose(true);
          }
        }}
        className="w-full resize-none rounded-control border border-line bg-card p-2 text-body text-ink placeholder:text-faint focus-visible:outline-2 focus-visible:outline-ring"
      />
      <p data-testid="note-beside-status" className="flex justify-between px-0.5 text-small text-faint">
        <span className={state === "failed" ? "text-danger" : undefined}>{state === "failed" ? "Not saved yet" : state === "saved" && text.trim() !== "" ? "Saved" : ""}</span>
        <span>Esc to close</span>
      </p>
    </div>
  );
}
