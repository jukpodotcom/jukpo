/**
 * The picture of a graph: clusters, links and ideas as SVG, with a camera (wheel, drag, buttons and keys). It draws a
 * `GraphModel` (graphModel.ts), laid out to rest (layout.ts), and knows nothing of Spaces: its caller says how the
 * picture is used (`CanvasMode`) and hears what was chosen.
 *
 * Callers may rely on the camera being fitted once for each structure (`signatureOf`: groups, ideas and links) and
 * kept while a graph of the same structure is given again, so a read that changes nothing of its shape never loses it.
 */
import * as Popover from "@radix-ui/react-popover";
import { useMemo, useRef, useState, type RefObject } from "react";
import type { KeptCamera } from "../../../../core";
import { Button } from "../../../components/Button";
import { cx } from "../../../components/cx";
import { useCamera } from "./camera";
import { NODE_RADIUS, type LayoutLink, type PlacedGroup, type PlacedNode } from "./layout";
import { signatureOf, useLayout, type GraphModel, type Stub } from "./graphModel";
import { MarkAt, standingWord, type Standing } from "../../../components/Standing";
import { LEVEL_WORDS, WORTH_REVISITING } from "../../../app/words";

const NEW: Standing = { level: "new", worth: false, next: false };

/** What a toolbar does to a picture (`useGraphToolbar`): the ideas it leaves faint or finds, and its camera. */
export interface CanvasTools {
  readonly dimmed: ReadonlySet<string>;
  readonly matches: ReadonlySet<string> | undefined;
  readonly camera: RefObject<CanvasControls | null>;
}

/**
 * How the picture is used: what is named, chosen and walked by the keyboard, and how far the camera moves. `preview`
 * and `groups` are small pictures in a banner, with no names under the marks and no wheel, pan or legend.
 */
export type CanvasMode =
  /** Nothing is chosen: the action is beside it (a Space's banner). */
  | { readonly kind: "preview" }
  /** A cluster is chosen, by click or by key; an idea is too small to aim at (Home's banner). */
  | { readonly kind: "groups"; choose(group: string): void }
  /**
   * The ideas are chosen, named (the selected and found ones; a hovered or focused one names itself) and walked by the
   * arrow keys, with the toolbar's `tools` and the stubs out to other Spaces.
   */
  | {
      readonly kind: "ideas";
      readonly selected: string | null;
      /** An idea, or null for a click on the background. */
      choose(idea: string | null): void;
      readonly tools: CanvasTools;
      /**
       * A graph the learner comes back to: the camera is put back only on a graph of the same structure. An idea
       * selected from outside the picture is then brought to the middle, unless the camera was just put back.
       */
      readonly memory?: { readonly camera: KeptCamera | null; keep(camera: KeptCamera): void };
    };

