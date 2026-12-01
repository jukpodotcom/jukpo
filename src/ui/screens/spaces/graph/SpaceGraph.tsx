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
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AreaView, IdeaId, KeptCamera, SpaceView } from "../../../../core";
import { GraphCanvas, type CanvasControls } from "./GraphCanvas";
import { useGraphToolbar } from "./GraphToolbar";
import { Inspector } from "./Inspector";
import { signatureOf, spaceGraph } from "./graphModel";

/**
 * `tools` is where the finder and the area filter go (the title bar's right side); they are drawn there, from here, because
 * the graph owns what they filter. `kept` is the camera the graph was left with, put back only on the picture it was set on
 * (an area opened since, say, is a new picture, fitted afresh); `onCamera` is told each one as it rests.
 */
export function SpaceGraph({ view, selected, onSelect, onOpenArea, tools, kept, onCamera }: { kept: KeptCamera | null; onCamera(camera: KeptCamera): void; view: SpaceView; selected: IdeaId | null; onSelect(id: IdeaId | null): void; onOpenArea(area: AreaView["id"], idea: IdeaId): void; tools: HTMLElement | null }) {
  const { state, learning } = view;
  const model = useMemo(() => spaceGraph({ state, learning, bridges: view.bridges }), [state, learning, view.bridges]);
  const signature = signatureOf(model);
  // Taken as the graph opens: the canvas reads it only then.
  const [camera] = useState(() => (kept?.layout === signature ? kept.at : null));
  const [centre, setCentre] = useState<{ id: string; n: number } | null>(null);
  const clicked = useRef(false);
  // A camera put back where it was is not moved to the chosen idea the first time.
  const keepCamera = useRef(camera !== null);
  const controls = useRef<CanvasControls>(null);

  const { bar, dimmed, matches } = useGraphToolbar({ model, groups: model.groups, plural: "Areas", singular: "area", controls, onPick: (id) => onSelect(id as IdeaId) });

  // A selection that came from outside the picture (a search result, the inspector's links) brings that idea to the middle.
  useEffect(() => {
    if (selected && !clicked.current && !keepCamera.current) setCentre((c) => ({ id: selected, n: (c?.n ?? 0) + 1 }));
    clicked.current = false;
    keepCamera.current = false;
  }, [selected]);

  return (
    <div className="flex h-full min-h-0">
      {tools && createPortal(bar, tools)}
      <div className="relative min-w-0 flex-1 bg-canvas">
        <div className="h-full">
          {model.nodes.length === 0 && <p className="absolute inset-x-0 top-1/3 text-center text-body text-faint">No ideas yet. Open an area to draft its ideas.</p>}
          <GraphCanvas
            controls={controls}
            graph={model}
            dimmed={dimmed}
            matches={matches}
            selected={selected}
            choose="nodes"
            centre={centre}
            camera={camera}
            onCamera={(at) => onCamera({ at, layout: signature })}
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
