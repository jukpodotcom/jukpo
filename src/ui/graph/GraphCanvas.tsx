/**
 * The picture of a graph: clusters, links and ideas as SVG, with a camera
 * (wheel to zoom, drag to pan, buttons and keys as well). It draws a
 * `Layout` (layout.ts) and knows nothing of Spaces: its callers say what each
 * group and node is called and coloured, which are dimmed or matched, and
 * which is selected, and hear what was chosen.
 *
 * Hides: the camera (its state is this component's own; nothing outside needs
 * it), turning a drag into a pan and a click into a selection, which labels
 * are shown (those that would overlap another are left out until there is
 * room, or the idea is hovered, focused, selected or matched), and the
 * keyboard: the ideas are one tab stop (the arrows move through them in the
 * order the caller gives, Enter or Space chooses), and the camera has its
 * buttons, and `+`, `-` and `0` while the picture has the focus.
 *
 * What a caller may rely on: the camera is fitted once for each `layout`
 * object, and kept (zoom and pan) while the same object is given again, so a
 * caller that gives a stable `layout` for a stable structure never loses it.
 */
import { Maximize2, Minus, Plus } from "lucide-react";
import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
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
  /** The ideas in the order the arrow keys walk them (an area's ideas, area by area). */
  order?: readonly string[];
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
const FIT_K = 1.8;
const clamp = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

