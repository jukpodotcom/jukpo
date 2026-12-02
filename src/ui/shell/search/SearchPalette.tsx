/**
 * Search (Ctrl/Cmd+K and the sidebar's button): a 720 px palette over the window. What is findable, how it ranks and
 * how a line is drawn are the core's (search.ts); this draws the results, walks them with Up and Down, and Enter opens.
 * The field is a combobox over the list: it keeps the focus and names the active result with `aria-activedescendant`.
 * The pointer makes a result active only when it moves: a list that opens, grows or scrolls under a resting pointer
 * (Chromium tells that as a move of zero) leaves the keyboard's choice alone.
 */
import { Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flatten, GROUPS, runs, search, type SearchGroup } from "../../../core";
import { PaletteDialog } from "../../components/Dialog";
import { Tab } from "../../components/Marks";
import { colourVar } from "../../style/SpaceTile";
import { cx } from "../../components/cx";
import { useSnapshot, useWorkspace } from "../../app/workspace";
import { useAsync } from "../../app/useAsync";

export function SearchPalette({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <PaletteDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description="Find a Space, an area, an idea or a note"
      className="w-[720px] max-w-[calc(100vw-2rem)]"
    >
      {/* Mounted only while open, so each opening starts with an empty search and fresh results. */}
      <Palette onDone={() => onOpenChange(false)} />
    </PaletteDialog>
  );
}

function Palette({ onDone }: { onDone(): void }) {
  const ws = useWorkspace();
  const { spaces, revision } = useSnapshot();
  // Read when the palette opens, so never older than the sidebar, and again if the record is read again while open.
  const [found] = useAsync(() => ws.pages.search(), [ws, revision]);
  const [noteItems] = useAsync(() => ws.pages.searchNotes(), [ws, revision]);
  const ready = found !== null;
  // An Enter pressed before they were read waits for them, and then opens the first result of the query as it is by
  // then.
  const enterWaiting = useRef(false);
  const items = useMemo(() => [...(found ?? []), ...(noteItems ?? [])], [found, noteItems]);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [tab, setTab] = useState<SearchGroup | null>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-option-${i}`;
  const list = useRef<HTMLDivElement>(null);

  const all = useMemo(() => search(items, query), [items, query]);
  const sections = useMemo(() => (tab ? all.filter((x) => x.group === tab) : all), [all, tab]);
  const hits = useMemo(() => flatten(sections), [sections]);
  const choose = (i: number) => {
    const hit = hits[i];
    if (!hit) return;
    ws.navigation.open(hit.item.target);
    onDone();
  };
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    if (at === 0) box.scrollTop = 0;
    else box.querySelector<HTMLElement>(`[id="${optionId(at)}"]`)?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, hits]);
  // Results are worked out on every render from what has been read; Enter acts on those, never on an older query's.
  useEffect(() => {
    if (!ready || !enterWaiting.current) return;
    enterWaiting.current = false;
    choose(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const tabs: (SearchGroup | null)[] = items.length === 0 ? [null] : [null, ...GROUPS];
  let index = 0;
  return (
    <>
      <div className="flex h-11.5 shrink-0 items-center gap-2.5 border-b border-line px-3">
        <Search className="size-[15px] shrink-0 text-faint" />
        <input
          autoFocus
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls={listId}
          aria-activedescendant={hits[at] ? optionId(at) : undefined}
          aria-autocomplete="list"
          aria-label="Search Spaces, areas and ideas"
          placeholder="Search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setAt((a) => (hits.length === 0 ? 0 : (a + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (ready) choose(at);
              else enterWaiting.current = true;
            } else if (e.key === "Tab") {
              e.preventDefault();
              const here = tabs.indexOf(tab);
              const next = tabs[(here + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length];
              if (next !== undefined) setTab(next);
              setAt(0);
            }
          }}
          className="h-full flex-1 bg-transparent text-title text-ink outline-none placeholder:text-faint"
        />
      </div>
      <div role="tablist" aria-label="Kinds of result" className="flex shrink-0 gap-1 border-b border-line px-3 py-1.5">
        {tabs.map((t) => (
          <Tab
            key={t ?? "all"}
            on={tab === t}
            onClick={() => {
              setTab(t);
              setAt(0);
            }}
            onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
          >
            {t ?? "All"}
          </Tab>
        ))}
      </div>
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label="Results"
        className="min-h-[60px] max-h-[340px] overflow-y-auto pb-1"
      >
        {sections.length === 0 && (
          <p className="px-4 py-3.5 text-body text-faint">{query.trim() ? "No results" : "Nothing to search yet"}</p>
        )}
        {sections.map((section) => (
          <div key={section.group} role="group" aria-label={section.group}>
            <div className="px-3 pb-[3px] pt-2 text-tiny font-medium text-faint">{section.group}</div>
            {section.hits.map((hit) => {
              const i = index++;
              return (
                <div
                  key={hit.item.key}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === at}
                  onMouseMove={(e) => (e.movementX !== 0 || e.movementY !== 0) && setAt(i)}
                  onClick={() => choose(i)}
                  className={cx(
                    "mx-1 flex cursor-default items-center gap-2 rounded-control px-2 text-body",
                    hit.snippet ? "min-h-10 py-1" : "h-7.5",
                    i === at && "bg-selected",
                  )}
                >
                  <span
                    aria-hidden
                    className="size-[7px] shrink-0 rounded-full"
                    style={{
                      background: colourVar(spaces.find((s) => s.id === hit.item.target.space)?.colour ?? null),
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {runs(hit.label).map((r, k) => (
                        <span
                          key={k}
                          className={cx(r.muted ? "text-faint" : "text-ink", r.bold && "font-semibold text-ink")}
                        >
                          {r.text}
                        </span>
                      ))}
                    </span>
                    {hit.snippet && (
                      // A due idea's note: found, but its words covered (blurred, and not read out) as All notes covers
                      // them.
                      <span
                        data-testid="note-snippet"
                        data-covered={hit.item.due || undefined}
                        aria-hidden={hit.item.due || undefined}
                        className={cx(
                          "block truncate text-small text-faint",
                          hit.item.due && "select-none blur-[3.5px]",
                        )}
                      >
                        {runs({ text: hit.snippet.text, muted: 0, bold: hit.snippet.bold }).map((r, k) => (
                          <span key={k} className={cx(r.bold && "font-semibold text-ink")}>
                            {r.text}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
            {section.more > 0 && <div className="px-4 py-1 text-tiny text-faint">{section.more} more</div>}
          </div>
        ))}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-3 border-t border-line px-3 text-tiny text-faint">
        <Hint k="↑↓" /> move <Hint k="Enter" /> open <Hint k="Tab" /> switch tab <Hint k="Esc" /> close
      </div>
    </>
  );
}

const Hint = ({ k }: { k: string }) => <span className="-mr-2 text-ink">{k}</span>;
