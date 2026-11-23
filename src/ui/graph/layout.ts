/**
 * The graph's layout: where every idea sits, worked out once, by a force
 * simulation (d3-force) run to rest before anything is drawn.
 *
 * Hides: the forces and their strengths (a group's ideas are pulled to their
 * own centre and apart from each other, linked ideas toward each other,
 * bridges only a little), where a group's centre starts, and that the
 * simulation is made repeatable.
 *
 * What a caller may rely on: the layout is a pure function of the groups,
 * nodes and links and the seed (the order they are listed in does not matter,
 * and no clock, random number or screen size is read), so a Space looks the
 * same every time it is opened and in every screenshot; every coordinate is
 * finite and rounded to two places; a group with no node of its own is given
 * a ghost node, so an area not opened yet still has its place in the picture.
 * Used for a Space (groups are its areas) and for Home (groups are Spaces).
 */
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";

export interface LayoutGroup {
  readonly id: string;
}
export interface LayoutNode {
  readonly id: string;
  readonly group: string;
}
export interface LayoutLink {
  readonly source: string;
  readonly target: string;
  /** A bridge is long and loose; a builds-on is short and firm. */
  readonly kind: "builds" | "bridge";
}

export interface PlacedNode {
  readonly id: string;
  readonly group: string;
  readonly x: number;
  readonly y: number;
  /** A place held for a group with no node. */
  readonly ghost: boolean;
}
export interface PlacedGroup {
  readonly id: string;
  /** The middle of its nodes, and a radius that holds them all. */
  readonly x: number;
  readonly y: number;
  readonly r: number;
}
export interface Layout {
  readonly nodes: readonly PlacedNode[];
  readonly groups: readonly PlacedGroup[];
  readonly links: readonly LayoutLink[];
  /** A box that holds everything drawn. */
  readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

export const NODE_RADIUS = 7;
export const GHOST_RADIUS = 46;
const TICKS = 320;

/** FNV-1a: a string as a 32-bit number. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** mulberry32: numbers in [0, 1) from a seed. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface Body extends SimulationNodeDatum {
  id: string;
  group: string;
  ghost: boolean;
}

export function layoutGraph(groups: readonly LayoutGroup[], nodes: readonly LayoutNode[], links: readonly LayoutLink[], seed: string): Layout {
  const random = generator(hash(seed));
  const sortedGroups = [...groups].sort(byId);
  const bodies: Body[] = [...nodes].sort(byId).map((n) => ({ id: n.id, group: n.group, ghost: false }));
  for (const g of sortedGroups) if (!bodies.some((b) => b.group === g.id)) bodies.push({ id: `ghost:${g.id}`, group: g.id, ghost: true });

  // Each group's centre starts on a ring, in id order, far enough apart that clusters do not begin on top of each other.
  const ring = Math.max(110, 58 * Math.sqrt(bodies.length));
  const centre = new Map(sortedGroups.map((g, i) => {
    const angle = (2 * Math.PI * i) / Math.max(1, sortedGroups.length);
    return [g.id, { x: sortedGroups.length === 1 ? 0 : Math.cos(angle) * ring, y: sortedGroups.length === 1 ? 0 : Math.sin(angle) * ring }] as const;
  }));
  const placed = new Map<string, number>();
  for (const b of bodies) {
    const c = centre.get(b.group) ?? { x: 0, y: 0 };
    const n = placed.get(b.group) ?? 0;
    placed.set(b.group, n + 1);
    // A spiral round the centre, nudged by the seed: the same start for the same input.
    const angle = n * 2.399963 + random() * 0.5;
    const radius = 40 * Math.sqrt(n + 1);
    b.x = c.x + Math.cos(angle) * radius;
    b.y = c.y + Math.sin(angle) * radius;
  }

  const known = new Set(bodies.map((b) => b.id));
  const kept = [...links].filter((l) => known.has(l.source) && known.has(l.target) && l.source !== l.target).sort((a, b) => (a.source + a.target + a.kind < b.source + b.target + b.kind ? -1 : 1));
  const simLinks: (SimulationLinkDatum<Body> & { kind: LayoutLink["kind"] })[] = kept.map((l) => ({ source: l.source, target: l.target, kind: l.kind }));

  const sim = forceSimulation<Body>(bodies)
    .randomSource(random)
    .stop()
    .force("charge", forceManyBody<Body>().strength(-260))
    .force("collide", forceCollide<Body>((b) => (b.ghost ? GHOST_RADIUS + 6 : NODE_RADIUS + 30)))
    .force("x", forceX<Body>((b) => centre.get(b.group)?.x ?? 0).strength(0.07))
    .force("y", forceY<Body>((b) => centre.get(b.group)?.y ?? 0).strength(0.07))
    .force(
      "links",
      forceLink<Body, (typeof simLinks)[number]>(simLinks)
        .id((b) => b.id)
        .distance((l) => (l.kind === "bridge" ? 230 : 96))
        .strength((l) => (l.kind === "bridge" ? 0.03 : 0.35)),
    );
  for (let i = 0; i < TICKS; i++) sim.tick();

  const out: PlacedNode[] = bodies.map((b) => ({ id: b.id, group: b.group, x: round(b.x ?? 0), y: round(b.y ?? 0), ghost: b.ghost }));
  const placedGroups: PlacedGroup[] = sortedGroups.map((g) => {
    const mine = out.filter((n) => n.group === g.id);
    const x = mine.reduce((s, n) => s + n.x, 0) / mine.length;
    const y = mine.reduce((s, n) => s + n.y, 0) / mine.length;
    // A group with no idea of its own is drawn as a labelled outline, big enough to read its name in.
    const r = mine.every((n) => n.ghost) ? GHOST_RADIUS : Math.max(...mine.map((n) => Math.hypot(n.x - x, n.y - y))) + NODE_RADIUS + 14;
    return { id: g.id, x: round(x), y: round(y), r: round(r) };
  });

  const xs = placedGroups.flatMap((g) => [g.x - g.r, g.x + g.r]);
  const ys = placedGroups.flatMap((g) => [g.y - g.r, g.y + g.r]);
  const [x0, x1, y0, y1] = placedGroups.length === 0 ? [-50, 50, -50, 50] : [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { nodes: out, groups: placedGroups, links: kept, bounds: { x: round(x0), y: round(y0), width: round(x1 - x0), height: round(y1 - y0) } };
}
