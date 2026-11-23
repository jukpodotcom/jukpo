/**
 * Search (Ctrl/Cmd+K and the sidebar's button): a 720 px palette over the
 * window. What is findable, how it ranks and how a line is drawn (path before
 * the name, matched words bold, middle path parts shortened first) are the
 * core's (search.ts); this draws the results, walks them with Up and Down
 * (wrapping), and Enter opens.
 */
import { CornerDownLeft, Layers, LayoutList, Lightbulb, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { flatten, runs, search, type SearchGroup, type SearchItem } from "../../core";
import { Dialog } from "../components/Dialog";
import { cx } from "../components/cx";
import { useWorkspace } from "../workspace";

const ICONS: Record<SearchGroup, typeof Layers> = { Spaces: Layers, Areas: LayoutList, Ideas: Lightbulb };

export function SearchPalette({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Search" description="Find a Space, an area or an idea" hideTitle place="top" className="w-[720px] max-w-[calc(100vw-2rem)]">
      {/* The dialog's content is mounted only while it is open, so each opening starts with an empty search and fresh results. */}
      <Palette onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

function Palette({ onDone }: { onDone(): void }) {
  const ws = useWorkspace();
  const [items, setItems] = useState<SearchItem[]>([]);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);

  // What is findable is read when the palette opens, so it is never older than the sidebar.
  useEffect(() => {
    let current = true;
    void ws.searchIndex().then((found) => current && setItems(found));
    return () => {
      current = false;
    };
  }, [ws]);

  const sections = useMemo(() => search(items, query), [items, query]);
  const hits = useMemo(() => flatten(sections), [sections]);
  const choose = (i: number) => {
    const hit = hits[i];
    if (!hit) return;
    ws.open(hit.item.target);
    onDone();
  };

  let index = 0;
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-4">
        <Search className="size-4 text-faint" />
        <input
          autoFocus
          aria-label="Search Spaces, areas and ideas"
          placeholder="Search Spaces, areas and ideas"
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
              choose(at);
            }
          }}
          className="h-12 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-faint"
        />
      </div>
      <div role="listbox" aria-label="Results" className="max-h-[60vh] overflow-y-auto p-2">
        {sections.length === 0 && <p className="px-3 py-6 text-center text-sm text-faint">{query.trim() ? "Nothing matches." : "Nothing here yet."}</p>}
        {sections.map((section) => (
          <div key={section.group} role="group" aria-label={section.group} className="pb-1">
            <div className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-faint">{section.group}</div>
            {section.hits.map((hit) => {
              const i = index++;
              const Icon = ICONS[hit.item.group];
              return (
                <div
                  key={hit.item.key}
                  role="option"
                  aria-selected={i === at}
                  onMouseMove={() => setAt(i)}
                  onClick={() => choose(i)}
                  className={cx("flex cursor-default items-center gap-2.5 rounded-row px-3 py-2 text-sm", i === at && "bg-selected")}
                >
                  <Icon className="size-4 shrink-0 text-faint" />
                  <span className="min-w-0 flex-1 truncate">
                    {runs(hit.label).map((r, k) => (
                      <span key={k} className={cx(r.muted ? "text-faint" : "text-ink", r.bold && "font-semibold text-peach")}>
                        {r.text}
                      </span>
                    ))}
                  </span>
                  {i === at && <CornerDownLeft className="size-3.5 text-faint" />}
                </div>
              );
            })}
            {section.more > 0 && <div className="px-3 py-1 text-xs text-faint">{section.more} more</div>}
          </div>
        ))}
      </div>
    </>
  );
}
