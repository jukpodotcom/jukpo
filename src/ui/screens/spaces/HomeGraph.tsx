/**
 * Home's graph: the picture of every Space (`useHomeGraph`, which the banner on
 * Home draws small), and the full graph opened from it, with a finder, a filter
 * by Space, the camera and the inspector.
 */
import * as Popover from "@radix-ui/react-popover";
import { Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { IdeaId, SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { TextInput } from "../../components/Controls";
import { cx } from "../../components/cx";
import { Frame } from "../../components/Page";
import { GraphCanvas, GraphControls, type CanvasControls } from "./graph/GraphCanvas";
import { Inspector } from "./graph/Inspector";
import { dimmedIdeas, homeGraph, layoutOf, searchIdeas } from "./graph/graphModel";
import { standingFor, type Standing } from "../../components/Standing";
import { colourVar } from "../../style/SpaceTile";
import { useWorkspace } from "../../app/workspace";
import { useHome, useSpaceView } from "../../app/useRead";

export type HomeData = NonNullable<ReturnType<typeof useHome>>;

/** The picture of every Space (`model`, laid out as `layout`), each Space's entry, and how each idea stands. `aspect` is how much wider than tall it is shown. */
export function useHomeGraph(home: HomeData, aspect: number) {
  const model = useMemo(() => homeGraph(home), [home.spaces, home.bridges]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = useMemo(() => layoutOf(model, "home", aspect), [model, aspect]);
  const byId = useMemo(() => new Map(home.spaces.map((s) => [s.entry.id as string, s.entry])), [home.spaces]);
  const standings = useMemo(() => {
    const m = new Map<string, Standing>();
    for (const s of home.spaces) for (const a of s.state.areas) for (const i of a.ideas) m.set(i.id, standingFor(s.learning, i.id));
    return m;
  }, [home.spaces]);

  return { model, layout, byId, standings };
}

/** The full graph: every Space's ideas, a finder, a filter by Space, the camera, and the inspector for the idea chosen (its Space's own: bridges are kept or dismissed there). */
export function FullGraph({ home, onBack }: { home: HomeData; onBack(): void }) {
  const ws = useWorkspace();
  const { model, layout, byId, standings } = useHomeGraph(home, 1.5);
  const controls = useRef<CanvasControls>(null);
  const [query, setQuery] = useState("");
  const [spaces, setSpaces] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<IdeaId | null>(null);
  const space = (model.nodes.find((n) => n.id === selected)?.group ?? null) as SpaceId | null;
  const view = useSpaceView(space);

  const matches = useMemo(() => searchIdeas(model, query), [model, query]);
  const searching = query.trim() !== "";
  const dimmed = useMemo(() => dimmedIdeas(model, spaces, matches, searching), [model, spaces, matches, searching]);
  const titles = useMemo(() => new Map(model.nodes.map((n) => [n.id, n.title])), [model]);
  const order = useMemo(() => model.nodes.map((n) => n.id), [model]);
  const toggle = (id: string) => setSpaces((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <Frame
      title="Home"
      onTitle={onBack}
      after={
        <>
          <span aria-hidden className="text-faint">›</span>
          <span className="text-title font-semibold">Graph</span>
        </>
      }
      actions={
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
                  setSelected(first as IdeaId);
                } else if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
            />
          </div>
          {searching && (
            <span role="status" data-testid="search-count" className="text-small text-soft">
              {matches.size === 0 ? "No idea matches" : `${matches.size} ${matches.size === 1 ? "idea matches" : "ideas match"}`}
            </span>
          )}
          <Popover.Root>
            <Popover.Trigger asChild>
              <Button variant="secondary">Spaces{spaces.size > 0 ? ` · ${spaces.size}` : ""} ▾</Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={6} className="z-50 flex w-56 flex-col gap-1 rounded-menu border border-line bg-page p-[3px] text-small shadow-float">
                <div role="group" aria-label="Filter by Space" className="flex flex-col gap-0.5">
                  {home.spaces.map(({ entry }) => (
                    <button key={entry.id} type="button" data-filter={entry.id} aria-pressed={spaces.has(entry.id)} onClick={() => toggle(entry.id)} className={cx("flex h-7 items-center gap-2 rounded-chip px-2 text-left hover:bg-hover", spaces.has(entry.id) && "bg-selected")}>
                      <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                      {spaces.has(entry.id) && <span aria-hidden>✓</span>}
                    </button>
                  ))}
                </div>
                {spaces.size > 0 && (
                  <button type="button" className="h-7 rounded-chip px-2 text-left text-sage-ink hover:underline" onClick={() => setSpaces(new Set())}>
                    All spaces
                  </button>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <GraphControls controls={controls} />
        </>
      }
    >
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 bg-canvas">
          <GraphCanvas
            className="h-full"
            controls={controls}
            label="All your Spaces"
            layout={layout}
            standingOf={(id) => standings.get(id) ?? { level: "new", worth: false, next: false }}
            colourOf={(id) => colourVar(byId.get(id)?.colour ?? null)}
            groupLabel={(id) => byId.get(id)?.title ?? ""}
            nodeLabel={(id) => titles.get(id) ?? ""}
            dimmed={dimmed}
            matches={searching ? matches : undefined}
            selected={selected}
            order={order}
            choose="nodes"
            onChoose={(id) => setSelected(id as IdeaId | null)}
          />
        </div>
        {view && space && selected && <Inspector view={view} idea={selected} onSelect={setSelected} onClose={() => setSelected(null)} onOpenArea={(area, idea) => ws.go({ page: "space", space, area, idea })} />}
      </div>
    </Frame>
  );
}

