/**
 * The screens/notes/ folder is All notes, the page under Home that holds every note: this module (the page and its
 * layout), the list (NoteList), the note (NotePane), the page when there is nothing yet (Empty) and its search field
 * (search.ts, which Ctrl+Shift+F reaches from anywhere).
 *
 * All notes: the list (about 320 px; 272 in a narrower window) and the note shown beside it; no notes panel on this
 * page (the panel is for the note of what is on screen, and points here with Open in All notes). Everything a note
 * is comes from its Space's notebook (core/notes/notebook.ts), the same session the panel draws, so a draft typed
 * here is there, and the reverse; what the list shows of it is core/notes/all-notes.ts's.
 *
 * Hides: the layout's three widths (two columns; two with the narrower list; and, when the page is too narrow for
 * two, the list or the note, one at a time, with a way back); which note is shown when none was asked for (the one
 * most recently written, shown as the page's choice, not the learner's, so nothing counts as read until they touch
 * it); the first visit's line (dismissed for good); how Ctrl+Shift+F (the shell's key) reaches the search here.
 */
import { X } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_WIDTH,
  SPACE_NOTEBOOK,
  nothingYet,
  recent,
  type IdeaId,
  type NotesRoute,
  type NotesSpace,
  type SpaceId,
} from "../../../core";
import { Button } from "../../components/Button";
import { Frame } from "../../components/Page";
import { ALL_NOTES, WORDS } from "../../app/words";
import { useNotesPage } from "../../app/useRead";
import { useNow } from "../../app/now";
import { useSnapshot, useWorkspace } from "../../app/workspace";
import { useNotebooks } from "../../notes/useNotebook";
import { NoteList } from "./NoteList";
import { NotePane } from "./NotePane";
import { Empty } from "./Empty";
import { dropSearch, searchVisit } from "./search";

/**
 * Below this width of the page the list or the note is shown, not both: the window below about 860 px with the sidebar
 * at
 * its usual width. It is the page that is measured, as it is the page that must hold two columns (a wider sidebar, or a
 * hidden one, moves it), so a 1024 px window keeps two.
 */
const TWO_COLUMNS = 860 - DEFAULT_WIDTH;
/** Below this width the list is the narrower one. */
const WIDE_LIST = 900;

