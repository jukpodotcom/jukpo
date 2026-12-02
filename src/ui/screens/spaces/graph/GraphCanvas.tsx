/**
 * The picture of a graph: clusters, links and ideas as SVG, with a camera
 * (wheel to zoom, drag to pan, buttons and keys as well). It draws a
 * `GraphModel` (graphModel.ts), laid out to rest (layout.ts), and knows
 * nothing of Spaces: its caller says how the picture is used (`CanvasMode`: a
 * preview, a banner whose clusters are chosen, or a full graph with what is
 * selected and the toolbar's `CanvasTools`), and hears what was chosen.
 *
 * Hides: laying the graph out; what a mode implies (what is named, chosen and
 * walked by the keyboard, whether the stubs, the legend, the wheel and the pan
 * are there, how close the camera is fitted); how the camera moves (a caller
 * never drives it: a full graph with a memory has it put back and hears where
 * it goes, and an idea selected from outside the picture brought to the
 * middle); turning a drag into a pan and a click into a selection; which
 * labels are shown (the selected and found ideas, and one hovered or
 * focused); and the keyboard: the ideas are one tab stop (the arrows move
 * through them in the graph's order, Enter or Space chooses), and the camera
 * has its buttons (`GraphControls`, which the toolbar draws, driving the
 * `camera` of its `CanvasTools`), and `+`, `-` and `0` while the picture has
 * the focus.
 *
 * What a caller may rely on: the camera is fitted once for each structure
 * (`signatureOf`: its groups, ideas and links), and kept (zoom and pan) while
 * a graph of the same structure is given again (a rename, a standing changed),
 * so a read that changes nothing of its shape never loses it.
 */
import * as Popover from "@radix-ui/react-popover";
import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Camera, KeptCamera } from "../../../../core";
import { Button } from "../../../components/Button";
import { cx } from "../../../components/cx";
import { NODE_RADIUS, type Layout } from "./layout";
import { signatureOf, useLayout, type GraphModel } from "./graphModel";
import { MarkAt, standingWord, type Standing } from "../../../components/Standing";
import { LEVEL_WORDS, WORTH_REVISITING } from "../../../app/words";

const NEW: Standing = { level: "new", worth: false, next: false };

/**
 * What a toolbar does to a picture (`useGraphToolbar`): the ideas it leaves faint and those it finds (none while
 * nothing is searched), and the camera its buttons drive.
 */
export interface CanvasTools {
  readonly dimmed: ReadonlySet<string>;
  readonly matches: ReadonlySet<string> | undefined;
  readonly camera: RefObject<CanvasControls | null>;
}

/**
 * How the picture is used, which says what is named, chosen and walked by the keyboard, and how far the camera moves.
 * `preview` and `groups` are small pictures in a banner: no names under the marks, no wheel, pan or legend, the camera
 * fitted
 * close. `ideas` is a full graph.
 */
export type CanvasMode =
  /** Nothing is chosen: the action is beside it (a Space's banner). */
  | { readonly kind: "preview" }
  /** A cluster is chosen, by click or by key; an idea is too small to aim at (Home's banner). */
  | { readonly kind: "groups"; choose(group: string): void }
  /**
   * The ideas are chosen, named (the selected and found ones; one hovered or focused names itself) and walked by the
   * arrow
   * keys, through the toolbar's finder, filter and camera (`tools`), with the stubs out to other Spaces.
   */
  | {
      readonly kind: "ideas";
      readonly selected: string | null;
      /** An idea, or null for a click on the background. */
      choose(idea: string | null): void;
      readonly tools: CanvasTools;
      /**
       * A graph the learner comes back to (a Space's): the camera left on it, put back only on a graph of the same
       * structure, and where each one is kept as it moves. An idea selected from outside the picture (the finder, the
       * inspector, a search result) is then brought to the middle, unless the camera was just put back.
       */
      readonly memory?: { readonly camera: KeptCamera | null; keep(camera: KeptCamera): void };
    };

