/**
 * The notes panel: on the right of every page of a Space, one scroll of cards
 * (the Space notebook, then one per idea with a note, in area and idea order,
 * then "Notes from" ideas that were removed) under a jump list. Its state is
 * the Space's notebook session (core/notebook.ts), not this component's, so
 * drawing it again on another page of the Space finds the drafts, the open
 * cards and the scroll as they were.
 *
 * What is only React's: the scroll restored and reported, bringing a card
 * into view when asked (`revealed`), the heartbeat of an open card (once a
 * minute), and telling the notebook whether the panel is showing.
 */
import { Download, PanelRightClose } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { IdeaId, SpaceId } from "../../core";
import { Button } from "../components/Button";
import { Tooltip } from "../components/Tooltip";
import { useWorkspace } from "../workspace";
import { Gathered } from "../idea/Highlights";
import { NoteCard } from "./NoteCard";
import { useNotebook } from "./useNotebook";

const HEARTBEAT_MS = 60_000;
/** With more cards than this the jump list can be filtered. */
const FILTER_FROM = 20;
/** The last reveal each notebook has been answered with, so a panel drawn again (another page, closed and opened) answers a reveal asked for while it was gone, once. */
const answered = new WeakMap<object, number>();

export function NotesPanel({ space, idea }: { space: SpaceId; idea: string | null }) {
  const ws = useWorkspace();
  const { notebook, view } = useNotebook(space);
  const scroller = useRef<HTMLDivElement>(null);
  const [exported, setExported] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  
  // Showing: an open card counts as read while it does, and the notes are saved when the panel goes.
  useEffect(() => {
    // A hidden or minimised window is not being read: nothing counts, and the heartbeat has nothing to beat.
    const show = () => notebook.setVisible(!document.hidden);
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
  }, [notebook]);

  // Which cards are in view: only an open card the learner can see counts as read.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const seen = new Set<string>();
    const watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset["note"];
          if (key === undefined) continue;
          if (entry.isIntersecting) seen.add(key);
          else seen.delete(key);
        }
        notebook.setInView(new Set(seen));
      },
      { root },
    );
    const observe = () => root.querySelectorAll("[data-note]").forEach((card) => watch.observe(card));
    observe();
    const cards = new MutationObserver(observe);
    cards.observe(root, { childList: true });
    return () => {
      watch.disconnect();
      cards.disconnect();
      notebook.setInView(null);
    };
  }, [notebook]);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = notebook.scrolled();
  }, [notebook]);

  // A card asked for (a search result, "Add a note") is brought into view, and its editor gets the focus once it has loaded.
  const revealed = view.revealed;
  useEffect(() => {
    if (!revealed || revealed.n === (answered.get(notebook) ?? 0)) return;
    answered.set(notebook, revealed.n);
    const key = revealed.key;
    const card = () => document.querySelector(`[data-note="${CSS.escape(key)}"]`);
    card()?.scrollIntoView({ block: "start" });
    // The page showing its own idea's note moves nothing else: the focus stays where the page put it.
    if (!revealed.focus) return;
    let tries = 0;
    const find = setInterval(() => {
      const content = card()?.querySelector<HTMLElement>(".cm-content");
      if (content) content.focus();
      if (content || ++tries > 20) clearInterval(find);
    }, 50);
    return () => clearInterval(find);
  }, [revealed, notebook]);

  // An idea chosen on the page brings its note, if it has one, into view.
  useEffect(() => {
    if (idea && view.cards.some((c) => c.key === idea)) notebook.reveal(idea, { page: true });
    // Only a different idea does this, not every change of the cards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idea, notebook]);

  const jump = (key: string) => {
    notebook.reveal(key);
  };

  return (
    <aside aria-label="Notes" data-testid="notes-panel" className="flex w-[380px] shrink-0 flex-col border-l border-line bg-card">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <h2 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Notes</h2>
        <span className="flex items-center gap-1">
        <Tooltip label="Export as Markdown files">
          <Button
            variant="quiet"
            icon
            aria-label="Export the notes"
            onClick={() => {
              setExported(null);
              void ws.exportNotes(space).then((where) => where && setExported(where));
            }}
          >
            <Download className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip label="Close the notes">
          <Button variant="quiet" icon aria-label="Close the notes" onClick={() => ws.setNotesOpen(false)}>
            <PanelRightClose className="size-3.5" />
          </Button>
        </Tooltip>
        </span>
      </div>
      {exported && (
        <p role="status" data-testid="exported" className="border-b border-line px-4 py-2 text-small text-soft">
          Exported to {exported}
        </p>
      )}
      {view.cards.length > 1 && (
        <div className="shrink-0 border-b border-line">
          {view.cards.length > FILTER_FROM && (
            <input
              type="search"
              aria-label="Filter the notes"
              placeholder="Filter the notes"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="mx-3 mt-2 h-7 w-[calc(100%-1.5rem)] rounded-control border border-edge bg-input px-2 text-small outline-none"
            />
          )}
          {/* Bounded, with its own scroll: with hundreds of notes the cards below must still have the panel. */}
          <nav aria-label="Jump to a note" className="flex max-h-[4.5rem] flex-wrap gap-1 overflow-y-auto px-3 py-2">
            {view.cards
              .filter((c) => c.title.toLowerCase().includes(filter.trim().toLowerCase()))
              .map((c) => (
                <button key={c.key} type="button" onClick={() => jump(c.key)} className="max-w-[10rem] truncate rounded-chip px-2 py-0.5 text-tiny text-soft hover:bg-hover hover:text-ink">
                  {c.title}
                </button>
              ))}
          </nav>
        </div>
      )}
      <div
        ref={scroller}
        data-testid="notes-scroll"
        onScroll={(e) => {
          notebook.scrollTo(e.currentTarget.scrollTop);
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {view.status === "failed" && <p role="alert" className="px-4 py-3 text-small text-danger">{view.error}</p>}
        {view.status === "loading" && <p className="px-4 py-3 text-small text-faint">Reading the notes…</p>}
        {view.cards.map((card) => (
          <NoteCard key={card.key} card={card} notebook={notebook} under={card.kind === "idea" ? <Gathered space={space} idea={card.key as IdeaId} /> : undefined} />
        ))}
      </div>
    </aside>
  );
}