export interface CanvasProps {
  /** What is drawn: the groups, ideas, links and stubs, with their names, standings and colours. */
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

export function GraphCanvas({ graph, mode, aspect }: CanvasProps) {
  const ideas = mode.kind === "ideas" ? mode : null;
  const compact = ideas === null;
  const selected = ideas?.selected ?? null;
  const dimmed = ideas?.tools.dimmed;
  const matches = ideas?.tools.matches;
  const layout = useLayout(graph, aspect);
  const signature = useMemo(() => signatureOf(graph), [graph]);
  const { box, size, camera, choose, gestures } = useCamera(mode, layout, signature);
  const groups = useMemo(() => new Map(graph.groups.map((g) => [g.id, g])), [graph]);
  const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const svg = useRef<SVGSVGElement>(null);
  const walk = useIdeaWalk(
    svg,
    graph.nodes.map((n) => n.id).filter((id) => byId.has(id) && !dimmed?.has(id)),
    selected,
  );
  const [hover, setHover] = useState<string | null>(null);
  // A mark follows the zoom but stays between a floor and a ceiling on screen, so a far view still shows rings.
  const [lo, hi] = compact ? [5, 10] : [11, 20];
  const markR = Math.min(hi, Math.max(lo, (NODE_RADIUS + 2) * camera.k)) / camera.k;

  const labelled = useMemo(() => {
    const shown = new Set<string>();
    if (compact) return shown;
    for (const n of layout.nodes) if (n.id === selected || matches?.has(n.id)) shown.add(n.id);
    return shown;
  }, [layout, selected, matches, compact]);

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
        {...gestures}
      >
        <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.k})`}>
          {layout.groups.map((g) => (
            <Cluster
              key={g.id}
              at={g}
              group={groups.get(g.id)}
              k={camera.k}
              compact={compact}
              choose={mode.kind === "groups" ? () => mode.choose(g.id) : undefined}
            />
          ))}
          {layout.links.map((l) => {
            const a = byId.get(l.source);
            const b = byId.get(l.target);
            if (!a || !b) return null;
            const touching = selected !== null && (l.source === selected || l.target === selected);
            const faint = (dimmed?.has(l.source) || dimmed?.has(l.target)) && !touching;
            return (
              <Link
                key={`${l.kind}:${l.source}:${l.target}`}
                link={l}
                from={b}
                to={a}
                opacity={faint ? 0.08 : touching ? 0.9 : 0.5}
                width={(compact ? 0.8 : 1) / camera.k}
                k={camera.k}
              />
            );
          })}
          {(ideas ? graph.stubs : []).map((st) => {
            const node = byId.get(st.idea);
            const group = node && layout.groups.find((g) => g.id === node.group);
            if (!node || !group) return null;
            return (
              <StubMark
                key={st.id}
                stub={st}
                node={node}
                group={group}
                faint={dimmed?.has(st.idea) ?? false}
                choose={() => choose(st.idea)}
              />
            );
          })}
          {layout.nodes.map((n) => {
            const isSelected = selected === n.id;
            const isMatch = matches?.has(n.id) ?? false;
            const isDim = dimmed?.has(n.id) ?? false;
            const text = nodes.get(n.id)?.title ?? "";
            const mark = (
              <IdeaMark
                at={n}
                title={text}
                standing={nodes.get(n.id)?.standing ?? NEW}
                colour={groups.get(n.group)?.colour ?? null}
                ring={isSelected ? "selected" : isMatch ? "match" : undefined}
                named={!compact && (labelled.has(n.id) || hover === n.id)}
                compact={compact}
                k={camera.k}
                r={markR}
              />
            );
            if (!ideas)
              return (
                <g key={n.id} data-idea={n.id} aria-hidden="true">
                  {mark}
                </g>
              );
            return (
              <g
                key={n.id}
                data-idea={n.id}
                data-selected={isSelected || undefined}
                data-match={isMatch || undefined}
                role="button"
                tabIndex={n.id === walk.stop ? 0 : -1}
                aria-pressed={isSelected}
                aria-label={text}
                opacity={isDim ? 0.14 : 1}
                className={cx(
                  "outline-none focus-visible:[&>circle:first-of-type]:stroke-[var(--focus)]",
                  "focus-visible:[&>circle:first-of-type]:stroke-2",
                  isDim ? "pointer-events-none" : "cursor-pointer",
                )}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => choose(n.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") choose(n.id);
                  else if (!walk.step(n.id, e.key)) return;
                  e.preventDefault();
                }}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => {
                  setHover(n.id);
                  walk.focused(n.id);
                }}
                onBlur={() => setHover(null)}
              >
                {mark}
              </g>
            );
          })}
        </g>
      </svg>
      {!compact && <Legend />}
    </div>
  );
}

const STEP_BY_KEY: Readonly<Record<string, number | "first" | "last">> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: "first",
  End: "last",
};

/**
 * The ideas' one tab stop and the arrow keys between them (`walk`, the ideas not faint, in order, drawn in `svg`): the
 * one last focused, else the selected one, else the first.
 */
function useIdeaWalk(svg: RefObject<SVGSVGElement | null>, walk: readonly string[], selected: string | null) {
  const [roving, setRoving] = useState<string | null>(null);
  const stop = roving && walk.includes(roving) ? roving : selected && walk.includes(selected) ? selected : walk[0];
  return {
    stop,
    focused: setRoving,
    /** Moves the focus from `from` by `key`; false when the key is not a step. */
    step(from: string, key: string): boolean {
      const by = STEP_BY_KEY[key];
      if (by === undefined) return false;
      const at = walk.indexOf(from);
      const next =
        by === "first"
          ? walk[0]
          : by === "last"
            ? walk[walk.length - 1]
            : walk[Math.min(walk.length - 1, Math.max(0, at + by))];
      if (!next) return true;
      setRoving(next);
      svg.current?.querySelector<SVGElement>(`[data-idea="${CSS.escape(next)}"]`)?.focus();
      return true;
    },
  };
}

/** A cluster's name under it; with `choose`, a button the keyboard reaches, ringed on focus. */
function Cluster({
  at,
  group,
  k,
  compact,
  choose,
}: {
  at: PlacedGroup;
  group: GraphModel["groups"][number] | undefined;
  k: number;
  compact: boolean;
  choose: (() => void) | undefined;
}) {
  const colour = group?.colour ?? null;
  const caption = group?.title ?? "";
  const body = (
    <>
      {/* The keyboard's ring for a cluster that can be chosen; drawn only on focus. */}
      {choose && (
        <circle
          cx={at.x}
          cy={at.y}
          r={at.r + 6 / k}
          fill="none"
          stroke="transparent"
          strokeWidth={2 / k}
          data-focus-ring=""
        />
      )}
      {/* An area's name (or a Space's, in its colour at 60%) sits under its cluster. */}
      {!compact && (
        <text
          x={at.x}
          y={at.y + at.r + 16 / k}
          textAnchor="middle"
          fontSize={11 / k}
          fill={colour ?? "var(--faint)"}
          fillOpacity={colour ? 0.6 : 1}
          className="pointer-events-none"
        >
          {caption}
        </text>
      )}
    </>
  );
  if (!choose) return <g data-group={at.id}>{body}</g>;
  return (
    <g
      data-group={at.id}
      role="button"
      tabIndex={0}
      aria-label={caption}
      className={cx(
        "cursor-pointer outline-none",
        "focus-visible:[&>[data-focus-ring]]:stroke-[var(--focus)]",
        "focus-visible:[&>text]:fill-[var(--ink)]",
      )}
      onClick={(e) => {
        e.stopPropagation();
        choose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {body}
    </g>
  );
}

/** A link from one idea to another: a builds-on ends at the dots' edges so its head is seen; a bridge bows, dashed. */
function Link({
  link,
  from,
  to,
  opacity,
  width,
  k,
}: {
  link: LayoutLink;
  from: PlacedNode;
  to: PlacedNode;
  opacity: number;
  width: number;
  k: number;
}) {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const ux = (to.x - from.x) / len;
  const uy = (to.y - from.y) / len;
  const common = {
    "data-link": link.kind,
    "data-ends": `${link.source} ${link.target}`,
    stroke: "var(--soft)",
    strokeWidth: width,
    opacity,
    fill: "none",
  } as const;
  if (link.kind === "bridge") {
    const mx = (to.x + from.x) / 2 - uy * len * 0.22;
    const my = (to.y + from.y) / 2 + ux * len * 0.22;
    return (
      <path {...common} d={`M${from.x},${from.y} Q${mx},${my} ${to.x},${to.y}`} strokeDasharray={`${2 / k} ${3 / k}`} />
    );
  }
  return (
    <line
      {...common}
      x1={from.x + ux * (NODE_RADIUS + 1)}
      y1={from.y + uy * (NODE_RADIUS + 1)}
      x2={to.x - ux * (NODE_RADIUS + 1)}
      y2={to.y - uy * (NODE_RADIUS + 1)}
    />
  );
}

/** A bridge to another Space: a short stub out of its idea, away from the cluster's middle, with the Space's name. */
function StubMark({
  stub,
  node,
  group,
  faint,
  choose,
}: {
  stub: Stub;
  node: PlacedNode;
  group: PlacedGroup;
  faint: boolean;
  choose(): void;
}) {
  const dx = node.x - group.x;
  const dy = node.y - group.y;
  const len = Math.hypot(dx, dy);
  const ux = len < 1 ? 0 : dx / len;
  const uy = len < 1 ? -1 : dy / len;
  const x2 = node.x + ux * (NODE_RADIUS + 34);
  const y2 = node.y + uy * (NODE_RADIUS + 34);
  return (
    <g
      data-stub={stub.id}
      data-of={stub.idea}
      data-to={stub.label}
      opacity={faint ? 0.1 : 1}
      className={faint ? "pointer-events-none" : "cursor-pointer"}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={choose}
    >
      <line
        x1={node.x + ux * (NODE_RADIUS + 1)}
        y1={node.y + uy * (NODE_RADIUS + 1)}
        x2={x2}
        y2={y2}
        stroke="var(--peach)"
        strokeWidth={1.4}
        strokeDasharray={stub.state === "kept" ? undefined : "5 3"}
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
        {`→ ${stub.label.length > 22 ? `${stub.label.slice(0, 21)}…` : stub.label}`}
      </text>
    </g>
  );
}

/** An idea's mark, with its name under it when `named`; the mark is `r` across on the page, whatever the zoom `k`. */
function IdeaMark({
  at,
  title,
  standing,
  colour,
  ring,
  named,
  compact,
  k,
  r,
}: {
  at: PlacedNode;
  title: string;
  standing: Standing;
  colour: string | null;
  ring: "selected" | "match" | undefined;
  named: boolean;
  compact: boolean;
  k: number;
  r: number;
}) {
  return (
    <>
      {/* A target larger than the dot: easy to aim at, and the label's gap is not a hole in it. */}
      {!compact && <circle cx={at.x} cy={at.y} r={NODE_RADIUS + 9} fill="transparent" />}
      <MarkAt x={at.x} y={at.y} scale={k} r={r} standing={standing} ring={ring} centre={colour ?? undefined} />
      {named && (
        <text
          x={at.x}
          y={at.y + r + 14 / k}
          textAnchor="middle"
          fontSize={11 / k}
          fill="var(--ink)"
          stroke="var(--canvas)"
          strokeWidth={3}
          paintOrder="stroke"
          className="pointer-events-none"
        >
          {title.length > 26 ? `${title.slice(0, 25)}…` : title}
        </text>
      )}
    </>
  );
}

/** "Legend ▸": what a mark's ring says. It sits above the pane's foot band, never under it. */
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
