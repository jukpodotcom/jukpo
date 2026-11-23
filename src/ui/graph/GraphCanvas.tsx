/**
 * The picture of a graph: clusters, links and ideas as SVG, with a camera
 * (wheel to zoom, drag to pan, buttons and keys as well). It draws a
 * `Layout` (layout.ts) and knows nothing of Spaces: its callers say what each
 * group and node is called and coloured, which are dimmed or matched, and
 * which is selected, and hear what was chosen.
 *
 * Hides: the camera (its state is this component's own; nothing outside needs
 * it), turning a drag into a pan and a click into a selection, which labels
 * are shown at which zoom, and the keyboard: every selectable thing is
 * reachable with Tab and chosen with Enter or Space; `+`, `-`, `0` and the
 * arrow keys work the camera while the picture has the focus.
 */
import { Maximize2, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { NODE_RADIUS, type Layout } from "./layout";

export interface CanvasProps {
  layout: Layout;
  /** The CSS colour of a group. */
  colourOf(group: string): string;
  groupLabel(group: string): string;
  /** Text of a node, for its label and its accessible name. */
  nodeLabel(node: string): string;
  /** Nodes drawn faint (filtered out or not matching a search). */
  dimmed?: ReadonlySet<string>;
  /** Nodes that match the search. */
  matches?: ReadonlySet<string>;
  selected?: string | null;
  /** Bridges to ideas in other Spaces: a short stub out of the idea, labelled with the other Space. */
  stubs?: readonly { id: string; idea: string; label: string; state: string }[];
  /** What can be chosen: the ideas, or only the groups (Home's picture, where an idea is too small to aim at). */
  choose: "nodes" | "groups";
  onChoose?(id: string | null): void;
  /** Centre on this node when `n` changes. */
  centre?: { id: string; n: number } | null;
  /** The accessible name of the picture. */
  label: string;
  /** Hide the controls and labels of a small picture (Home's). */
  compact?: boolean;
  className?: string;
}

interface Camera {
  x: number;
  y: number;
  k: number;
}

const MIN_K = 0.15;
const MAX_K = 3;
const clamp = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

export function GraphCanvas({ layout, colourOf, groupLabel, nodeLabel, dimmed, matches, selected, stubs, choose, onChoose, centre, label, compact, className }: CanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string | null>(null);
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
    const pad = compact ? 16 : 40;
    const k = clamp(Math.min((size.width - pad * 2) / bounds.width, (size.height - pad * 2) / bounds.height, 1.4));
    setCamera({ k, x: size.width / 2 - (bounds.x + bounds.width / 2) * k, y: size.height / 2 - (bounds.y + bounds.height / 2) * k });
  }, [layout, size.width, size.height, compact]);

  // Fitted when the picture first has a size and whenever it is a different layout; never when only the window is resized, which would undo the learner's pan.
  useLayoutEffect(() => {
    if (fitted.current === layout || size.width === 0) return;
    fitted.current = layout;
    fit();
  }, [layout, size.width, fit]);

  const zoomAt = useCallback((factor: number, at: { x: number; y: number }) => {
    setCamera((c) => {
      const k = clamp(c.k * factor);
      return { k, x: at.x - ((at.x - c.x) * k) / c.k, y: at.y - ((at.y - c.y) * k) / c.k };
    });
  }, []);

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

  // Only a new request centres (a resize or a new layout must not pull the picture back); state adjusted while rendering, as React advises.
  const [centred, setCentred] = useState(0);
  if (centre && centre.n !== centred && size.width > 0) {
    setCentred(centre.n);
    const node = layout.nodes.find((n) => n.id === centre.id);
    if (node) setCamera((c) => ({ k: Math.max(c.k, 1), x: size.width / 2 - node.x * Math.max(c.k, 1), y: size.height / 2 - node.y * Math.max(c.k, 1) }));
  }

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (compact || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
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
    if (moved === false) onChoose?.(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const centreOf = { x: size.width / 2, y: size.height / 2 };
    const step = 48;
    const pan = ({ ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, [number, number]>)[e.key];
    if (pan) setCamera((c) => ({ ...c, x: c.x + pan[0], y: c.y + pan[1] }));
    else if (e.key === "+" || e.key === "=") zoomAt(1.25, centreOf);
    else if (e.key === "-") zoomAt(0.8, centreOf);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  };

  const showLabels = !compact && (camera.k >= 0.7 || layout.nodes.length <= 40);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const nodeColour = (group: string) => colourOf(group);

  return (
    <div ref={box} className={cx("relative overflow-hidden", className)}>
      <svg
        role="group"
        aria-label={label}
        tabIndex={compact ? undefined : 0}
        data-graph=""
        data-zoom={camera.k.toFixed(2)}
        width={size.width}
        height={size.height}
        className={cx("block touch-none select-none outline-none focus-visible:outline-2", !compact && "cursor-grab active:cursor-grabbing")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.k})`}>
          {layout.groups.map((g) => {
            const colour = colourOf(g.id);
            const body = (
              <>
                <circle cx={g.x} cy={g.y} r={g.r} fill={`color-mix(in srgb, ${colour} 7%, transparent)`} stroke={colour} strokeOpacity={0.45} strokeDasharray="4 5" />
                <text x={g.x} y={g.y - g.r - 6} textAnchor="middle" fontSize={compact ? 12 : 13} fontWeight={600} fill="var(--ink-soft)" className="pointer-events-none">
                  {groupLabel(g.id)}
                </text>
              </>
            );
            return choose === "groups" ? (
              <g key={g.id} data-group={g.id} role="button" tabIndex={0} aria-label={groupLabel(g.id)} className="cursor-pointer outline-none focus-visible:[&>circle]:stroke-[var(--focus)]" onClick={(e) => { e.stopPropagation(); onChoose?.(g.id); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onChoose?.(g.id); } }} onPointerDown={(e) => e.stopPropagation()}>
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
            const touching = selected !== null && selected !== undefined && (l.source === selected || l.target === selected);
            const faint = (dimmed?.has(l.source) || dimmed?.has(l.target)) && !touching;
            return (
              <line
                key={`${l.kind}:${l.source}:${l.target}`}
                data-link={l.kind}
                data-ends={`${l.source} ${l.target}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={l.kind === "bridge" ? "var(--peach)" : "var(--ink-faint)"}
                strokeWidth={l.kind === "bridge" ? 2 : 1.25}
                strokeDasharray={l.kind === "bridge" ? "6 4" : undefined}
                opacity={faint ? 0.08 : touching ? 1 : l.kind === "bridge" ? 0.85 : 0.5}
              />
            );
          })}
          {(stubs ?? []).map((st) => {
            const node = byId.get(st.idea);
            const group = node && layout.groups.find((g) => g.id === node.group);
            if (!node || !group) return null;
            // Out of the cluster, away from its middle.
            const len = Math.hypot(node.x - group.x, node.y - group.y) || 1;
            const ux = len === 1 && node.x === group.x && node.y === group.y ? 0 : (node.x - group.x) / len;
            const uy = len === 1 && node.x === group.x && node.y === group.y ? -1 : (node.y - group.y) / len;
            const x1 = node.x + ux * (NODE_RADIUS + 1);
            const y1 = node.y + uy * (NODE_RADIUS + 1);
            const x2 = node.x + ux * (NODE_RADIUS + 34);
            const y2 = node.y + uy * (NODE_RADIUS + 34);
            const faint = dimmed?.has(st.idea);
            return (
              <g key={st.id} data-stub={st.id} data-to={st.label} opacity={faint ? 0.1 : 1} className="cursor-pointer" onPointerDown={(e) => e.stopPropagation()} onClick={() => onChoose?.(st.idea)}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--peach)" strokeWidth={2} strokeDasharray={st.state === "kept" ? undefined : "5 3"} />
                <circle cx={x2} cy={y2} r={3} fill="var(--peach)" />
                <text x={x2 + ux * 6} y={y2 + uy * 6 + 4} textAnchor={ux > 0.3 ? "start" : ux < -0.3 ? "end" : "middle"} fontSize={11} fill="var(--ink-soft)" stroke="var(--canvas)" strokeWidth={3} paintOrder="stroke" className="pointer-events-none">
                  {`→ ${st.label.length > 22 ? `${st.label.slice(0, 21)}…` : st.label}`}
                </text>
              </g>
            );
          })}
          {layout.nodes.map((n) => {
            if (n.ghost) return <circle key={n.id} data-ghost={n.group} cx={n.x} cy={n.y} r={NODE_RADIUS} fill="none" stroke={colourOf(n.group)} strokeDasharray="2 3" opacity={0.7} />;
            const colour = nodeColour(n.group);
            const isSelected = selected === n.id;
            const isMatch = matches?.has(n.id) ?? false;
            const isDim = dimmed?.has(n.id) ?? false;
            const text = nodeLabel(n.id);
            const body = (
              <>
                {/* A target larger than the dot, so an idea is easy to aim at (and the label's gap is not a hole in it). */}
                {!compact && <circle cx={n.x} cy={n.y} r={NODE_RADIUS + 9} fill="transparent" />}
                {(isSelected || isMatch) && <circle cx={n.x} cy={n.y} r={NODE_RADIUS + 5} fill="none" stroke={isSelected ? "var(--ink)" : "var(--peach)"} strokeWidth={2} />}
                <circle cx={n.x} cy={n.y} r={compact ? 3.5 : NODE_RADIUS} fill={colour} />
                {(showLabels || isSelected || isMatch || hover === n.id) && !compact && (
                  <text x={n.x} y={n.y + NODE_RADIUS + 13} textAnchor="middle" fontSize={11} fill="var(--ink)" stroke="var(--canvas)" strokeWidth={3} paintOrder="stroke" className="pointer-events-none">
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
                tabIndex={isDim ? -1 : 0}
                aria-pressed={isSelected}
                aria-label={text}
                opacity={isDim ? 0.14 : 1}
                className={cx("outline-none focus-visible:[&>circle:first-of-type]:stroke-[var(--focus)] focus-visible:[&>circle:first-of-type]:stroke-2", isDim ? "pointer-events-none" : "cursor-pointer")}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onChoose?.(n.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onChoose?.(n.id);
                  }
                }}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(n.id)}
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
        <div className="absolute right-3 top-3 flex flex-col gap-1">
          <Button variant="secondary" icon aria-label="Zoom in" onClick={() => zoomAt(1.25, { x: size.width / 2, y: size.height / 2 })}>
            <Plus className="size-4" />
          </Button>
          <Button variant="secondary" icon aria-label="Zoom out" onClick={() => zoomAt(0.8, { x: size.width / 2, y: size.height / 2 })}>
            <Minus className="size-4" />
          </Button>
          <Button variant="secondary" icon aria-label="Fit to the window" onClick={fit}>
            <Maximize2 className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
