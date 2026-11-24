/**
 * The graph/ folder is the picture of Spaces and ideas: the Space graph (this
 * module), what the layout takes (graphModel), the layout run to rest with a
 * seed so a Space always draws the same (layout.ts), the SVG canvas and its
 * camera (GraphCanvas), the inspector, the banner and the activity grid. An
 * idea's mark is the shared kit's (components/Standing).
 *
 * The Space graph: the Space's ideas as nodes in clusters (one per area),
 * builds-on and bridges as links, a search, a filter by area, and the
 * inspector for the selected idea. Selection is the route's (`route.idea`),
 * so a search result that opens an idea lands here with it selected, and the
 * Back of a person's mind (the sidebar) and the graph agree.
 */
import * as Popover from "@radix-ui/react-popover";
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AreaView, Camera, IdeaId, SpaceView } from "../../../../core";
import { Button } from "../../../components/Button";
import { TextInput } from "../../../components/Controls";
import { cx } from "../../../components/cx";
import { colourVar } from "../../../style/SpaceTile";
import { standingFor } from "../../../components/Standing";
import { GraphCanvas, GraphControls, type CanvasControls } from "./GraphCanvas";
import { Inspector } from "./Inspector";
import { dimmedIdeas, layoutOf, searchIdeas, signatureOf, spaceGraph } from "./graphModel";

/** `tools` is where the finder and the area filter go (the title bar's right side); they are drawn there, from here, because the graph owns what they filter. */
export function SpaceGraph({ view, selected, onSelect, onOpenArea, tools, camera, onCamera }: { camera: Camera | null; onCamera(camera: Camera): void; view: SpaceView; selected: IdeaId | null; onSelect(id: IdeaId | null): void; onOpenArea(area: AreaView["id"], idea: IdeaId): void; tools: HTMLElement | null }) {
  const { state, learning } = view;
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
  // A camera put back where it was is not moved to the chosen idea the first time.
  const keepCamera = useRef(camera !== null);
  const controls = useRef<CanvasControls>(null);

  const matches = useMemo(() => searchIdeas(model, query), [model, query]);
  const searching = query.trim() !== "";
  const dimmed = useMemo(() => dimmedIdeas(model, areas, matches, searching), [model, areas, matches, searching]);
  const titles = useMemo(() => new Map(model.nodes.map((n) => [n.id, n.title])), [model]);
  const areaTitles = useMemo(() => new Map(model.groups.map((g) => [g.id, g.title])), [model]);

  // A selection that came from outside the picture (a search result, the inspector's links) brings that idea to the middle.
  useEffect(() => {
    if (selected && !clicked.current && !keepCamera.current) setCentre((c) => ({ id: selected, n: (c?.n ?? 0) + 1 }));
    clicked.current = false;
    keepCamera.current = false;
  }, [selected]);

  const toggle = (id: string) => setAreas((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const colour = colourVar(state.colour);
  const standings = useMemo(() => new Map(state.areas.flatMap((a) => a.ideas.map((i) => [i.id as string, standingFor(learning, i.id)] as const))), [state.areas, learning]);

  const toolbar = (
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
              onSelect(first as IdeaId);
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
          <Button variant="secondary">Areas{areas.size > 0 ? ` · ${areas.size}` : ""} ▾</Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="end" sideOffset={6} className="z-50 flex w-56 flex-col gap-1 rounded-menu border border-line bg-page p-[3px] text-small shadow-float">
            <div role="group" aria-label="Filter by area" className="flex flex-col gap-0.5">
              {model.groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  data-filter={g.id}
                  aria-pressed={areas.has(g.id)}
                  onClick={() => toggle(g.id)}
                  className={cx("flex h-7 items-center gap-2 rounded-chip px-2 text-left hover:bg-hover", areas.has(g.id) && "bg-selected")}
                >
                  <span className="min-w-0 flex-1 truncate">{g.title}</span>
                  {areas.has(g.id) && <span aria-hidden>✓</span>}
                </button>
              ))}
            </div>
            {areas.size > 0 && (
              <button type="button" className="h-7 rounded-chip px-2 text-left text-sage-ink hover:underline" onClick={() => setAreas(new Set())}>
                All areas
              </button>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <GraphControls controls={controls} />
    </>
  );

  return (
    <div className="flex h-full min-h-0">
      {tools && createPortal(toolbar, tools)}
      <div className="relative min-w-0 flex-1 bg-canvas">
        <div className="h-full">
          {model.nodes.length === 0 && <p className="absolute inset-x-0 top-1/3 text-center text-body text-faint">No ideas yet. Open an area to draft its ideas.</p>}
          <GraphCanvas
            className="h-full"
            controls={controls}
            standingOf={(id) => standings.get(id) ?? standingFor(learning, id)}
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
            camera={camera}
            onCamera={onCamera}
            onChoose={(id) => {
              clicked.current = id !== selected;
              onSelect(id as IdeaId | null);
            }}
          />
        </div>
      </div>
      <Inspector view={view} idea={selected} onSelect={(id) => onSelect(id)} onClose={() => onSelect(null)} onOpenArea={onOpenArea} />
    </div>
  );
}
