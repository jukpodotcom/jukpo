/**
 * The note shown on All notes: a header (where it is, Space › area › idea, the idea's level, when it was written,
 * whether it is saved, Open idea, the export menu), the 30-minute line as the panel draws it, then the note in the
 * panel's own editor (NoteView), and the highlights from the lesson with Quote, which puts the passage at the cursor
 * as a quote with its card: under the note, or in a margin column when the window is wide (1280 px or more). The
 * Space notebook lists the whole Space's highlights instead, by idea.
 *
 * A note whose recall is due is covered (core/notes/notes-cover.ts's `dueCover`) with one decision: Start the recall,
 * or Show notes, which is the panel's Show notes: the learner's choice, so it counts as reading (and today's answer
 * is practice).
 *
 * What is only React's: telling the notebook which note is shown and whether it is on screen (a note the learner
 * opened counts as read; one the page chose, or a covered one, does not until touched), its heartbeat, and the
 * export's "Exported to" line. Everything else is the notebook's or the workspace's.
 */
import { ArrowLeft, Clock, Download, EyeOff, File, Files, FolderDown, NotebookText, SquareArrowOutUpRight, TextQuote } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { dueCover, ideaIn, isDue, keptOf, quoteBlock, spaceHighlights, type Kept, type Notebook, type NotebookView, type NotesSpace, type ReadLately, type SpaceEntry, SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE, UNSORTED } from "../../../core";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Marks";
import { cx } from "../../components/cx";
import { DropdownMenu } from "../../components/Menu";
import { Mark, STANDING_COLOUR, standingFor } from "../../components/Standing";
import { Tooltip } from "../../components/Tooltip";
import { useWorkspace } from "../../app/workspace";
import { useNow } from "../../app/now";
import { ALL_NOTES, editedLong, LEVEL_WORDS, WORDS } from "../../app/words";
import { NoNote, SaveState } from "../../notes/NotesPanel";
import { NoteView } from "../../notes/NoteView";
import type { EditorApi } from "../../notes/editor/Editor";
import { colourVar } from "../../style/SpaceTile";
import { Covered } from "./NoteList";

const HEARTBEAT_MS = 60_000;

