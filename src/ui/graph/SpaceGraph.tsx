/**
 * The Space graph: the Space's ideas as nodes in clusters (one per area),
 * builds-on and bridges as links, a search, a filter by area, and the
 * inspector for the selected idea. Selection is the route's (`route.idea`),
 * so a search result that opens an idea lands here with it selected, and the
 * Back of a person's mind (the sidebar) and the graph agree.
 */
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { IdeaId, SpaceView } from "../../core";
import { TextInput } from "../components/Controls";
import { cx } from "../components/cx";
import { colourVar } from "../style/SpaceTile";
import { GraphCanvas } from "./GraphCanvas";
import { Inspector } from "./Inspector";
import { dimmedIdeas, layoutOf, searchIdeas, signatureOf, spaceGraph } from "./spaceGraph";

export function SpaceGraph({ view, selected, onSelect, onOpenArea }: { view: SpaceView; selected: IdeaId | null; onSelect(id: IdeaId | null): void; onOpenArea(area: string): void }) {
  const { state } = view;
  const model = useMemo(() => spaceGraph(state, view.bridges), [state, view.bridges]);
  // Laid out again only when the structure changes: a read that changes nothing a picture shows (a bridge kept, a rename, a key point, the window gaining the focus) must not move the camera.
  const signature = signatureOf(model);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => layoutOf(model, state.id), [signature, state.id]);
  const order = useMemo(() => model.nodes.map((n) => n.id), [model]);
  const [query, setQuery] = useState("");
  const [areas, setAreas] = useState<ReadonlySet<string>>(new Set());
  const [centre, setCentre] = useState<{ id: string; n: number } | null>(null);
  const clicked = useRef(false);

  const matches = useMemo(() => searchIdeas(model, query), [model, query]);
  const searching = query.trim() !== "";
  const dimmed = useMemo(() => dimmedIdeas(model, areas, matches, searching), [model, areas, matches, searching]);
  const titles = useMemo(() => new Map(model.nodes.map((n) => [n.id, n.title])), [model]);
  const areaTitles = useMemo(() => new Map(model.groups.map((g) => [g.id, g.title])), [model]);

  // A selection that came from outside the picture (a search result, the inspector's links) brings that idea to the middle.
  useEffect(() => {
    if (selected && !clicked.current) setCentre((c) => ({ id: selected, n: (c?.n ?? 0) + 1 }));
    clicked.current = false;
  }, [selected]);

  const toggle = (id: string) => setAreas((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const colour = colourVar(state.colour);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2 top-2 size-4 text-faint" />
            <TextInput
              aria-label="Search the graph"
              placeholder="Search ideas"
              className="pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                const first = [...matches][0];
                if (e.key === "Enter" && first) {
                  e.preventDefault();
                  onSelect(first as IdeaId);
                } else if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
            />
          </div>
          {searching && (
            <span role="status" data-testid="search-count" className="text-sm text-soft">
              {matches.size === 0 ? "No idea matches" : `${matches.size} ${matches.size === 1 ? "idea matches" : "ideas match"}`}
            </span>
          )}
          <div role="group" aria-label="Filter by area" className="flex flex-wrap gap-1">
            {model.groups.map((g) => (
              <button
                key={g.id}
                type="button"
                data-filter={g.id}
                aria-pressed={areas.has(g.id)}
                onClick={() => toggle(g.id)}
                className={cx("rounded-chip border px-2 py-0.5 text-xs", areas.has(g.id) ? "border-sage bg-selected text-ink" : "border-line text-soft hover:bg-hover")}
              >
                {g.title}
              </button>
            ))}
            {areas.size > 0 && (
              <button type="button" className="px-2 py-0.5 text-xs text-sage-ink hover:underline" onClick={() => setAreas(new Set())}>
                All areas
              </button>
            )}
          </div>
        </div>
        <p className="mb-1.5 text-xs text-faint">An arrow leads from an idea to one that builds on it. A dashed stub is a bridge to another Space.</p>
        <div className="rounded-panel border border-line bg-panel">
          {model.nodes.length === 0 && <p className="px-4 pt-4 text-sm text-soft">No ideas yet. Open an area to draft its ideas.</p>}
          <GraphCanvas
            className="h-[36rem]"
            label={`Graph of ${state.title}`}
            layout={layout}
            colourOf={() => colour}
            groupLabel={(id) => areaTitles.get(id) ?? ""}
            nodeLabel={(id) => titles.get(id) ?? ""}
            dimmed={dimmed}
            matches={searching ? matches : undefined}
            selected={selected}
            stubs={model.stubs}
            order={order}
            choose="nodes"
            centre={centre}
            onChoose={(id) => {
              clicked.current = id !== selected;
              onSelect(id as IdeaId | null);
            }}
          />
        </div>
      </div>
      <Inspector view={view} idea={selected} onSelect={(id) => onSelect(id)} onOpenArea={onOpenArea} />
    </div>
  );
}