export function GraphCanvas({ layout, colourOf, groupLabel, nodeLabel, dimmed, matches, selected, stubs, order, choose, onChoose, centre, label, compact, className }: CanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, k: 1 });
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
    const pad = compact ? 16 : 48;
    const k = clamp(Math.min((size.width - pad * 2) / bounds.width, (size.height - pad * 2) / bounds.height, FIT_K));
    setCamera({ k, x: size.width / 2 - (bounds.x + bounds.width / 2) * k, y: size.height / 2 - (bounds.y + bounds.height / 2) * k });
  }, [layout, size.width, size.height, compact]);

  // Fitted when the picture first has a size and whenever it is a different layout; never when only the window is resized or the same layout is given again, which would undo the learner's zoom and pan.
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
    const centreOf = { x: size.width / 2, y: size.height / 2 };
    const pan = e.target === e.currentTarget ? ({ ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] } as Record<string, [number, number]>)[e.key] : undefined;
    if (pan) setCamera((c) => ({ ...c, x: c.x + pan[0], y: c.y + pan[1] }));
    else if (e.key === "+" || e.key === "=") zoomAt(1.25, centreOf);
    else if (e.key === "-") zoomAt(0.8, centreOf);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  };

  const byId = new Map(layout.nodes.map((n) => [n.id, n]));

  // Which labels there is room for: the chosen ones first (selected, matched, hovered), then in the caller's order, each only if it clears those already placed.
  const labelled = useMemo(() => {
    const shown = new Set<string>();
    if (compact) return shown;
    const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const ranked = (order ?? layout.nodes.filter((n) => !n.ghost).map((n) => n.id)).filter((id) => byId.has(id));
    const first = ranked.filter((id) => id === selected || matches?.has(id));
    for (const id of [...first, ...ranked.filter((id) => !first.includes(id))]) {
      if (dimmed?.has(id) && !first.includes(id)) continue;
      const n = byId.get(id)!;
      const text = nodeLabel(id);
      const w = Math.min(text.length, 26) * 6 + 6;
      const cx0 = n.x * camera.k + camera.x;
      const cy0 = (n.y + NODE_RADIUS + 13) * camera.k + camera.y;
      const b = { x0: cx0 - w / 2, x1: cx0 + w / 2, y0: cy0 - 11, y1: cy0 + 4 };
      const overlaps = boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
      if (first.includes(id) || !overlaps) {
        shown.add(id);
        boxes.push(b);
      }
    }
    return shown;
    // `byId` and `nodeLabel` follow `layout`; the labels are worked out again when the camera moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, camera, order, selected, matches, dimmed, compact]);

  // The one tab stop among the ideas: the one last focused, else the selected one, else the first that is not faint.
  const walk = (order ?? []).filter((id) => byId.has(id) && !dimmed?.has(id));
  const stop = roving && walk.includes(roving) ? roving : selected && walk.includes(selected) ? selected : walk[0];
  const move = (from: string, by: number | "first" | "last") => {
    const at = walk.indexOf(from);
    const next = by === "first" ? walk[0] : by === "last" ? walk[walk.length - 1] : walk[Math.min(walk.length - 1, Math.max(0, at + by))];
    if (!next) return;
    setRoving(next);
    svg.current?.querySelector<SVGElement>(`[data-idea="${CSS.escape(next)}"]`)?.focus();
  };

  return (
    <div ref={box} className={cx("relative overflow-hidden", className)}>
      <svg
        ref={svg}
        role="group"
        aria-label={label}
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
        <defs>
          <marker id="builds-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 1 L10 5 L0 9 z" fill="var(--ink-faint)" />
          </marker>
        </defs>
        <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.k})`}>
          {layout.groups.map((g) => {
            const colour = colourOf(g.id);
            const empty = layout.nodes.every((n) => n.group !== g.id || n.ghost);
            const body = (
              <>
                <circle cx={g.x} cy={g.y} r={g.r} fill={`color-mix(in srgb, ${colour} ${empty ? 3 : 7}%, transparent)`} stroke={colour} strokeOpacity={empty ? 0.8 : 0.45} strokeDasharray="4 5" strokeWidth={empty ? 1.5 : 1} data-ghost={empty ? g.id : undefined} />
                <text x={g.x} y={empty ? g.y + 4 : g.y - g.r - 6} textAnchor="middle" fontSize={compact ? 12 : 13} fontWeight={600} fill={empty ? "var(--ink-faint)" : "var(--ink-soft)"} className="pointer-events-none">
                  {empty && groupLabel(g.id).length > 14 ? `${groupLabel(g.id).slice(0, 13)}…` : groupLabel(g.id)}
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
            // From the idea built on (target) to the one that builds on it (source), ending at the edge of the dot so the arrow head is seen.
            const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
            const ux = (a.x - b.x) / len;
            const uy = (a.y - b.y) / len;
            const pad = compact ? 0 : 4;
            return (
              <line
                key={`${l.kind}:${l.source}:${l.target}`}
                data-link={l.kind}
                data-ends={`${l.source} ${l.target}`}
                x1={b.x + ux * (NODE_RADIUS + 1)}
                y1={b.y + uy * (NODE_RADIUS + 1)}
                x2={a.x - ux * (NODE_RADIUS + pad)}
                y2={a.y - uy * (NODE_RADIUS + pad)}
                stroke="var(--ink-faint)"
                strokeWidth={1.4}
                markerEnd={compact ? undefined : "url(#builds-arrow)"}
                opacity={faint ? 0.08 : touching ? 1 : 0.6}
              />
            );
          })}
          {(stubs ?? []).map((st) => {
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
            return (
              <g key={st.id} data-stub={st.id} data-of={st.idea} data-to={st.label} opacity={faint ? 0.1 : 1} className="cursor-pointer" onPointerDown={(e) => e.stopPropagation()} onClick={() => onChoose?.(st.idea)}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--peach)" strokeWidth={2} strokeDasharray={st.state === "kept" ? undefined : "5 3"} />
                <circle cx={x2} cy={y2} r={3} fill="var(--peach)" />
                <text x={x2 + ux * 6} y={y2 + uy * 6 + 4} textAnchor={ux > 0.3 ? "start" : ux < -0.3 ? "end" : "middle"} fontSize={11} fill="var(--ink-soft)" stroke="var(--canvas)" strokeWidth={3} paintOrder="stroke" className="pointer-events-none">
                  {`→ ${st.label.length > 22 ? `${st.label.slice(0, 21)}…` : st.label}`}
                </text>
              </g>
            );
          })}
          {layout.nodes.map((n) => {
            if (n.ghost) return null;
            const colour = colourOf(n.group);
            const isSelected = selected === n.id;
            const isMatch = matches?.has(n.id) ?? false;
            const isDim = dimmed?.has(n.id) ?? false;
            const text = nodeLabel(n.id);
            const showLabel = labelled.has(n.id) || hover === n.id;
            const body = (
              <>
                {/* A target larger than the dot, so an idea is easy to aim at (and the label's gap is not a hole in it). */}
                {!compact && <circle cx={n.x} cy={n.y} r={NODE_RADIUS + 9} fill="transparent" />}
                {(isSelected || isMatch) && <circle cx={n.x} cy={n.y} r={NODE_RADIUS + 5} fill="none" stroke={isSelected ? "var(--ink)" : "var(--peach)"} strokeWidth={2} />}
                <circle cx={n.x} cy={n.y} r={compact ? 3.5 : NODE_RADIUS} fill={colour} />
                {showLabel && !compact && (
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
                tabIndex={n.id === stop ? 0 : -1}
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
