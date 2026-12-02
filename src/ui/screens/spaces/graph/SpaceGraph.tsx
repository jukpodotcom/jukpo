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
import { useMemo } from "react";
import { createPortal } from "react-dom";
import type { AreaView, IdeaId, KeptCamera, SpaceView } from "../../../../core";
import { isIdOf } from "../../../ids";
import { GraphCanvas } from "./GraphCanvas";
import { useGraphToolbar } from "./GraphToolbar";
import { Inspector } from "./Inspector";
import { spaceGraph } from "./graphModel";

/**
 * `tools` is where the finder and the area filter go (the title bar's right side); they are drawn there, from here,
 * because
 * the graph owns what they filter. `kept` is the camera the graph was left with, put back only on the picture it was
 * set on
 * (an area opened since, say, is a new picture, fitted afresh); `onCamera` is told each one as it moves.
 */
export function SpaceGraph({
  view,
  selected,
  onSelect,
  onOpenArea,
  tools,
  kept,
  onCamera,
}: {
  kept: KeptCamera | null;
  onCamera(camera: KeptCamera): void;
  view: SpaceView;
  selected: IdeaId | null;
  onSelect(id: IdeaId | null): void;
  onOpenArea(area: AreaView["id"], idea: IdeaId): void;
  tools: HTMLElement | null;
}) {
  const { state, learning } = view;
  const model = useMemo(() => spaceGraph({ state, learning, bridges: view.bridges }), [state, learning, view.bridges]);
  const toolbar = useGraphToolbar({
    model,
    plural: "Areas",
    singular: "area",
    onPick: (id) => {
      if (isIdOf("i", id)) onSelect(id);
    },
  });

  return (
    <div className="flex h-full min-h-0">
      {tools && createPortal(toolbar.bar, tools)}
      <div className="relative min-w-0 flex-1 bg-canvas">
        <div className="h-full">
          {model.nodes.length === 0 && (
            <p className="absolute inset-x-0 top-1/3 text-center text-body text-faint">
              No ideas yet. Open an area to draft its ideas.
            </p>
          )}
          <GraphCanvas
            graph={model}
            mode={{
              kind: "ideas",
              selected,
              choose: (id) => onSelect(isIdOf("i", id) ? id : null),
              tools: toolbar.tools,
              memory: { camera: kept, keep: onCamera },
            }}
          />
        </div>
      </div>
      <Inspector
        view={view}
        idea={selected}
        onSelect={(id) => onSelect(id)}
        onClose={() => onSelect(null)}
        onOpenArea={onOpenArea}
      />
    </div>
  );
}
