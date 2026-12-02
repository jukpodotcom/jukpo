/**
 * The open notes panel: a header with the note picker (the shown note's name; the list of every note, and the way to
 * All notes, which holds every Space's), whether it is saved, export and close; under it the 30-minute line when it is
 * due; then the one note shown, or, for an idea with no note yet, what a note is for and a way to start one. Its state
 * is the Space's notebook session (core/notes/notebook.ts), not this component's, so drawing it again on another page
 * of the Space finds the note and the drafts as they were.
 *
 * What is only React's: the shown note's life on screen (ShownNote's
 * `useShownNote`), and showing the page's idea when the page changes idea.
 */
import { Check, Download, PanelRightClose } from "lucide-react";
import { useEffect } from "react";
import { SPACE_NOTEBOOK, ideaIn, noteTitle, type CardView, type SpaceId } from "../../core";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { Tooltip } from "../components/Tooltip";
import { Gathered } from "./Gathered";
import { useSpaceView } from "../app/useRead";
import { useWorkspace } from "../app/workspace";
import { NotePicker } from "./NotePicker";
import { NoteView } from "./NoteView";
import { COVERED, Exported, NoteCover, NoteHint, useExport, useShownNote } from "./ShownNote";
import { useNotebook } from "./useNotebook";

export function NotesPanel({
  space,
  idea,
  cover,
  onClose,
}: {
  space: SpaceId;
  idea: string | null;
  /** The question the notes are covered for (core/notes/notes-cover.ts), or null. */ cover: string | null;
  onClose(): void;
}) {
  const ws = useWorkspace();
  const { notebook, view } = useNotebook(space);
  const spaceView = useSpaceView(space);
  const { exported, exportNotes } = useExport();
  // Covered for this question; the next question has another key, so it covers them again.
  const { covered, show } = useShownNote(notebook, cover);

  // A page about an idea shows that idea's note (or the offer to start one); it is the page's doing, so nothing counts
  // until the learner touches it.
  useEffect(() => {
    if (idea) notebook.show(idea, { page: true });
  }, [idea, notebook]);

  const areas =
    spaceView?.state.areas.map((a) => ({
      title: a.title,
      ideas: a.ideas.map((i) => ({ id: i.id, title: i.title })),
    })) ?? null;
  const card = view.cards.find((c) => c.key === view.current);
  const title = noteTitle(view, view.current, spaceView?.state ?? null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pl-3 pr-2">
        <div className="min-w-0 flex-1">
          <NotePicker
            cards={view.cards}
            areas={areas}
            idea={idea}
            current={view.current}
            title={title}
            area={card?.area ?? null}
            covered={covered}
            onChoose={(key) => notebook.show(key)}
            onOpenAll={() => ws.navigation.go({ page: "notes", open: { space, note: view.current } })}
          />
        </div>
        {card && <SaveState save={card.save} />}
        <NoteHint mode={view.hint} place="icon" />
        <Tooltip label="Export as Markdown files">
          <Button variant="quiet" icon aria-label="Export the notes" onClick={() => exportNotes({ space })}>
            <Download className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip label="Close the notes (Ctrl+Shift+N)">
          <Button variant="quiet" icon aria-label="Close the notes" onClick={onClose}>
            <PanelRightClose className="size-3.5" />
          </Button>
        </Tooltip>
      </div>
      <Exported where={exported} />
      <NoteHint mode={view.hint} place="line" />
      <div className="relative min-h-0 flex-1">
        <div
          data-testid="notes-scroll"
          data-covered={covered || undefined}
          aria-hidden={covered || undefined}
          inert={covered || undefined}
          className={cx("h-full overflow-y-auto", covered && COVERED)}
        >
          {view.status === "failed" && (
            <p role="alert" className="px-5 py-3 text-small text-danger">
              {view.error}
            </p>
          )}
          {view.status === "loading" && <p className="px-5 py-3 text-small text-faint">Reading the notes…</p>}
          {view.status === "ready" && view.error && (
            <p role="alert" className="px-5 pt-3 text-small text-danger">
              {view.error}
            </p>
          )}
          {card ? (
            <NoteView
              key={card.key}
              card={card}
              notebook={notebook}
              askAbout={card.key === idea}
              under={
                card.kind === "idea" && spaceView ? (
                  <Gathered space={space} highlights={ideaIn(spaceView.state, card.key)?.highlights ?? []} />
                ) : undefined
              }
            />
          ) : (
            view.status === "ready" &&
            view.current !== SPACE_NOTEBOOK && (
              <NoNote
                title={title}
                onStart={() => {
                  const started = spaceView && ideaIn(spaceView.state, view.current);
                  if (started) void ws.notes.add(space, started.id);
                }}
              />
            )
          )}
        </div>
        {covered && (
          <NoteCover
            testId="notes-cover"
            title="Notes are hidden while you answer"
            line="Reading them now would make this answer practice."
          >
            <Button
              onClick={() => {
                // The learner chose it: it counts as read, and stays shown for this question.
                show();
                // The button goes with the cover: the focus moves to the picker, where the notes begin.
                setTimeout(() => document.querySelector<HTMLElement>('[data-testid="note-picker"]')?.focus(), 0);
              }}
            >
              Show notes
            </Button>
          </NoteCover>
        )}
      </div>
    </div>
  );
}

/** Quiet: a check when saved, a dot while there is unsaved text or it is being written, words only when it failed. */
export function SaveState({ save }: { save: CardView["save"] }) {
  const words = { saved: "Saved", unsaved: "Not saved yet", saving: "Saving…", failed: "Could not save" }[save];
  return (
    <span
      data-testid="note-status"
      title={words}
      className={cx(
        "flex h-5.5 shrink-0 items-center px-1 text-tiny",
        save === "failed" ? "text-danger" : "text-faint",
      )}
    >
      {save === "saved" && <Check className="size-3.5" aria-hidden />}
      {(save === "unsaved" || save === "saving") && (
        <span aria-hidden className="mx-1 size-1.5 rounded-full bg-faint" />
      )}
      <span className={save === "failed" ? undefined : "sr-only"}>{words}</span>
    </span>
  );
}

/** An idea with no note yet: what a note is for, and the one way to start it. */
export function NoNote({ title, onStart }: { title: string; onStart(): void }) {
  return (
    <div data-testid="no-note" className="flex flex-col items-start gap-3 px-5 py-6">
      <p className="text-body font-semibold">No note for {title} yet</p>
      <p className="text-small text-soft">
        A note is this idea in your own words: what it says, why it holds, an example of your own. Writing it is a kind
        of recall. It stays with the idea, and the tutor reads it when you ask about it.
      </p>
      <Button onClick={onStart}>Start a note</Button>
    </div>
  );
}
