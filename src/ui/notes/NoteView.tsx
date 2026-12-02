/**
 * The shown note, under the panel's header: the choices a sync left (changed
 * elsewhere, a copy), then the whole note as the live-preview editor, then
 * what sits under it (an idea's highlights). Typing goes to the notebook
 * (`edit`) and is saved after a pause and when the editor loses the focus: the
 * schedule is here, the rules are the core's. Drawn again (with `key`) for
 * each note, so leaving a note saves what was typed in it.
 *
 * A note the learner asked for (the notebook's `revealed` with `focus`: picked,
 * a search result, Add a note, chosen on All notes) gets the cursor at its end
 * once its editor has loaded (the editor is its own chunk, and a note just
 * added is drawn only once it is read), each request once, even by a note
 * drawn again after it was made.
 */
import { lazy, Suspense, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { CardView, Notebook } from "../../core";
import type { EditorApi } from "./editor/Editor";
import { Button } from "../components/Button";
import { askable } from "../content/selection";
import { cx } from "../components/cx";

// The editor, CodeMirror and its Markdown language are their own chunk, fetched when the first note is shown.
const Editor = lazy(() => import("./editor/Editor"));

/** How long the learner stops typing before the note is saved. */
export const SAVE_AFTER_MS = 800;

/** The last `revealed` each notebook has been answered with. */
const answered = new WeakMap<Notebook, number>();

/**
 * `under` is what sits below the note: the idea's highlights. `askAbout`: its words may be selected and asked about
 * (the page's own idea's note). `onApi`: what All notes may do to the editor (Quote), given once it is made. `bare`: no
 * padding of its own (the page lays the note out).
 */
export function NoteView({
  card,
  notebook,
  under,
  askAbout = false,
  onApi,
  bare = false,
}: {
  card: CardView;
  notebook: Notebook;
  under?: ReactNode;
  askAbout?: boolean;
  onApi?(api: EditorApi | null): void;
  bare?: boolean;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = card.key;
  const save = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void notebook.save(key);
  };
  useEffect(
    () => () => {
      // Leaving the note (another chosen, or the panel gone) saves what was typed.
      if (timer.current) {
        clearTimeout(timer.current);
        void notebook.save(key);
      }
    },
    [notebook, key],
  );

  const revealed = useSyncExternalStore(notebook.subscribe, notebook.snapshot).revealed;
  const api = useRef<EditorApi | null>(null);
  const wantsFocus = useRef(false);
  const answer = () => {
    if (!wantsFocus.current || !api.current) return;
    wantsFocus.current = false;
    api.current.focusEnd();
  };
  useEffect(() => {
    if (!revealed || revealed.key !== key || revealed.n === answered.get(notebook)) return;
    answered.set(notebook, revealed.n);
    wantsFocus.current = revealed.focus;
    answer();
  }, [revealed, notebook, key]);

  return (
    <section
      data-note={card.key}
      aria-label={card.title}
      className={bare ? "flex flex-col" : "flex flex-col px-5 pb-6 pt-3"}
    >
      {card.elsewhere !== null && (
        <div
          role="group"
          aria-label="Changed elsewhere"
          data-testid="changed-elsewhere"
          className="mb-3 flex flex-col gap-2 rounded-row border border-amber bg-recessed p-3 text-small"
        >
          <p className="font-semibold">Changed elsewhere</p>
          <p className="text-soft">
            This note was changed on another device while you were writing. Your text is kept here and nothing was
            overwritten. Which do you want?
          </p>
          <pre
            data-testid="elsewhere-text"
            className={cx(
              "max-h-32 overflow-auto whitespace-pre-wrap rounded-chip border border-line bg-card p-2 font-sans",
              "text-small text-soft",
            )}
          >
            {card.elsewhere}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void notebook.choose(key, "mine")}>Keep mine</Button>
            <Button onClick={() => void notebook.choose(key, "theirs")}>Take theirs</Button>
            <Button onClick={() => void notebook.choose(key, "both")}>Keep both</Button>
          </div>
        </div>
      )}
      {card.copies.map((copy) => (
        <div
          key={copy.name}
          role="group"
          aria-label="A copy left by sync"
          data-testid="sync-copy"
          className="mb-3 flex flex-col gap-2 rounded-row border border-line bg-recessed p-3 text-small"
        >
          <p className="font-semibold">A copy left by sync</p>
          <p className="break-all text-tiny text-faint">{copy.name}</p>
          <pre
            className={cx(
              "max-h-32 overflow-auto whitespace-pre-wrap rounded-chip border border-line bg-card p-2 font-sans",
              "text-small text-soft",
            )}
          >
            {copy.text}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => notebook.keepCopy(key, copy.name, "replace")}>Use this copy</Button>
            <Button onClick={() => notebook.keepCopy(key, copy.name, "append")}>Add it to my note</Button>
            <Button variant="quiet" onClick={() => notebook.dismissCopy(key, copy.name)}>
              Dismiss
            </Button>
          </div>
        </div>
      ))}
      {card.inherited && (
        <p className="mb-1 text-tiny text-faint">From the idea this was split from. Edit to make it this idea’s own.</p>
      )}
      <div {...askable(askAbout)}>
        <Suspense fallback={<p className="text-small text-faint">Opening the editor…</p>}>
          <Editor
            value={card.text}
            label={`${card.title} note`}
            autoFocus={false}
            onApi={(a) => {
              api.current = a;
              onApi?.(a);
              answer();
            }}
            onChange={(text) => {
              notebook.edit(key, text);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(save, SAVE_AFTER_MS);
            }}
            onBlur={save}
            onFocus={() => notebook.touch(key)}
          />
        </Suspense>
      </div>
      {!card.firstLine && <Purpose kind={card.kind} />}
      {under}
    </section>
  );
}

/** Under a note with nothing written yet: what this note is for, so the empty editor is an invitation, not a blank. */
function Purpose({ kind }: { kind: CardView["kind"] }) {
  return (
    <p data-testid="note-purpose" className="mt-1 text-small text-faint">
      {kind === "space"
        ? "For what belongs to no one idea: links, questions to come back to, plans. Plain text; **bold**, " +
          "lists and $maths$ work."
        : "In your own words: what this idea says and why it holds. Writing it yourself is a kind of recall; " +
          "copying is not."}
    </p>
  );
}