export function NotePane({ space, entry, spaces, notebook, view, note, chosen, readLately, compact, onBack }: {
  space: NotesSpace;
  entry: SpaceEntry;
  /** Every Space on the page: what "Everything" exports. */
  spaces: readonly NotesSpace[];
  notebook: Notebook;
  view: NotebookView;
  /** The notebook's key: `SPACE_NOTEBOOK` or an idea's id. */
  note: string;
  /** The learner opened it (a row, a search, Open in All notes); else the page showed it. */
  chosen: boolean;
  readLately: ReadLately;
  /** The narrower window: the breadcrumb drops the Space, Open idea is "Open". */
  compact: boolean;
  /** The note is the whole page (a narrow window): the way back to the list. */
  onBack: (() => void) | null;
}) {
  const ws = useWorkspace();
  const card = view.cards.find((c) => c.key === note);
  const idea = note === SPACE_NOTEBOOK ? undefined : ideaIn(space.state, note);
  const area = idea ? space.state.areas.find((a) => a.ideas.some((i) => i.id === idea.id)) : undefined;
  const areaTitle = area && area.id !== UNSORTED ? area.title : null;
  const due = card ? dueCover(card, card.kind === "idea" && readLately(space.id, card.key as never)) : idea ? isDue(space, idea.id, readLately) : false;
  // The learner chose to show it: shown while it is on screen (the next note covers again, as the panel's next question does).
  const [shown, setShown] = useState(false);
  const covered = due && !shown;
  const api = useRef<EditorApi | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const wide = useWide();
  const now = useNow(true, 60_000);
  const title = card?.title ?? idea?.title ?? (note === SPACE_NOTEBOOK ? SPACE_NOTEBOOK_TITLE : "Note");

  // Which note the notebook shows: the learner's choice counts as read, unless it is covered; the page's does not until touched,
  // even if the panel had the learner on that note (this page is a view of its own: `anew`). Choosing the note the page had
  // picked (its row) is choosing it: read, and the cursor to its end, as for any other.
  // A note the learner asked for gets the cursor, as in the panel, once its editor has loaded: at its end, to go on writing.
  useEffect(() => {
    if (!(chosen && !due)) {
      notebook.show(note, { page: true, anew: true });
      return;
    }
    notebook.show(note);
    let tries = 0;
    const find = setInterval(() => {
      if (api.current) api.current.focusEnd();
      if (api.current || ++tries > 40) clearInterval(find);
    }, 50);
    return () => clearInterval(find);
    // As the note is opened, or chosen: whether it is covered is read then, and Show notes, not this, uncovers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebook, note, chosen]);

  // On screen: counted as read while the window is shown and the note is not covered; saved when it goes.
  useEffect(() => {
    const show = () => notebook.setVisible(!document.hidden && !covered);
    show();
    document.addEventListener("visibilitychange", show);
    const beat = setInterval(() => !document.hidden && notebook.tick(), HEARTBEAT_MS);
    return () => {
      document.removeEventListener("visibilitychange", show);
      clearInterval(beat);
      notebook.setVisible(false);
      void notebook.saveAll();
    };
  }, [notebook, covered]);

  const quote = (k: Kept, from = k.from) => api.current?.insert(quoteBlock(k.quote, from));
  const kept = idea ? keptOf(idea) : [];
  const hint = ws.readsHint();
  const hintMode = view.current === note ? view.hint : null;
  const crumbs = [...(compact && note !== SPACE_NOTEBOOK ? [] : [{ label: space.title, go: () => ws.go({ page: "space", space: space.id }) }]), ...(areaTitle ? [{ label: areaTitle, go: null }] : []), { label: title, go: null }];
  const total = spaces.reduce((n, s) => n + s.cards.length, 0);
  const doExport = (scope: Parameters<typeof ws.exportNotes>[0]) => {
    setExported(null);
    void ws.exportNotes(scope).then((where) => where && setExported(where));
  };
  const standing = idea ? standingFor(space.learning, idea.id) : null;
  const margin = wide && note !== SPACE_NOTEBOOK && kept.length > 0;
  const highlights = note === SPACE_NOTEBOOK ? <SpaceKept space={space} readLately={readLately} onQuote={(k, from) => quote(k, from)} canQuote={card !== undefined} tight={onBack !== null} /> : kept.length > 0 && !margin ? <LessonKept kept={kept} onQuote={quote} canQuote={card !== undefined && !covered} tight={onBack !== null} /> : null;

  /** What the note's header offers: saved, the 30-minute rule's icon, Open idea, export. */
  const actions = (
    <>
      {card && <SaveState save={card.save} />}
      {hintMode === "icon" && (
        <Tooltip label={hint}>
          <span data-testid="practice-hint-icon" aria-label={hint} role="img" tabIndex={0} className="flex size-5.5 items-center justify-center rounded-chip text-faint">
            <Clock className="size-3.5" aria-hidden />
          </span>
        </Tooltip>
      )}
      {idea && (
        <Button data-testid="open-idea" onClick={() => ws.go({ page: "idea", space: space.id, idea: idea.id })}>
          <SquareArrowOutUpRight className="size-3.5" aria-hidden />
          {compact ? "Open" : ALL_NOTES.openIdea}
        </Button>
      )}
      <DropdownMenu.Root>
        <Tooltip label={ALL_NOTES.exportAs}>
          <DropdownMenu.Trigger asChild>
            <Button variant="quiet" icon aria-label="Export">
              <Download className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Content align="end" className="w-60">
          <DropdownMenu.Label>{ALL_NOTES.exportAs}</DropdownMenu.Label>
          <DropdownMenu.Item icon={<File className="size-3.5" />} hint="1 file" disabled={!card} onSelect={() => doExport({ space: space.id, note })}>
            This note
          </DropdownMenu.Item>
          <DropdownMenu.Item icon={<Files className="size-3.5" />} hint={plural(space.cards.length, "note")} onSelect={() => doExport({ space: space.id })}>
            This Space’s notes
          </DropdownMenu.Item>
          <DropdownMenu.Item icon={<FolderDown className="size-3.5" />} hint={`${plural(spaces.length, "Space")} · ${plural(total, "note")}`} onSelect={() => doExport("everything")}>
            Everything
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <p className="max-w-56 px-2 pb-1.5 pt-1 text-tiny text-faint">{ALL_NOTES.exportFoot}</p>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </>
  );

  return (
    <section aria-label={title} data-testid="note-pane" data-covered={covered || undefined} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {onBack && (
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pl-2 pr-2">
          <Button variant="quiet" aria-label="All notes" onClick={onBack}>
            <ArrowLeft className="size-3.5" aria-hidden />
            {WORDS.allNotes}
          </Button>
          <span className="flex-1" />
          {actions}
        </div>
      )}
      <header className={cx("flex shrink-0 items-center gap-2 border-b border-line pl-4 pr-2", onBack ? "h-8" : "h-10")}>
        <nav aria-label="Where this note is" data-testid="note-crumbs" className="flex min-w-0 flex-1 items-center gap-1.5 text-small">
          {crumbs.map((c, i) => (
            <span key={i} className={cx("flex min-w-0 items-center gap-1.5", i === crumbs.length - 1 ? "shrink-0" : "shrink")}>
              {i > 0 && <span aria-hidden className="text-faint">›</span>}
              {c.go ? (
                <button type="button" onClick={c.go} className="truncate text-soft hover:text-ink hover:underline">
                  {c.label}
                </button>
              ) : (
                <span className={cx("truncate", i === crumbs.length - 1 ? "font-medium text-ink" : "text-soft")}>{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        {due ? (
          <span data-testid="level-chip">
            <Chip colour="var(--soft)">{ALL_NOTES.dueHead}</Chip>
          </span>
        ) : (
          standing && (
            <span data-testid="level-chip">
              <Chip colour={STANDING_COLOUR[standing.level]}>{LEVEL_WORDS[standing.level]}</Chip>
            </span>
          )
        )}
        {card?.edited != null && (!compact || onBack !== null) && <span className="shrink-0 text-tiny text-faint">{editedLong(card.edited, now)}</span>}
        {!onBack && actions}
      </header>
      {exported && (
        <p role="status" data-testid="exported" className="shrink-0 border-b border-line px-5 py-1.5 text-small text-soft">
          Exported to {exported}
        </p>
      )}
      {hintMode === "line" && !covered && (
        <p data-testid="practice-hint" className="flex shrink-0 items-center gap-1.5 border-b border-line px-5 py-1.5 text-tiny text-soft">
          <Clock className="size-3 shrink-0" aria-hidden /> {hint}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div data-testid="note-scroll" aria-hidden={covered || undefined} inert={covered || undefined} className={cx("min-h-0 flex-1 overflow-y-auto", covered && "select-none opacity-50 blur-md")}>
          <div className={cx("mx-auto flex w-full max-w-[640px] flex-col pb-[calc(3.5rem+var(--pill-space,0px))] pt-6", compact ? "px-6" : "px-10")}>
            {note === SPACE_NOTEBOOK && (
              <div className="mb-1 flex items-center gap-2 text-faint">
                <NotebookText className="size-4" style={{ color: colourVar(entry.colour) }} aria-hidden />
                <span className="text-tiny uppercase tracking-wide">{SPACE_NOTEBOOK_TITLE}</span>
              </div>
            )}
            {view.status === "failed" && <p role="alert" className="py-3 text-small text-danger">{view.error}</p>}
            {view.status === "ready" && view.error && <p role="alert" className="pb-3 text-small text-danger">{view.error}</p>}
            {card ? (
              <NoteView key={card.key} card={card} notebook={notebook} onApi={(a) => (api.current = a)} bare under={highlights} />
            ) : view.status === "loading" ? (
              <p className="text-small text-faint">Reading the notes…</p>
            ) : idea ? (
              <>
                <NoNote title={idea.title} onStart={() => void notebook.add(idea.id)} />
                {highlights}
              </>
            ) : (
              <p className="text-small text-faint">This note is not here any more.</p>
            )}
          </div>
        </div>
        {margin && (
          <aside aria-label={ALL_NOTES.marginHighlights} data-testid="highlights-margin" aria-hidden={covered || undefined} inert={covered || undefined} className={cx("w-[264px] shrink-0 overflow-y-auto border-l border-line bg-recessed px-4 pb-14 pt-5", covered && "select-none opacity-50 blur-md")}>
            <h2 className="pb-2 text-eyebrow font-semibold uppercase tracking-wide text-faint">
              {ALL_NOTES.marginHighlights} ({kept.length})
            </h2>
            <ul className="flex flex-col gap-2">
              {kept.map((k) => (
                <li key={k.id} data-testid="kept" className="rounded-panel border border-line bg-card p-2.5 text-small">
                  <p className="border-l-2 border-amber pl-2.5 text-ink">{k.quote}</p>
                  {k.note && <p className="mt-1 pl-3 text-tiny text-soft">{k.note}</p>}
                  <div className="mt-1.5 flex items-center justify-between">
                    <span className="text-tiny text-faint">{k.from}</span>
                    <Button variant="quiet" disabled={!card || covered} onClick={() => quote(k)} aria-label={`${ALL_NOTES.quoteInto}: ${k.quote}`}>
                      <TextQuote className="size-3.5" aria-hidden />
                      {ALL_NOTES.quote}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-tiny text-faint">{ALL_NOTES.quoteHow}</p>
          </aside>
        )}
        {covered && (
          <div role="status" data-testid="due-cover" className="absolute inset-0 flex items-start justify-center px-6 pt-[18vh]">
            <div className="flex max-w-sm flex-col items-center gap-2 rounded-panel border border-line bg-card px-7 py-6 text-center shadow-float">
              <EyeOff className="size-5 text-faint" aria-hidden />
              <p className="text-body font-semibold">{ALL_NOTES.dueTitle}</p>
              <p className="text-small text-soft">{ALL_NOTES.dueLine}</p>
              <div className="mt-2 flex gap-2">
                {idea && (
                  <Button variant="primary" onClick={() => void ws.recall(space.id, idea.id)}>
                    {ALL_NOTES.startRecall}
                  </Button>
                )}
                <Button
                  onClick={() => {
                    // The learner chose it: it counts as read (the panel's Show notes), and stays shown while it is on screen.
                    setShown(true);
                    notebook.touch(note);
                  }}
                >
                  {ALL_NOTES.showNotes}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * A highlight under a note: the passage, where it was kept, and Quote (only its icon when `tight`: the note is the whole page).
 * Covered (a due idea's), its words are not read out anywhere, Quote's name included.
 */
function Passage({ kept, covered = false, onQuote, canQuote, tight }: { kept: Kept; covered?: boolean; onQuote(): void; canQuote: boolean; tight: boolean }) {
  return (
    <li data-testid="kept" className="flex items-start gap-3">
      <div className="min-w-0 flex-1 border-l-2 border-amber pl-3">
        <Covered covered={covered} className="block text-small text-ink">
          {kept.quote}
        </Covered>
        {kept.note && (
          <Covered covered={covered} className="mt-0.5 block text-tiny text-soft">
            {kept.note}
          </Covered>
        )}
        <span className="mt-0.5 block text-tiny text-faint">{kept.from}</span>
      </div>
      <Button variant="quiet" icon={tight} disabled={!canQuote || covered} onClick={onQuote} aria-label={covered ? ALL_NOTES.quoteInto : `${ALL_NOTES.quoteInto}: ${kept.quote}`}>
        <TextQuote className="size-3.5" aria-hidden />
        {!tight && ALL_NOTES.quoteInto}
      </Button>
    </li>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section data-testid="note-highlights" className="mt-8 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-3 pb-3">
        <h2 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{title}</h2>
        {aside && <span className="text-tiny text-faint">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function LessonKept({ kept, onQuote, canQuote, tight }: { kept: readonly Kept[]; onQuote(k: Kept): void; canQuote: boolean; tight: boolean }) {
  return (
    <Section title={`${ALL_NOTES.lessonHighlights} (${kept.length})`} aside={tight ? undefined : ALL_NOTES.addOne}>
      <ul className="flex flex-col gap-4">
        {kept.map((k) => (
          <Passage key={k.id} kept={k} onQuote={() => onQuote(k)} canQuote={canQuote} tight={tight} />
        ))}
      </ul>
    </Section>
  );
}

/** The Space notebook's: every highlight of the Space, by idea; a due idea's covered. */
function SpaceKept({ space, readLately, onQuote, canQuote, tight }: { space: NotesSpace; readLately: ReadLately; onQuote(k: Kept, from: string): void; canQuote: boolean; tight: boolean }) {
  const groups = spaceHighlights(space, readLately);
  if (groups.length === 0) return null;
  const n = groups.reduce((t, g) => t + g.kept.length, 0);
  return (
    <Section title={`${ALL_NOTES.spaceHighlights} (${n})`} aside="By idea">
      <div className="flex flex-col gap-5">
        {groups.map((g) => (
          <div key={g.idea} role="group" aria-label={g.title} data-testid="kept-idea">
            <p className="mb-2 flex items-center gap-2 text-small">
              <Mark standing={standingFor(space.learning, g.idea)} size={14} />
              <span className="font-medium">{g.title}</span>
              {g.area && <span className="text-tiny text-faint">{g.area}</span>}
              {g.due && <span className="inline-flex h-4.5 items-center rounded-chip bg-hover px-1.5 text-tiny font-medium text-soft">{ALL_NOTES.dueChip}</span>}
            </p>
            <ul className="flex flex-col gap-3 pl-5">
              {g.kept.map((k) => (
                <Passage key={k.id} kept={k} covered={g.due} onQuote={() => onQuote(k, `${g.title}, ${k.from}`)} canQuote={canQuote} tight={tight} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

const WIDE = "(min-width: 1280px)";
/** The window is wide enough for the highlights' margin column. */
function useWide(): boolean {
  return useSyncExternalStore(
    (on) => {
      const q = window.matchMedia(WIDE);
      q.addEventListener("change", on);
      return () => q.removeEventListener("change", on);
    },
    () => window.matchMedia(WIDE).matches,
  );
}
