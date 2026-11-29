/**
 * The open notes panel: a header with the note picker (the shown note's name;
 * the list of every note, and the way to All notes, which holds every Space's), whether it is saved, export and close; under it the
 * 30-minute line when it is due; then the one note shown, or, for an idea with
 * no note yet, what a note is for and a way to start one. Its state is the
 * Space's notebook session (core/notes/notebook.ts), not this component's, so drawing
 * it again on another page of the Space finds the note and the drafts as they
 * were.
 *
 * What is only React's: the heartbeat of the shown note (once a minute),
 * telling the notebook whether the panel is showing, showing the page's idea
 * when the page changes idea, and putting the cursor in a note the learner
 * asked for.
 */
import { Check, Clock, Download, EyeOff, PanelRightClose } from "lucide-react";
import { useEffect, useState } from "react";
import { SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE, ideaIn, type CardView, type IdeaId, type SpaceId } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { Tooltip } from "../components/Tooltip";
import { Gathered } from "./Gathered";
import { useSpaceView } from "../app/useRead";
import { useWorkspace } from "../app/workspace";
import { NotePicker } from "./NotePicker";
import { NoteView } from "./NoteView";
import { useNotebook } from "./useNotebook";

const HEARTBEAT_MS = 60_000;
/** The last request each notebook has been answered with, so a panel drawn again (another page, closed and opened) answers a request made while it was gone, once. */
const answered = new WeakMap<object, number>();

export function NotesPanel({ space, idea, cover, onClose }: { space: SpaceId; idea: string | null; /** The question the notes are covered for (core/notes/notes-cover.ts), or null. */ cover: string | null; onClose(): void }) {
  const ws = useWorkspace();
  const { notebook, view } = useNotebook(space);
  const spaceView = useSpaceView(space);
  const [exported, setExported] = useState<string | null>(null);
  const hint = ws.readsHint();
  // The learner chose to show the notes for this question; the next question has another key, so it covers them again.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const covered = cover !== null && shownFor !== cover;

  // Showing: the shown note counts as read while it does (if the learner chose it), and the notes are saved when the panel goes.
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

  // A page about an idea shows that idea's note (or the offer to start one); it is the page's doing, so nothing counts until the learner touches it.
  useEffect(() => {
    if (idea) notebook.show(idea, { page: true });
  }, [idea, notebook]);

  // A note the learner asked for (picked, a search result, Add a note) gets the cursor once its editor has loaded.
  const revealed = view.revealed;
  useEffect(() => {
    if (!revealed || revealed.n === (answered.get(notebook) ?? 0)) return;
    answered.set(notebook, revealed.n);
    if (!revealed.focus) return;
    const key = revealed.key;
    let tries = 0;
    const find = setInterval(() => {
      const content = document.querySelector<HTMLElement>(`[data-note="${CSS.escape(key)}"] .cm-content`);
      if (content) content.focus();
      if (content || ++tries > 20) clearInterval(find);
    }, 50);
    return () => clearInterval(find);
  }, [revealed, notebook]);

  const areas = spaceView?.state.areas.map((a) => ({ title: a.title, ideas: a.ideas.map((i) => ({ id: i.id as string, title: i.title })) })) ?? null;
  const card = view.cards.find((c) => c.key === view.current);
  const ideaTitle = (spaceView ? ideaIn(spaceView.state, view.current)?.title : undefined) ?? null;
  const title = card?.title ?? ideaTitle ?? (view.current === SPACE_NOTEBOOK ? SPACE_NOTEBOOK_TITLE : "Note");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pl-3 pr-2">
        <div className="min-w-0 flex-1">
          <NotePicker cards={view.cards} areas={areas} idea={idea} current={view.current} title={title} area={card?.area ?? null} onChoose={(key) => notebook.show(key)} onOpenAll={() => ws.go({ page: "notes", open: { space, note: view.current } })} />
        </div>
        {card && <SaveState save={card.save} />}
        {view.hint === "icon" && (
          <Tooltip label={hint}>
            <span data-testid="practice-hint-icon" aria-label={hint} role="img" tabIndex={0} className="flex size-5.5 items-center justify-center rounded-chip text-faint">
              <Clock className="size-3.5" aria-hidden />
            </span>
          </Tooltip>
        )}
        <Tooltip label="Export as Markdown files">
          <Button
            variant="quiet"
            icon
            aria-label="Export the notes"
            onClick={() => {
              setExported(null);
              void ws.exportNotes({ space }).then((where) => where && setExported(where));
            }}
          >
            <Download className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip label="Close the notes (Ctrl+Shift+N)">
          <Button variant="quiet" icon aria-label="Close the notes" onClick={onClose}>
            <PanelRightClose className="size-3.5" />
          </Button>
        </Tooltip>
      </div>
      {exported && (
        <p role="status" data-testid="exported" className="border-b border-line px-5 py-2 text-small text-soft">
          Exported to {exported}
        </p>
      )}
      {view.hint === "line" && (
        <p data-testid="practice-hint" className="flex shrink-0 items-start gap-1.5 border-b border-line px-5 py-2 text-tiny text-soft">
          <Clock className="mt-0.5 size-3 shrink-0" aria-hidden /> {hint}
        </p>
      )}
      <div className="relative min-h-0 flex-1">
      <div data-testid="notes-scroll" data-covered={covered || undefined} aria-hidden={covered || undefined} inert={covered || undefined} className={cx("h-full overflow-y-auto", covered && "select-none opacity-40 blur-md motion-safe:transition-[filter,opacity]")}>
        {view.status === "failed" && <p role="alert" className="px-5 py-3 text-small text-danger">{view.error}</p>}
        {view.status === "loading" && <p className="px-5 py-3 text-small text-faint">Reading the notes…</p>}
        {view.status === "ready" && view.error && <p role="alert" className="px-5 pt-3 text-small text-danger">{view.error}</p>}
        {card ? (
          <NoteView key={card.key} card={card} notebook={notebook} askAbout={card.key === idea} under={card.kind === "idea" && spaceView ? <Gathered space={space} highlights={ideaIn(spaceView.state, card.key)?.highlights ?? []} /> : undefined} />
        ) : (
          view.status === "ready" && view.current !== SPACE_NOTEBOOK && <NoNote title={title} onStart={() => void ws.addNote(space, view.current as IdeaId)} />
        )}
      </div>
      {covered && (
        <Cover
          onShow={() => {
            // The learner chose it: it counts as read, and stays shown for this question.
            setShownFor(cover);
            notebook.touch(notebook.snapshot().current);
            // The button goes with the cover: the focus moves to the picker, where the notes begin.
            setTimeout(() => document.querySelector<HTMLElement>('[data-testid="note-picker"]')?.focus(), 0);
          }}
        />
      )}
      </div>
    </div>
  );
}