export function NotesPage() {
  const ws = useWorkspace();
  const snap = useSnapshot();
  const route: NotesRoute = snap.route.page === "notes" ? snap.route : { page: "notes" };
  const read = useNotesPage();
  const ids = useMemo(() => read?.spaces.map((s) => s.entry.id) ?? [], [read]);
  const books = useNotebooks(ids);
  const spaces: NotesSpace[] = useMemo(() => {
    const cards = new Map(books.map((b) => [b.space, b.view.cards]));
    // A Space the window no longer lists (its notebook gone with it) is not drawn, though this reading still has it.
    return (read?.spaces ?? []).flatMap((s) => {
      const bookCards = cards.get(s.entry.id);
      if (!bookCards) return [];
      return [{ id: s.entry.id, title: s.state.title, state: s.state, learning: s.learning, cards: bookCards }];
    });
  }, [read, books]);
  const entries = useMemo(() => new Map((read?.spaces ?? []).map((s) => [s.entry.id, s.entry])), [read]);
  const loading = read === null || books.some((b) => b.view.status === "loading");
  // What was read lately changes only as a notebook reads (it says so: `books`) or as time passes (`minute`): one
  // function
  // until then, so the list's work is not redone for nothing.
  const minute = useNow(true, 60_000);
  const readLately = useCallback(
    (space: SpaceId, idea: IdeaId) => ws.notes.recentRead(space, idea) !== null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws, books, minute],
  );
  // The list follows the notes a beat behind what is typed: a keystroke redraws the editor, never the whole list first.
  const listSpaces = useDeferredValue(spaces);
  const listReadLately = useDeferredValue(readLately);

  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const narrow = width !== null && width < TWO_COLUMNS;

  // The note shown when none was asked for: the one most recently written, as the page's choice (two columns only).
  // Chosen
  // once the notes are read and kept while the learner has not chosen another, for as long as it is still a written
  // note:
  // one gone (its Space archived on another device, say) gives way to the newest left (adjusting state while rendering,
  // as React advises, not in an effect).
  const now = useNow(false);
  const eligible = !route.open && !narrow && !loading;
  const [auto, setAuto] = useState<{ space: SpaceId; note: string } | null>(null);
  const [autoFor, setAutoFor] = useState(false);
  const gone =
    auto !== null &&
    !spaces.some((s) => s.id === auto.space && s.cards.some((c) => c.key === auto.note && c.edited !== null));
  if (eligible !== autoFor || gone) {
    const first = eligible ? recent(spaces, null, () => true, now, 0)[0]?.rows[0] : undefined;
    setAutoFor(eligible);
    setAuto(first ? { space: first.space, note: first.key } : null);
  }
  const shown = route.open ?? auto;
  const shownSpace = shown ? spaces.find((s) => s.id === shown.space) : undefined;
  const shownEntry = shown ? entries.get(shown.space) : undefined;
  const book = shown ? books.find((b) => b.space === shown.space) : undefined;

  // Ctrl/Cmd+Shift+F (the shell's key) while this page is shown: one column with a note open shows the list, whose
  // field
  // takes the cursor. The visit is the page's mounting, so the request ends with it.
  const onAsk = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    onAsk.current = () => {
      if (narrow && route.open) ws.navigation.go({ page: "notes" });
    };
  });
  useEffect(() => searchVisit(() => onAsk.current()), []);

  const open = useCallback(
    (space: SpaceId, note: string) => ws.navigation.go({ page: "notes", open: { space, note } }),
    [ws],
  );
  const start = useCallback(
    (space: SpaceId, idea: IdeaId) =>
      void ws.notes
        .notebook(space)
        .add(idea)
        .then(() => open(space, idea)),
    [ws, open],
  );
  // Nothing yet, and no note asked for (Start its notebook opens one that is still empty).
  const empty = !loading && !route.open && nothingYet(spaces);
  const fieldless = read !== null && empty;
  useEffect(() => {
    if (fieldless) dropSearch();
  }, [fieldless]);
  const listWidth = width !== null && width < WIDE_LIST ? 272 : 320;

  return (
    <Frame title={WORDS.allNotes} testId="notes-page-title">
      {snap.notesPageHint && (
        <p
          role="note"
          data-testid="notes-page-hint"
          className="flex shrink-0 items-center gap-3 border-b border-line bg-card px-5 py-1.5 text-small text-soft"
        >
          <span className="min-w-0 flex-1">{ALL_NOTES.hint}</span>
          <Button variant="quiet" icon aria-label="Dismiss" onClick={() => ws.notes.dismissPageHint()}>
            <X className="size-3.5" />
          </Button>
        </p>
      )}
      <div ref={box} data-testid="notes-page" data-layout={narrow ? "one" : "two"} className="flex min-h-0 flex-1">
        {fieldless ? (
          <Empty spaces={spaces} entries={entries} onStart={(space) => open(space, SPACE_NOTEBOOK)} />
        ) : (
          <>
            {(!narrow || !route.open) && (
              <NoteList
                spaces={listSpaces}
                entries={entries}
                shown={shown}
                readLately={listReadLately}
                loading={loading}
                width={narrow ? null : listWidth}
                onOpen={open}
                onStart={start}
              />
            )}
            {(!narrow || route.open) &&
              (shown && shownSpace && shownEntry && book ? (
                <NotePane
                  key={`${shown.space}:${shown.note}`}
                  space={shownSpace}
                  entry={shownEntry}
                  spaces={spaces}
                  notebook={book.notebook}
                  view={book.view}
                  note={shown.note}
                  chosen={route.open !== undefined}
                  readLately={readLately}
                  compact={listWidth === 272 || narrow}
                  onBack={narrow ? () => ws.navigation.go({ page: "notes" }) : null}
                />
              ) : (
                !narrow && (
                  <p className="flex flex-1 items-center justify-center text-small text-faint">
                    {loading ? "Reading the notes…" : ALL_NOTES.choose}
                  </p>
                )
              ))}
          </>
        )}
      </div>
    </Frame>
  );
}

/** The element's width, as it changes (null before it is first measured). */
function useWidth(ref: React.RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((observed) => {
      for (const entry of observed) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
