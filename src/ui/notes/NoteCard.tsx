/**
 * One note's card in the panel: a header that opens and closes it (title, the
 * area, whether it is saved) and, closed, its first line; open, the whole note
 * as the live-preview editor. Typing goes to the notebook (`edit`) and is
 * saved after a pause and when the editor loses the focus: the schedule is
 * here, the rules are the core's.
 */
import { ChevronDown, ChevronRight } from "lucide-react";
import { lazy, Suspense, useEffect, useRef } from "react";
import type { CardView, Notebook } from "../../core";
import { cx } from "../components/cx";

// The editor, CodeMirror and its Markdown language are their own chunk, fetched when the first card opens.
const Editor = lazy(() => import("./editor/Editor"));

/** How long the learner stops typing before the note is saved. */
export const SAVE_AFTER_MS = 800;

const SAVE_WORDS = { saved: "Saved", unsaved: "Not saved yet", saving: "Saving…", failed: "Could not save" } as const;

export function NoteCard({ card, notebook }: { card: CardView; notebook: Notebook }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = card.key;
  const save = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void notebook.save(key);
  };
  useEffect(
    () => () => {
      // Leaving the card (closed, or the panel gone) saves what was typed.
      if (timer.current) {
        clearTimeout(timer.current);
        void notebook.save(key);
      }
    },
    [notebook, key],
  );

  return (
    <section data-note={card.key} data-open={card.open} aria-label={card.title} className="border-b border-line">
      <h3 className="flex items-center">
        <button type="button" aria-expanded={card.open} onClick={() => notebook.setOpen(key, !card.open)} className="flex min-w-0 flex-1 items-center gap-2 px-4 py-2.5 text-left hover:bg-hover">
          {card.open ? <ChevronDown className="size-3.5 shrink-0 text-faint" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-faint" aria-hidden />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-semibold">{card.title}</span>
            {card.area && <span className="block truncate text-tiny text-faint">{card.area}</span>}
          </span>
          <span data-testid="note-status" className={cx("shrink-0 text-tiny", card.save === "failed" ? "text-danger" : "text-faint")}>
            {SAVE_WORDS[card.save]}
          </span>
        </button>
      </h3>
      {!card.open && <p className="truncate px-4 pb-2.5 pl-9 text-small text-faint">{card.firstLine || "Nothing written yet"}</p>}
      {card.open && (
        <div className="px-4 pb-4 pl-9">
          {card.inherited && <p className="mb-1 text-tiny text-faint">From the idea this was split from. Edit to make it this idea’s own.</p>}
          <Suspense fallback={<p className="text-small text-faint">Opening the editor…</p>}>
            <Editor
              value={card.text}
              label={`${card.title} note`}
              autoFocus={false}
              onChange={(text) => {
                notebook.edit(key, text);
                if (timer.current) clearTimeout(timer.current);
                timer.current = setTimeout(save, SAVE_AFTER_MS);
              }}
              onBlur={save}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}