export interface CanvasProps {
  /**
   * What is drawn: the groups, ideas, links and stubs, what each is called, how each idea stands and each group is
   * coloured.
   */
  graph: GraphModel;
  mode: CanvasMode;
  /** How much wider than tall the picture is laid out (its box's shape). */
  aspect?: number;
}

export interface CanvasControls {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
}

/** − + Fit: the camera's buttons, for a page's title bar. */
export function GraphControls({ controls }: { controls: RefObject<CanvasControls | null> }) {
  return (
    <>
      <Button variant="secondary" aria-label="Zoom out" onClick={() => controls.current?.zoomOut()}>
        −
      </Button>
      <Button variant="secondary" aria-label="Zoom in" onClick={() => controls.current?.zoomIn()}>
        +
      </Button>
      <Button variant="secondary" aria-label="Fit to the window" onClick={() => controls.current?.fit()}>
        Fit
      </Button>
    </>
  );
}

const MIN_K = 0.15;
const MAX_K = 3;
const FIT_K = 3;
const clamp = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const PAN_BY_KEY: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [48, 0],
  ArrowRight: [-48, 0],
  ArrowUp: [0, 48],
  ArrowDown: [0, -48],
};

export function GraphCanvas({ graph, mode, aspect }: CanvasProps) {
  const ideas = mode.kind === "ideas" ? mode : null;
  const compact = ideas === null;
  const choose = ideas ? "nodes" : mode.kind === "groups" ? "groups" : "none";
  const selected = ideas?.selected ?? null;
  const dimmed = ideas?.tools.dimmed;
  const matches = ideas?.tools.matches;
  const memory = ideas?.memory;
  const layout = useLayout(graph, aspect);
  const signature = useMemo(() => signatureOf(graph), [graph]);
  const groups = useMemo(() => new Map(graph.groups.map((g) => [g.id, g])), [graph]);
  const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const colourOf = (group: string) => groups.get(group)?.colour ?? null;
  const groupLabel = (group: string) => groups.get(group)?.title ?? "";
  const nodeLabel = (node: string) => nodes.get(node)?.title ?? "";
  // The arrows walk the ideas in the graph's order.
  const stubs = choose === "nodes" ? graph.stubs : [];
  const order = graph.nodes.map((n) => n.id);
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Taken as the picture opens: a camera kept on another structure (an area opened since, say) is not put back.
  const [restored] = useState(() => (memory?.camera?.layout === signature ? memory.camera.at : null));
  const [camera, setCamera] = useState<Camera>(restored ?? { x: 0, y: 0, k: 1 });
  const restoring = useRef(false);
  useLayoutEffect(() => {
    restoring.current = restored != null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const told = useRef<((at: Camera) => void) | undefined>(undefined);
  useEffect(() => {
    told.current = memory ? (at) => memory.keep({ at, layout: signature }) : undefined;
  });
  useEffect(() => told.current?.(camera), [camera]);
  const [hover, setHover] = useState<string | null>(null);
  const [roving, setRoving] = useState<string | null>(null);
  const fitted = useRef<Layout | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (size.width === 0 || size.height === 0) return;
    const { bounds } = layout;
    const pad = compact ? 16 : 72; // room for a cluster's name under it, clear of the pane's foot
    const k = clamp(
      Math.min(
        (size.width - pad * 2) / bounds.width,
        (size.height - pad * 2) / bounds.height,
        compact || choose === "groups" ? MAX_K : FIT_K,
      ),
    );
    setCamera({
      k,
      x: size.width / 2 - (bounds.x + bounds.width / 2) * k,
      y: size.height / 2 - (bounds.y + bounds.height / 2) * k,
    });
  }, [layout, size.width, size.height, compact, choose]);

  // Fitted when the picture first has a size and whenever it is a different layout; never when only the window is
  // resized or the same layout is given again, which would undo the learner's zoom and pan.
  useLayoutEffect(() => {
    if (fitted.current === layout || size.width === 0) return;
    fitted.current = layout;
    if (restoring.current) restoring.current = false;
    else fit();
  }, [layout, size.width, fit]);

  // The picture narrows when the inspector opens and widens when it closes: the view keeps its centre, and a chosen
  // idea that would be left under the panel (or off the edge) is brought into view, so what was just clicked is never
  // covered.
  const last = useRef(size);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = size;
    if (size.width === 0 || size.height === 0) return;
    setCamera((c) => {
      const moved =
        before.width > 0 && before.height > 0
          ? { ...c, x: c.x + (size.width - before.width) / 2, y: c.y + (size.height - before.height) / 2 }
          : c;
      const node = selected ? layout.nodes.find((n) => n.id === selected) : undefined;
      if (!node) return moved;
      const x = node.x * moved.k + moved.x;
      const y = node.y * moved.k + moved.y;
      const margin = 48;
      const inside = x >= margin && x <= size.width - margin && y >= margin && y <= size.height - margin;
      return inside ? moved : { ...moved, x: size.width / 2 - node.x * moved.k, y: size.height / 2 - node.y * moved.k };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height]);

  const zoomAt = useCallback((factor: number, at: { x: number; y: number }) => {
    setCamera((c) => {
      const k = clamp(c.k * factor);
      return { k, x: at.x - ((at.x - c.x) * k) / c.k, y: at.y - ((at.y - c.y) * k) / c.k };
    });
  }, []);

  useImperativeHandle(
    ideas?.tools.camera,
    () => ({
      zoomIn: () => zoomAt(1.25, { x: size.width / 2, y: size.height / 2 }),
      zoomOut: () => zoomAt(0.8, { x: size.width / 2, y: size.height / 2 }),
      fit,
    }),
    [zoomAt, fit, size.width, size.height],
  );

  // A wheel must not scroll the page: React's handler is passive, so it is attached here.
  useEffect(() => {
    const el = box.current;
    if (!el || compact) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, compact]);

  // A selection that came from outside the picture brings that idea to the middle, in a picture with a memory; one made
  // here
  // (`clicked`) is already in view, and a camera put back where it was is not moved to the chosen idea the first time.
  const follows = memory !== undefined;
  const [centre, setCentre] = useState<{ id: string; n: number } | null>(null);
  const clicked = useRef(false);
  const keepCamera = useRef(restored !== null);
  useEffect(() => {
    if (follows && selected && !clicked.current && !keepCamera.current)
      setCentre((c) => ({ id: selected, n: (c?.n ?? 0) + 1 }));
    clicked.current = false;
    keepCamera.current = false;
  }, [selected, follows]);
  const chooseIdea = (id: string | null) => {
    if (!ideas) return;
    clicked.current = id !== ideas.selected;
    ideas.choose(id);
  };
  const chooseGroup = (group: string) => {
    if (mode.kind === "groups") mode.choose(group);
  };

  // Only a new request centres (a resize or a new layout must not pull the picture back); state adjusted while
  // rendering, as React advises.
  const [centred, setCentred] = useState(0);
  if (centre && centre.n !== centred && size.width > 0) {
    setCentred(centre.n);
    const node = layout.nodes.find((n) => n.id === centre.id);
    if (node)
      setCamera((c) => ({
        k: Math.max(c.k, 1),
        x: size.width / 2 - node.x * Math.max(c.k, 1),
        y: size.height / 2 - node.y * Math.max(c.k, 1),
      }));
  }

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (compact || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    d.x = e.clientX;
    d.y = e.clientY;
    setCamera((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
  };
  const onPointerUp = () => {
    const moved = drag.current?.moved;
    drag.current = null;
    // A click on the background (not the end of a pan) chooses nothing.
    if (moved === false) chooseIdea(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const centreOf = { x: size.width / 2, y: size.height / 2 };
    const pan = e.target === e.currentTarget ? PAN_BY_KEY[e.key] : undefined;
    if (pan) setCamera((c) => ({ ...c, x: c.x + pan[0], y: c.y + pan[1] }));
    else if (e.key === "+" || e.key === "=") zoomAt(1.25, centreOf);
    else if (e.key === "-") zoomAt(0.8, centreOf);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  };

  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  // A mark is drawn at a size that follows the zoom but stays between a floor and a ceiling on screen (compact: 6-10 px
  // across the radius), so a far view still shows rings and a near one does not balloon.
  const [lo, hi] = compact ? [5, 10] : [11, 20];
  const markR = Math.min(hi, Math.max(lo, (NODE_RADIUS + 2) * camera.k)) / camera.k;
  const px = (n: number) => n / camera.k;

  // Which ideas are named: only the chosen ones (selected or matching a search); a hovered or focused idea names
  // itself. The areas' names are the picture's own labels.
  const labelled = useMemo(() => {
    const shown = new Set<string>();
    if (compact) return shown;
    for (const n of layout.nodes) if (n.id === selected || matches?.has(n.id)) shown.add(n.id);
    return shown;
  }, [layout, selected, matches, compact]);

  // The one tab stop among the ideas: the one last focused, else the selected one, else the first that is not faint.
  const walk = order.filter((id) => byId.has(id) && !dimmed?.has(id));
  const stop = roving && walk.includes(roving) ? roving : selected && walk.includes(selected) ? selected : walk[0];
  const move = (from: string, by: number | "first" | "last") => {
    const at = walk.indexOf(from);
    const next =
      by === "first"
        ? walk[0]
        : by === "last"
          ? walk[walk.length - 1]
          : walk[Math.min(walk.length - 1, Math.max(0, at + by))];
    if (!next) return;
    setRoving(next);
    svg.current?.querySelector<SVGElement>(`[data-idea="${CSS.escape(next)}"]`)?.focus();
  };

  return (
    <div ref={box} className="relative h-full overflow-hidden">
      <svg
        ref={svg}
        role="group"
        aria-label={graph.name}
        data-graph=""
        data-zoom={camera.k.toFixed(2)}
        width={size.width}
        height={size.height}
        className={cx("block touch-none select-none outline-none", !compact && "cursor-grab active:cursor-grabbing")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.k})`}>
          {layout.groups.map((g) => {
            const colour = colourOf(g.id);
            const caption = groupLabel(g.id);
            const body = (
              <>
                {/* The keyboard's ring for a cluster that can be chosen: the outline of the cluster,
                   drawn only on focus. */}
                {choose === "groups" && (
                  <circle
                    cx={g.x}
                    cy={g.y}
                    r={g.r + px(6)}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={px(2)}
                    data-focus-ring=""
                  />
                )}
                {/* An area's name (or a Space's, in its colour at 60%) sits under its cluster. */}
                {!compact && (
                  <text
                    x={g.x}
                    y={g.y + g.r + px(16)}
                    textAnchor="middle"
                    fontSize={px(11)}
                    fill={colour ?? "var(--faint)"}
                    fillOpacity={colour ? 0.6 : 1}
                    className="pointer-events-none"
                  >
                    {caption}
                  </text>
                )}
              </>
            );
            return choose === "groups" ? (
              <g
                key={g.id}
                data-group={g.id}
                role="button"
                tabIndex={0}
                aria-label={groupLabel(g.id)}
                className={cx(
                  "cursor-pointer outline-none",
                  "focus-visible:[&>[data-focus-ring]]:stroke-[var(--focus)]",
                  "focus-visible:[&>text]:fill-[var(--ink)]",
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  chooseGroup(g.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    chooseGroup(g.id);
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {body}
              </g>
            ) : (
              <g key={g.id} data-group={g.id}>
                {body}
              </g>
            );
          })}
          {layout.links.map((l) => {
            const a = byId.get(l.source);
            const b = byId.get(l.target);
            if (!a || !b) return null;
            const touching = selected !== null && (l.source === selected || l.target === selected);
            const faint = (dimmed?.has(l.source) || dimmed?.has(l.target)) && !touching;
            // From the idea built on (target) to the one that builds on it (source), ending at the edge of the dot so
            // the arrow head is seen.
            const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
            const ux = (a.x - b.x) / len;
            const uy = (a.y - b.y) / len;
            const common = {
              "data-link": l.kind,
              "data-ends": `${l.source} ${l.target}`,
              stroke: "var(--soft)",
              strokeWidth: px(compact ? 0.8 : 1),
              opacity: faint ? 0.08 : touching ? 0.9 : 0.5,
              fill: "none",
            } as const;
            if (l.kind === "bridge") {
              // A bridge between Spaces arcs and is dashed; a builds-on is a straight hairline.
              const mx = (a.x + b.x) / 2 - uy * len * 0.22;
              const my = (a.y + b.y) / 2 + ux * len * 0.22;
              return (
                <path
                  key={`${l.kind}:${l.source}:${l.target}`}
                  {...common}
                  d={`M${b.x},${b.y} Q${mx},${my} ${a.x},${a.y}`}
                  strokeDasharray={`${px(2)} ${px(3)}`}
                />
              );
            }
            return (
              <line
                key={`${l.kind}:${l.source}:${l.target}`}
                {...common}
                x1={b.x + ux * (NODE_RADIUS + 1)}
                y1={b.y + uy * (NODE_RADIUS + 1)}
                x2={a.x - ux * (NODE_RADIUS + 1)}
                y2={a.y - uy * (NODE_RADIUS + 1)}
              />
            );
          })}
          {stubs.map((st) => {
            const node = byId.get(st.idea);
            const group = node && layout.groups.find((g) => g.id === node.group);
            if (!node || !group) return null;
            // Out of the cluster, away from its middle.
            const dx = node.x - group.x;
            const dy = node.y - group.y;
            const len = Math.hypot(dx, dy);
            const ux = len < 1 ? 0 : dx / len;
            const uy = len < 1 ? -1 : dy / len;
            const x1 = node.x + ux * (NODE_RADIUS + 1);
            const y1 = node.y + uy * (NODE_RADIUS + 1);
            const x2 = node.x + ux * (NODE_RADIUS + 34);
            const y2 = node.y + uy * (NODE_RADIUS + 34);
            const faint = dimmed?.has(st.idea);
            // A faded idea cannot be chosen, by its dot or by its stub.
            return (
              <g
                key={st.id}
                data-stub={st.id}
                data-of={st.idea}
                data-to={st.label}
                opacity={faint ? 0.1 : 1}
                className={faint ? "pointer-events-none" : "cursor-pointer"}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => chooseIdea(st.idea)}
              >
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="var(--peach)"
                  strokeWidth={1.4}
                  strokeDasharray={st.state === "kept" ? undefined : "5 3"}
                />
                <circle cx={x2} cy={y2} r={3} fill="var(--peach)" />
                <text
                  x={x2 + ux * 6}
                  y={y2 + uy * 6 + 4}
                  textAnchor={ux > 0.3 ? "start" : ux < -0.3 ? "end" : "middle"}
                  fontSize={11}
                  fill="var(--soft)"
                  stroke="var(--canvas)"
                  strokeWidth={3}
                  paintOrder="stroke"
                  className="pointer-events-none"
                >
                  {`→ ${st.label.length > 22 ? `${st.label.slice(0, 21)}…` : st.label}`}
                </text>
              </g>
            );
          })}
          {layout.nodes.map((n) => {
            const colour = colourOf(n.group);
            const isSelected = selected === n.id;
            const isMatch = matches?.has(n.id) ?? false;
            const isDim = dimmed?.has(n.id) ?? false;
            const text = nodeLabel(n.id);
            const showLabel = labelled.has(n.id) || hover === n.id;
            const body = (
              <>
                {/* A target larger than the dot, so an idea is easy to aim at (and the label's gap is
                   not a hole in it). */}
                {!compact && <circle cx={n.x} cy={n.y} r={NODE_RADIUS + 9} fill="transparent" />}
                <MarkAt
                  x={n.x}
                  y={n.y}
                  scale={camera.k}
                  r={markR}
                  standing={nodes.get(n.id)?.standing ?? NEW}
                  ring={isSelected ? "selected" : isMatch ? "match" : undefined}
                  centre={colour ?? undefined}
                />
                {showLabel && !compact && (
                  <text
                    x={n.x}
                    y={n.y + markR + px(14)}
                    textAnchor="middle"
                    fontSize={px(11)}
                    fill="var(--ink)"
                    stroke="var(--canvas)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    className="pointer-events-none"
                  >
                    {text.length > 26 ? `${text.slice(0, 25)}…` : text}
                  </text>
                )}
              </>
            );
            return choose === "nodes" ? (
              <g
                key={n.id}
                data-idea={n.id}
                data-selected={isSelected || undefined}
                data-match={isMatch || undefined}
                role="button"
                tabIndex={n.id === stop ? 0 : -1}
                aria-pressed={isSelected}
                aria-label={text}
                opacity={isDim ? 0.14 : 1}
                className={cx(
                  "outline-none focus-visible:[&>circle:first-of-type]:stroke-[var(--focus)]",
                  "focus-visible:[&>circle:first-of-type]:stroke-2",
                  isDim ? "pointer-events-none" : "cursor-pointer",
                )}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => chooseIdea(n.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    chooseIdea(n.id);
                  } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                    e.preventDefault();
                    move(n.id, 1);
                  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                    e.preventDefault();
                    move(n.id, -1);
                  } else if (e.key === "Home") {
                    e.preventDefault();
                    move(n.id, "first");
                  } else if (e.key === "End") {
                    e.preventDefault();
                    move(n.id, "last");
                  }
                }}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => {
                  setHover(n.id);
                  setRoving(n.id);
                }}
                onBlur={() => setHover(null)}
              >
                {body}
              </g>
            ) : (
              <g key={n.id} data-idea={n.id} aria-hidden="true">
                {body}
              </g>
            );
          })}
        </g>
      </svg>
      {!compact && (
        <>
          <Legend />
        </>
      )}
    </div>
  );
}

/**
 * "Legend ▸": what a mark's ring says, one mark per standing. It sits above the pane's foot (the blurred band the
 * activity pill floats in), never under it.
 */
function Legend() {
  const rows: Standing[] = [
    { level: "mastered", worth: false, next: false },
    { level: "holding", worth: false, next: false },
    { level: "learned", worth: false, next: false },
    { level: "learning", worth: false, next: false },
    { level: "holding", worth: true, next: false },
    { level: "new", worth: false, next: true },
    NEW,
  ];
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="secondary" className="absolute bottom-14 left-3 bg-card">
          Legend ▸
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          className="z-50 w-56 rounded-menu border border-line bg-page p-2 text-small shadow-float"
        >
          {rows.map((r) => (
            <div key={`${r.level}${r.worth}${r.next}`} className="flex h-6 items-center gap-2">
              <svg aria-hidden width={18} height={18} viewBox="0 0 32 32">
                <MarkAt x={16} y={16} r={11} standing={r} />
              </svg>
              {r.worth ? `${LEVEL_WORDS[r.level]} · ${WORTH_REVISITING.toLowerCase()}` : standingWord(r)}
            </div>
          ))}
          <div className="mt-1 border-t border-line pt-1.5 text-tiny text-faint">
            A dashed line is a bridge to another Space.
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
