/**
 * Home's graph: the picture of every Space (`useHomeGraph`, which the banner on
 * Home draws small), and the full graph opened from it, with a finder, a filter
 * by Space, the camera and the inspector.
 */
import { useMemo, useRef, useState } from "react";
import type { IdeaId, SpaceId } from "../../../core";
import { Frame } from "../../components/Page";
import { GraphCanvas, type CanvasControls } from "./graph/GraphCanvas";
import { useGraphToolbar } from "./graph/GraphToolbar";
import { Inspector } from "./graph/Inspector";
import { homeGraph, layoutOf } from "./graph/graphModel";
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
  const [selected, setSelected] = useState<IdeaId | null>(null);
  const space = (model.nodes.find((n) => n.id === selected)?.group ?? null) as SpaceId | null;
  const view = useSpaceView(space);
  const groups = useMemo(() => home.spaces.map(({ entry }) => ({ id: entry.id as string, title: entry.title })), [home.spaces]);
  const { bar, dimmed, matches } = useGraphToolbar({ model, groups, plural: "Spaces", singular: "Space", controls, onPick: (id) => setSelected(id as IdeaId) });
  const titles = useMemo(() => new Map(model.nodes.map((n) => [n.id, n.title])), [model]);
  const order = useMemo(() => model.nodes.map((n) => n.id), [model]);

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
      actions={bar}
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
            matches={matches}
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

