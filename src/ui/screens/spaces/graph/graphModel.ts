/**
 * A Space (`spaceGraph`: its areas as groups) or all of Home's Spaces
 * (`homeGraph`: each Space a group) as a picture draws it: what it is called,
 * its groups, nodes and links, how each idea stands and each group is
 * coloured; and the two questions a graph asks of it, which ideas a search
 * finds and which a filter by group keeps.
 *
 * Hides: what draws a link (an idea builds on another; on Home, a bridge that
 * is not dismissed; in a Space, a bridge is a stub out of the idea), that a
 * group with no ideas is still a group, the seed a graph is laid out with,
 * what a search looks in (the idea's title, its group's title, and its
 * sentence or its Space's title), and how it matches (core's `startsWords`:
 * every word, as the start of a word, ignoring case and accents).
 *
 * What a caller may rely on: the result is a pure function of the Spaces,
 * their learning and their bridges, so the layout built from it is the same
 * each time.
 */
import { useMemo } from "react";
import { startsWords, words, type HomeView, type IdeaView, type SpaceBridge, type SpaceView } from "../../../../core";
import { standingFor, type Standing } from "../../../components/Standing";
import { colourVar } from "../../../style/SpaceTile";
import { layoutGraph, type Layout, type LayoutLink, type LayoutNode } from "./layout";

/** A bridge to another Space, drawn as a short stub out of the idea. */
export interface Stub {
  readonly id: string;
  readonly idea: string;
  readonly label: string;
  readonly state: SpaceBridge["state"];
}

export interface GraphModel {
  /** What the picture is called, for a screen reader. */
  readonly name: string;
  /** What it is laid out with, so the same graph always draws the same. */
  readonly seed: string;
  /**
   * `colour`: the CSS colour a group's marks are centred in and its name drawn in; null where the groups are not told
   * apart by colour.
   */
  readonly groups: readonly { id: string; title: string; colour: string | null }[];
  /** `text` is what a search looks in. */
  readonly nodes: readonly (LayoutNode & { title: string; text: string; standing: Standing })[];
  /** Builds-on, and on Home the bridges between its Spaces. */
  readonly links: readonly LayoutLink[];
  /** In a Space: its bridges to other Spaces. Home has none. */
  readonly stubs: readonly Stub[];
}

/** A cluster: its ideas, each with the words a search looks in besides its title. */
interface Group {
  readonly id: string;
  readonly title: string;
  readonly colour: string | null;
  readonly ideas: readonly { readonly idea: IdeaView; readonly words: string; readonly standing: Standing }[];
}

function graphOf(
  name: string,
  seed: string,
  groups: readonly Group[],
  stubs: (ids: ReadonlySet<string>) => Stub[],
  bridges: (ids: ReadonlySet<string>) => LayoutLink[],
): GraphModel {
  const nodes = groups.flatMap((g) =>
    g.ideas.map(({ idea, words, standing }) => ({
      id: idea.id,
      group: g.id,
      title: idea.title,
      text: `${idea.title} ${g.title} ${words}`,
      standing,
    })),
  );
  const ids = new Set(nodes.map((n) => n.id));
  const links: LayoutLink[] = [];
  for (const g of groups)
    for (const { idea } of g.ideas)
      for (const on of idea.buildsOn) if (ids.has(on)) links.push({ source: idea.id, target: on, kind: "builds" });
  links.push(...bridges(ids));
  return {
    name,
    seed,
    groups: groups.map((g) => ({ id: g.id, title: g.title, colour: g.colour })),
    nodes,
    links,
    stubs: stubs(ids),
  };
}

/**
 * A Space's graph. `colour`: the CSS colour every mark is centred in (the Space's, on its banner); none by default, its
 * areas not being told apart by colour.
 */
export function spaceGraph(
  { state, learning, bridges }: Pick<SpaceView, "state" | "learning" | "bridges">,
  colour: string | null = null,
): GraphModel {
  return graphOf(
    `Graph of ${state.title}`,
    state.id,
    state.areas.map((a) => ({
      id: a.id,
      title: a.title,
      colour,
      ideas: a.ideas.map((idea) => ({ idea, words: idea.afterThis, standing: standingFor(learning, idea.id) })),
    })),
    (ids) =>
      bridges
        .filter((b) => b.state !== "dismissed" && ids.has(b.mine))
        .map((b) => ({ id: b.id, idea: b.mine, label: b.other.spaceTitle, state: b.state })),
    () => [],
  );
}

/** Home's graph: each Space a group (one with no ideas draws nothing), and the bridges between them as links. */
export function homeGraph(home: Pick<HomeView, "spaces" | "bridges">): GraphModel {
  return graphOf(
    "All your Spaces",
    "home",
    home.spaces.map((s) => ({
      id: s.entry.id,
      title: s.entry.title,
      colour: colourVar(s.entry.colour),
      ideas: s.state.areas.flatMap((a) =>
        a.ideas.map((idea) => ({ idea, words: a.title, standing: standingFor(s.learning, idea.id) })),
      ),
    })),
    () => [],
    (ids) =>
      home.bridges
        .filter((b) => b.state !== "dismissed" && ids.has(b.ends[0]) && ids.has(b.ends[1]))
        .map((b) => ({ source: b.ends[0], target: b.ends[1], kind: "bridge" as const })),
  );
}

/**
 * What the layout depends on, as one string: the groups, the nodes with their groups, and the links. Equal for equal
 * structure
 * whatever objects carry it, so a screen that reads the Space again (a bridge kept, a rename elsewhere) does not lay it
 * out
 * again, and the camera the learner set is not thrown away.
 */
export const signatureOf = (model: GraphModel): string =>
  JSON.stringify([
    model.groups.map((g) => g.id),
    model.nodes.map((n) => [n.id, n.group]),
    model.links.map((l) => [l.source, l.target, l.kind]),
  ]);

/** `aspect`: how much wider than tall it is shown. */
export const layoutOf = (model: GraphModel, aspect?: number): Layout =>
  layoutGraph(model.groups, model.nodes, model.links, model.seed, aspect);

/**
 * The layout every graph draws: laid out again only when the structure changes (`signatureOf`), so a read that changes
 * nothing
 * a picture shows (a bridge kept, a rename, a key point, the window gaining the focus, Home's minute) gives the canvas
 * the same
 * layout, which it never refits.
 */
export function useLayout(model: GraphModel, aspect?: number): Layout {
  const signature = signatureOf(model);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => layoutOf(model, aspect), [signature, model.seed, aspect]);
}

/**
 * The ideas found by `query` (see the header) among those the filter keeps (`groups`: the groups chosen; none chosen
 * keeps
 * all), so what is counted, highlighted and chosen by Enter is only ever what is shown. An empty query finds none
 * (nothing
 * is being searched).
 */
export function searchIdeas(model: GraphModel, query: string, groups: ReadonlySet<string>): Set<string> {
  const typed = words(query);
  return new Set(
    model.nodes
      .filter((n) => (groups.size === 0 || groups.has(n.group)) && startsWords(n.text, typed))
      .map((n) => n.id),
  );
}

/**
 * The ideas not shown: with some groups chosen, those in the others; with a search, those that do not match. An empty
 * choice and an empty search hide nothing.
 */
export function dimmedIdeas(
  model: GraphModel,
  groups: ReadonlySet<string>,
  matches: ReadonlySet<string>,
  searching: boolean,
): Set<string> {
  return new Set(
    model.nodes
      .filter((n) => (groups.size > 0 && !groups.has(n.group)) || (searching && !matches.has(n.id)))
      .map((n) => n.id),
  );
}
