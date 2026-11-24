/**
 * A Space (or all of Home's Spaces) as what the layout takes: groups, nodes and
 * links; and the two questions the graph asks of a Space, which ideas a search
 * finds and which an area filter keeps.
 *
 * Hides: what draws a link (an idea builds on another; a bridge that is not
 * dismissed), that an area with no ideas is still a group, and how a search
 * matches (every word, as the start of a word of the idea's title, its area's
 * title or its sentence; the same rule as the palette's `words`).
 *
 * What a caller may rely on: the result is a pure function of the Space and
 * its bridges, so the layout built from it, seeded with the Space's id, is
 * the same each time.
 */
import type { SpaceBridge, SpaceState } from "../../../../core";
import { layoutGraph, type Layout, type LayoutLink, type LayoutNode } from "./layout";

/** A bridge to another Space, drawn as a short stub out of the idea. */
export interface Stub {
  readonly id: string;
  readonly idea: string;
  readonly label: string;
  readonly state: SpaceBridge["state"];
}

export interface SpaceGraphModel {
  readonly groups: readonly { id: string; title: string }[];
  readonly nodes: readonly (LayoutNode & { title: string; area: string; text: string })[];
  /** Only builds-on: the layout does not see bridges. */
  readonly links: readonly LayoutLink[];
  readonly stubs: readonly Stub[];
}

export function spaceGraph(state: SpaceState, bridges: readonly SpaceBridge[]): SpaceGraphModel {
  const nodes = state.areas.flatMap((area) => area.ideas.map((idea) => ({ id: idea.id, group: area.id as string, title: idea.title, area: area.title, text: `${idea.title} ${area.title} ${idea.afterThis}` })));
  const ids = new Set(nodes.map((n) => n.id));
  const links: LayoutLink[] = [];
  for (const area of state.areas) for (const idea of area.ideas) for (const on of idea.buildsOn) if (ids.has(on)) links.push({ source: idea.id, target: on, kind: "builds" });
  const stubs = bridges.filter((b) => b.state !== "dismissed" && ids.has(b.mine)).map((b) => ({ id: b.id as string, idea: b.mine as string, label: b.other.spaceTitle, state: b.state }));
  return { groups: state.areas.map((a) => ({ id: a.id as string, title: a.title })), nodes, links, stubs };
}

/**
 * What the layout depends on, as one string: the groups, the nodes with their groups, and the links. Equal for equal structure
 * whatever objects carry it, so a screen that reads the Space again (a bridge kept, a rename elsewhere) does not lay it out
 * again, and the camera the learner set is not thrown away.
 */
export const signatureOf = (model: SpaceGraphModel): string => JSON.stringify([model.groups.map((g) => g.id), model.nodes.map((n) => [n.id, n.group]), model.links.map((l) => [l.source, l.target, l.kind])]);

export const layoutOf = (model: SpaceGraphModel, seed: string): Layout => layoutGraph(model.groups, model.nodes, model.links, seed);

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The ideas whose words are started by every word of `query`. An empty query finds none (nothing is being searched). */
export function searchIdeas(model: SpaceGraphModel, query: string): Set<string> {
  const wanted = wordsOf(query);
  if (wanted.length === 0) return new Set();
  return new Set(model.nodes.filter((n) => {
    const words = wordsOf(n.text);
    return wanted.every((w) => words.some((x) => x.startsWith(w)));
  }).map((n) => n.id));
}

/** The ideas not shown: with some areas chosen, those in the others; with a search, those that do not match. An empty choice and an empty search hide nothing. */
export function dimmedIdeas(model: SpaceGraphModel, areas: ReadonlySet<string>, matches: ReadonlySet<string>, searching: boolean): Set<string> {
  return new Set(model.nodes.filter((n) => (areas.size > 0 && !areas.has(n.group)) || (searching && !matches.has(n.id))).map((n) => n.id));
}
