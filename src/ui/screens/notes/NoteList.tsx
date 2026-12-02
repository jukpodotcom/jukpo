/**
 * All notes' list: the search ("Search notes and highlights"), the Space filter, By Space or Recent, and the rows.
 * By Space: each Space folds; its notebook first, then its ideas' notes under their areas, and "Ideas without notes
 * (N)" unfolding them in place, each with Start a note. Recent: every note newest first, under its day. Typing in the
 * search lists the notes that hold it instead, grouped by note, with the lines and highlights that matched.
 *
 * A row is the idea's name, its first line (covered when its recall is due), when it was written and the idea's
 * mark as the Space's map draws it; the row shown has the sidebar's selected look (the fill and the Space's colour
 * bar). What is listed and in what order is core/notes/all-notes.ts's; this draws it and keeps only what no one else
 * needs (the search typed, the filter, the tab, which Spaces are folded).
 */
import { ChevronDown, ChevronRight, FileText, Highlighter, NotebookText, Search, X } from "lucide-react";
import { memo, useMemo, useState, type ReactNode } from "react";
import {
  bySpace,
  findNotes,
  recent,
  type FoundText,
  type IdeaId,
  type NoteRow,
  type NotesSpace,
  type ReadLately,
  type SpaceEntry,
  type SpaceId,
} from "../../../core";
import { Button } from "../../components/Button";
import { Segmented } from "../../components/Controls";
import { cx } from "../../components/cx";
import { DropdownMenu } from "../../components/Menu";
import { Mark, standingFor } from "../../components/Standing";
import { colourVar } from "../../style/SpaceTile";
import { Marker } from "../../shell/sidebar/Marker";
import { usePlatform } from "../../app/core";
import { useNow } from "../../app/now";
import { ALL_NOTES, editedShort } from "../../app/words";
import { SEARCH_ID, searchMounted } from "./search";

type View = "space" | "recent";

/**
 * Drawn again only when what it is given changes (the page gives it the notes a beat behind the editor's keystrokes).
 */
