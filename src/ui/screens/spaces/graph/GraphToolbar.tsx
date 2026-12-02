/**
 * A full graph's toolbar: the finder, its count of matches, the filter by
 * group (by Space on Home, by area in a Space) and the camera's buttons.
 *
 * Owns: what was typed and which groups are filtered, Enter choosing the first
 * match, Escape clearing the search, the words of the count, toggling and
 * resetting the filter (a group no longer in the graph is no longer chosen), which ideas that leaves dimmed or matched,
 * and
 * the camera its buttons drive. A host says what the groups are called and what choosing an idea does, and draws
 * `bar` where its title bar wants it and hands `tools` to its canvas.
 */
import * as Popover from "@radix-ui/react-popover";
import { Search } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../components/Button";
import { TextInput } from "../../../components/Controls";
import { cx } from "../../../components/cx";
import { GraphControls, type CanvasControls, type CanvasTools } from "./GraphCanvas";
import { dimmedIdeas, searchIdeas, type GraphModel } from "./graphModel";

export interface GraphToolbarOptions {
  /** The graph; the filter offers its groups, in order. */
  model: GraphModel;
  /** What a group is called: "Spaces" / "Space", "Areas" / "area". */
  plural: string;
  singular: string;
  /** Enter in the finder chooses the first match. */
  onPick(id: string): void;
}

export interface GraphToolbar {
  bar: ReactNode;
  /** For the canvas: what is dimmed and matched, and the camera the buttons drive. */
  tools: CanvasTools;
}

export function useGraphToolbar({ model, plural, singular, onPick }: GraphToolbarOptions): GraphToolbar {
  const { groups } = model;
  const camera = useRef<CanvasControls>(null);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  // Only groups still offered are chosen: one gone (a Space archived by a sync, say) leaves the filter as it would have
  // been without it, never a count for it or ideas dimmed by it (adjusting state while rendering, as React advises).
  if ([...chosen].some((id) => !groups.some((g) => g.id === id)))
    setChosen(new Set([...chosen].filter((id) => groups.some((g) => g.id === id))));
  const matches = useMemo(() => searchIdeas(model, query, chosen), [model, query, chosen]);
  const searching = query.trim() !== "";
  const dimmed = useMemo(() => dimmedIdeas(model, chosen, matches, searching), [model, chosen, matches, searching]);
  const toggle = (id: string) =>
    setChosen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const bar = (
    <>
      <div className="relative w-[232px]">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-faint" />
        <TextInput
          aria-label="Search the graph"
          placeholder="Find an idea"
          className="h-7 pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const first = [...matches][0];
            if (e.key === "Enter" && first) {
              e.preventDefault();
              onPick(first);
            } else if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
      </div>
      {searching && (
        <span role="status" data-testid="search-count" className="text-small text-soft">
          {matches.size === 0
            ? "No idea matches"
            : `${matches.size} ${matches.size === 1 ? "idea matches" : "ideas match"}`}
        </span>
      )}
      <Popover.Root>
        <Popover.Trigger asChild>
          <Button variant="secondary">
            {plural}
            {chosen.size > 0 ? ` · ${chosen.size}` : ""} ▾
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={6}
            className={cx(
              "z-50 flex w-56 flex-col gap-1 rounded-menu border border-line bg-page",
              "p-[3px] text-small shadow-float",
            )}
          >
            <div role="group" aria-label={`Filter by ${singular}`} className="flex flex-col gap-0.5">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  data-filter={g.id}
                  aria-pressed={chosen.has(g.id)}
                  onClick={() => toggle(g.id)}
                  className={cx(
                    "flex h-7 items-center gap-2 rounded-chip px-2 text-left hover:bg-hover",
                    chosen.has(g.id) && "bg-selected",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{g.title}</span>
                  {chosen.has(g.id) && <span aria-hidden>✓</span>}
                </button>
              ))}
            </div>
            {chosen.size > 0 && (
              <button
                type="button"
                className="h-7 rounded-chip px-2 text-left text-sage-ink hover:underline"
                onClick={() => setChosen(new Set())}
              >
                All {plural.toLowerCase()}
              </button>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <GraphControls controls={camera} />
    </>
  );

  return { bar, tools: { dimmed, matches: searching ? matches : undefined, camera } };
}
