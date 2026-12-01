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
import { homeGraph } from "./graph/graphModel";
import { useWorkspace } from "../../app/workspace";
import { useHome, useSpaceView } from "../../app/useRead";

export type HomeData = NonNullable<ReturnType<typeof useHome>>;

/** The picture of every Space. */
export function useHomeGraph(home: HomeData) {
  return useMemo(() => homeGraph(home), [home.spaces, home.bridges]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The full graph: every Space's ideas, a finder, a filter by Space, the camera, and the inspector for the idea chosen (its Space's own: bridges are kept or dismissed there). */
export function FullGraph({ home, onBack }: { home: HomeData; onBack(): void }) {
  const ws = useWorkspace();
  const model = useHomeGraph(home);
  const controls = useRef<CanvasControls>(null);
  const [selected, setSelected] = useState<IdeaId | null>(null);
  const space = (model.nodes.find((n) => n.id === selected)?.group ?? null) as SpaceId | null;
  const view = useSpaceView(space);
  const groups = useMemo(() => home.spaces.map(({ entry }) => ({ id: entry.id as string, title: entry.title })), [home.spaces]);
  const { bar, dimmed, matches } = useGraphToolbar({ model, groups, plural: "Spaces", singular: "Space", controls, onPick: (id) => setSelected(id as IdeaId) });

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
            controls={controls}
            graph={model}
            aspect={1.5}
            dimmed={dimmed}
            matches={matches}
            selected={selected}
            choose="nodes"
            onChoose={(id) => setSelected(id as IdeaId | null)}
          />
        </div>
        {view && space && selected && <Inspector view={view} idea={selected} onSelect={setSelected} onClose={() => setSelected(null)} onOpenArea={(area, idea) => ws.go({ page: "space", space, area, idea })} />}
      </div>
    </Frame>
  );
}