export const NoteList = memo(function NoteList({
  spaces,
  entries,
  shown,
  readLately,
  loading,
  width,
  onOpen,
  onStart,
}: {
  spaces: readonly NotesSpace[];
  entries: ReadonlyMap<SpaceId, SpaceEntry>;
  shown: { readonly space: SpaceId; readonly note: string } | null;
  readLately: ReadLately;
  loading: boolean;
  /** Null: the list is the whole page (a narrow window). */
  width: number | null;
  onOpen(space: SpaceId, note: string): void;
  onStart(space: SpaceId, idea: IdeaId): void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SpaceId | null>(null);
  const [view, setView] = useState<View>("space");
  const [folded, setFolded] = useState<ReadonlySet<SpaceId>>(new Set());
  const [unfoldedWithout, setUnfoldedWithout] = useState<ReadonlySet<SpaceId>>(new Set());
  const platform = usePlatform();
  // A Space filtered to that is gone is no filter.
  const on = filter !== null && spaces.some((s) => s.id === filter) ? filter : null;
  const searching = query.trim() !== "";
  const found = useMemo(
    () => (searching ? findNotes(spaces, query, on, readLately) : null),
    [spaces, query, on, searching, readLately],
  );
  const now = useNow(true, 60_000);
  const recentList = useMemo(
    () => (view === "recent" && !searching ? recent(spaces, on, readLately, now, -new Date().getTimezoneOffset()) : []),
    [view, searching, spaces, on, readLately, now],
  );
  const spaceList = useMemo(
    () => (view === "space" && !searching ? bySpace(spaces, on, readLately) : []),
    [view, searching, spaces, on, readLately],
  );
  const isShown = (r: { space: SpaceId; key: string }) =>
    shown !== null && shown.space === r.space && shown.note === r.key;
  const colour = (space: SpaceId) => colourVar(entries.get(space)?.colour ?? null);
  const flip = (set: ReadonlySet<SpaceId>, id: SpaceId) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const row = (r: NoteRow, second: ReactNode = <Line row={r} />) => {
    const space = spaces.find((s) => s.id === r.space);
    if (!space) return null;
    return (
      <Row
        key={`${r.space}:${r.key}`}
        row={r}
        space={space}
        colour={colour(r.space)}
        now={now}
        selected={isShown(r)}
        onOpen={() => onOpen(r.space, r.key)}
        second={second}
      />
    );
  };

  return (
    <section
      aria-label="Note list"
      data-testid="note-list"
      style={width === null ? undefined : { width }}
      className={cx("flex min-h-0 shrink-0 flex-col", width === null ? "flex-1" : "border-r border-line")}
    >
      <div className="flex shrink-0 flex-col gap-2 border-b border-line px-3 pb-2.5 pt-3">
        <label
          className={cx(
            "flex h-8 items-center gap-2 rounded-control border border-edge/60",
            "bg-input px-2.5 focus-within:border-ring",
          )}
        >
          <Search className="size-3.5 shrink-0 text-faint" aria-hidden />
          <input
            id={SEARCH_ID}
            ref={searchMounted}
            data-testid="notes-search"
            type="search"
            aria-label={ALL_NOTES.search}
            placeholder={ALL_NOTES.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && query && (e.preventDefault(), setQuery(""))}
            className={cx(
              "min-w-0 flex-1 bg-transparent text-small outline-none",
              "placeholder:text-faint [&::-webkit-search-cancel-button]:hidden",
            )}
          />
          {query ? (
            <Button variant="quiet" icon aria-label="Clear the search" onClick={() => setQuery("")}>
              <X className="size-3" />
            </Button>
          ) : (
            <kbd
              aria-hidden
              className="shrink-0 rounded-key border border-line bg-recessed px-1 font-mono text-micro text-soft"
            >
              {platform === "macos" ? "⌘⇧F" : "Ctrl ⇧ F"}
            </kbd>
          )}
        </label>
        <div className="flex items-center justify-between gap-2">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                data-testid="notes-filter"
                className={cx(
                  "flex h-6 min-w-0 items-center gap-1 rounded-chip px-1.5 text-small",
                  "text-soft hover:bg-hover hover:text-ink data-[state=open]:bg-hover",
                )}
              >
                <span className="truncate">
                  {on ? (spaces.find((s) => s.id === on)?.title ?? ALL_NOTES.allSpaces) : ALL_NOTES.allSpaces}
                </span>
                <ChevronDown className="size-3 shrink-0 text-faint" aria-hidden />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="start">
              <DropdownMenu.RadioGroup
                value={on ?? ""}
                onValueChange={(v) => setFilter(spaces.find((s) => s.id === v)?.id ?? null)}
              >
                <DropdownMenu.RadioItem value="">{ALL_NOTES.allSpaces}</DropdownMenu.RadioItem>
                {spaces.map((s) => (
                  <DropdownMenu.RadioItem key={s.id} value={s.id}>
                    <span className="flex items-center gap-2">
                      <Dot colour={colour(s.id)} />
                      {s.title}
                    </span>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          <Segmented<View>
            value={view}
            onChange={setView}
            label="Order"
            choices={[
              { id: "space", label: ALL_NOTES.bySpace },
              { id: "recent", label: ALL_NOTES.recent },
            ]}
          />
        </div>
      </div>

      <div
        data-testid="note-list-rows"
        className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-[calc(1rem+var(--pill-space,0px))] pt-1"
      >
        {loading && spaces.every((s) => s.cards.length === 0) && (
          <p className="px-2.5 py-3 text-small text-faint">Reading the notes…</p>
        )}
        {found ? (
          <>
            <p data-testid="notes-found" role="status" className="px-2.5 pb-1.5 pt-2 text-tiny text-faint">
              {found.summary}
            </p>
            <ul aria-label="Search results">
              {found.found.map((f) => (
                <li key={`${f.row.space}:${f.row.key}`}>
                  {row(
                    f.row,
                    <span className="mt-0.5 flex flex-col gap-1">
                      <span className="flex min-w-0 items-center gap-1.5 text-tiny text-faint">
                        <Dot colour={colour(f.row.space)} />
                        <span className="truncate">{[f.row.spaceTitle, f.row.area].filter(Boolean).join(" › ")}</span>
                      </span>
                      {f.lines.map((l, i) => (
                        <Match
                          key={i}
                          icon={<FileText className="size-3" aria-hidden />}
                          text={l}
                          covered={f.row.due}
                        />
                      ))}
                      {f.kept.map((k) => (
                        <Match
                          key={k.id}
                          icon={<Highlighter className="size-3" aria-hidden />}
                          text={k}
                          covered={f.row.due}
                          quoted
                        />
                      ))}
                    </span>,
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : view === "recent" ? (
          recentList.map((b) => (
            <div key={b.bucket} role="group" aria-label={b.bucket}>
              <Heading>{b.bucket}</Heading>
              {b.rows.map((r) =>
                row(
                  r,
                  <span className="flex min-w-0 items-center gap-1.5 text-tiny text-faint">
                    <Dot colour={colour(r.space)} />
                    <span className="max-w-[45%] shrink-0 truncate">{r.spaceTitle}</span>
                    <span aria-hidden>·</span>
                    <Covered covered={r.due} className="min-w-0 truncate">
                      {r.firstLine}
                    </Covered>
                  </span>,
                ),
              )}
            </div>
          ))
        ) : (
          spaceList.map((s) => {
            const open = !folded.has(s.space);
            return (
              <div key={s.space} role="group" aria-label={s.title} data-testid="notes-space" className="pb-1">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setFolded(flip(folded, s.space))}
                  className="flex h-8 w-full items-center gap-1.5 rounded-control px-1.5 text-left hover:bg-hover"
                >
                  {open ? (
                    <ChevronDown className="size-3.5 shrink-0 text-faint" aria-hidden />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0 text-faint" aria-hidden />
                  )}
                  <Dot colour={colour(s.space)} />
                  <span className="min-w-0 flex-1 truncate text-small font-semibold">{s.title}</span>
                  <span className="text-tiny text-faint">{s.count}</span>
                </button>
                {open && (
                  <>
                    {row(s.notebook)}
                    {s.areas.map((a) => (
                      <div key={a.title ?? ""} role="group" aria-label={a.title ?? "Ideas"}>
                        <Heading>{a.title ?? "Ideas"}</Heading>
                        {a.rows.map((r) => row(r))}
                      </div>
                    ))}
                    {s.removed.length > 0 && (
                      <div role="group" aria-label="Removed ideas">
                        <Heading>Removed ideas</Heading>
                        {s.removed.map((r) => row(r))}
                      </div>
                    )}
                    {s.without.length > 0 && (
                      <div data-testid="without-notes">
                        <button
                          type="button"
                          aria-expanded={unfoldedWithout.has(s.space)}
                          onClick={() => setUnfoldedWithout(flip(unfoldedWithout, s.space))}
                          className={cx(
                            "flex h-7 items-center gap-1 rounded-chip px-2.5 text-tiny text-faint",
                            "hover:bg-hover hover:text-ink",
                          )}
                        >
                          {ALL_NOTES.without(s.without.length)}
                          {unfoldedWithout.has(s.space) ? (
                            <ChevronDown className="size-3" aria-hidden />
                          ) : (
                            <ChevronRight className="size-3" aria-hidden />
                          )}
                        </button>
                        {unfoldedWithout.has(s.space) &&
                          s.without.map((w) => {
                            const space = spaces.find((x) => x.id === s.space);
                            if (!space) return null;
                            return (
                              <div
                                key={w.idea}
                                data-testid="without-note"
                                className="flex h-8 items-center gap-2 rounded-control pl-2.5 pr-1.5"
                              >
                                <Mark standing={standingFor(space.learning, w.idea)} size={14} />
                                <span className="min-w-0 flex-1 truncate text-small text-soft">{w.title}</span>
                                <Button
                                  variant="quiet"
                                  aria-label={`${ALL_NOTES.startNote}: ${w.title}`}
                                  onClick={() => onStart(s.space, w.idea)}
                                >
                                  {ALL_NOTES.startNote}
                                </Button>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
});

const Heading = ({ children }: { children: ReactNode }) => (
  <p className="truncate px-2.5 pb-1 pt-2.5 text-eyebrow font-semibold uppercase tracking-wide text-faint">
    {children}
  </p>
);
const Dot = ({ colour }: { colour: string }) => (
  <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: colour }} />
);

/** Words the learner may not read yet (a due idea's): blurred, and not read out. */
export function Covered({
  covered,
  className,
  children,
}: {
  covered: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (!covered) return <span className={className}>{children}</span>;
  return (
    <span data-covered className={cx(className, "select-none blur-[3.5px]")} aria-hidden>
      {children}
    </span>
  );
}

const Line = ({ row }: { row: NoteRow }) =>
  row.firstLine ? (
    <Covered covered={row.due} className="block truncate text-tiny text-faint">
      {row.firstLine}
    </Covered>
  ) : null;

/**
 * A note's row: what it is, the Due chip, when it was written; under it, `second` (phrasing content only: it is inside
 * a button).
 */
function Row({
  row,
  space,
  colour,
  now,
  selected,
  onOpen,
  second,
}: {
  row: NoteRow;
  space: NotesSpace;
  colour: string;
  now: number;
  selected: boolean;
  onOpen(): void;
  second: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid="note-row"
      data-key={row.key}
      data-space={row.space}
      aria-current={selected || undefined}
      onClick={onOpen}
      className={cx(
        "relative flex w-full items-start gap-2 rounded-control py-1.5 pl-2.5 pr-2 text-left",
        selected ? "bg-selected" : "hover:bg-hover",
      )}
    >
      {selected && <Marker colour={colour} />}
      <span className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center">
        {row.idea ? (
          <Mark standing={standingFor(space.learning, row.idea)} size={14} />
        ) : (
          <NotebookText className="size-3.5" style={{ color: row.kind === "space" ? colour : undefined }} aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={cx("min-w-0 flex-1 truncate text-small", selected ? "font-semibold" : "font-medium")}>
            {row.title}
          </span>
          {row.due && (
            <span
              data-testid="due-chip"
              className={cx(
                "inline-flex h-4.5 shrink-0 items-center rounded-chip bg-hover px-1.5",
                "text-tiny font-medium text-soft",
              )}
            >
              {ALL_NOTES.dueChip}
            </span>
          )}
          {row.edited !== null && <span className="shrink-0 text-tiny text-faint">{editedShort(row.edited, now)}</span>}
        </span>
        {second}
      </span>
    </button>
  );
}

/** One matched line of a note, or one of its idea's highlights, with what matched marked. */
function Match({
  icon,
  text,
  covered,
  quoted = false,
}: {
  icon: ReactNode;
  text: FoundText;
  covered: boolean;
  quoted?: boolean;
}) {
  const pieces: ReactNode[] = [];
  let at = 0;
  text.marks.forEach(([a, b], i) => {
    if (a > at) pieces.push(text.text.slice(at, a));
    pieces.push(
      <mark key={i} className="rounded-[2px] bg-amber/25 text-ink">
        {text.text.slice(a, b)}
      </mark>,
    );
    at = b;
  });
  if (at < text.text.length) pieces.push(text.text.slice(at));
  return (
    <span data-testid="notes-match" className="flex min-w-0 items-start gap-1.5 text-tiny text-soft">
      <span className="mt-0.5 shrink-0 text-faint">{icon}</span>
      <Covered covered={covered} className="line-clamp-2 min-w-0">
        {quoted ? <>“{pieces}”</> : pieces}
      </Covered>
    </span>
  );
}