/** Over the hidden note: what is hidden, why in one line, and the one way to show it. Announced when it appears. */
function Cover({ onShow }: { onShow(): void }) {
  return (
    <div role="status" data-testid="notes-cover" className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
      <EyeOff className="size-5 text-faint" aria-hidden />
      <p className="text-body font-semibold">Notes are hidden while you answer</p>
      <p className="text-small text-soft">Reading them now would make this answer practice.</p>
      <Button onClick={onShow}>Show notes</Button>
    </div>
  );
}

/** Quiet: a check when saved, a dot while there is unsaved text or it is being written, words only when it failed. */
export function SaveState({ save }: { save: CardView["save"] }) {
  const words = { saved: "Saved", unsaved: "Not saved yet", saving: "Saving…", failed: "Could not save" }[save];
  return (
    <span data-testid="note-status" title={words} className={cx("flex h-5.5 shrink-0 items-center px-1 text-tiny", save === "failed" ? "text-danger" : "text-faint")}>
      {save === "saved" && <Check className="size-3.5" aria-hidden />}
      {(save === "unsaved" || save === "saving") && <span aria-hidden className="mx-1 size-1.5 rounded-full bg-faint" />}
      <span className={save === "failed" ? undefined : "sr-only"}>{words}</span>
    </span>
  );
}

/** An idea with no note yet: what a note is for, and the one way to start it. */
export function NoNote({ title, onStart }: { title: string; onStart(): void }) {
  return (
    <div data-testid="no-note" className="flex flex-col items-start gap-3 px-5 py-6">
      <p className="text-body font-semibold">No note for {title} yet</p>
      <p className="text-small text-soft">A note is this idea in your own words: what it says, why it holds, an example of your own. Writing it is a kind of recall. It stays with the idea, and the tutor reads it when you ask about it.</p>
      <Button onClick={onStart}>Start a note</Button>
    </div>
  );
}
