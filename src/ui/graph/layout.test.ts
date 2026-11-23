import { describe, expect, it } from "vitest";
import { GHOST_RADIUS, layoutGraph, type LayoutGroup, type LayoutLink, type LayoutNode } from "./layout";

const groups: LayoutGroup[] = ["light", "calvin", "cells", "empty"].map((id) => ({ id }));
const nodes: LayoutNode[] = [];
for (const g of ["light", "calvin", "cells"]) for (let i = 0; i < 6; i++) nodes.push({ id: `${g}-${i}`, group: g });
const links: LayoutLink[] = [
  { source: "light-0", target: "light-1", kind: "builds" },
  { source: "light-1", target: "light-2", kind: "builds" },
  { source: "calvin-0", target: "light-3", kind: "bridge" },
];

describe("the graph layout", () => {
  it("is the same every time for the same input and seed", () => {
    expect(layoutGraph(groups, nodes, links, "s_one")).toEqual(layoutGraph(groups, nodes, links, "s_one"));
  });
  it("does not depend on the order things are listed in", () => {
    const shuffled = layoutGraph([...groups].reverse(), [...nodes].reverse(), [...links].reverse(), "s_one");
    expect(shuffled).toEqual(layoutGraph(groups, nodes, links, "s_one"));
  });
  it("differs for another seed, so two Spaces do not draw alike", () => {
    expect(layoutGraph(groups, nodes, links, "s_two").nodes).not.toEqual(layoutGraph(groups, nodes, links, "s_one").nodes);
  });
  it("has only finite numbers, rounded to two places", () => {
    const l = layoutGraph(groups, nodes, links, "s_one");
    for (const n of l.nodes) for (const v of [n.x, n.y]) expect(Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6).toBe(true);
    for (const g of l.groups) expect(Number.isFinite(g.r) && g.r > 0).toBe(true);
    expect(l.bounds.width).toBeGreaterThan(0);
  });
  it("keeps a group's ideas together: each is nearer its own group's middle than another's", () => {
    const l = layoutGraph(groups, nodes, links, "s_one");
    const middle = new Map(l.groups.map((g) => [g.id, g]));
    for (const n of l.nodes.filter((n) => !n.ghost)) {
      const own = Math.hypot(n.x - middle.get(n.group)!.x, n.y - middle.get(n.group)!.y);
      for (const g of l.groups.filter((g) => g.id !== n.group && g.id !== "empty")) expect(own).toBeLessThan(Math.hypot(n.x - g.x, n.y - g.y));
    }
  });
  it("gives a group with no ideas a ghost place, and no two ideas the same spot", () => {
    const l = layoutGraph(groups, nodes, links, "s_one");
    expect(l.nodes.filter((n) => n.ghost).map((n) => n.group)).toEqual(["empty"]);
    expect(new Set(l.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(l.nodes.length);
  });
  it("draws a group with no ideas as an outline big enough to read a name in, and keeps the ideas clear of it", () => {
    const l = layoutGraph(groups, nodes, links, "s_one");
    const empty = l.groups.find((g) => g.id === "empty")!;
    expect(empty.r).toBeGreaterThanOrEqual(GHOST_RADIUS);
    for (const n of l.nodes.filter((n) => !n.ghost)) expect(Math.hypot(n.x - empty.x, n.y - empty.y)).toBeGreaterThan(empty.r);
  });
  it("leaves out a link to something that is not there, and handles nothing at all", () => {
    expect(layoutGraph(groups, nodes, [{ source: "a", target: "light-0", kind: "bridge" }], "s").links).toEqual([]);
    const none = layoutGraph([], [], [], "s");
    expect(none.nodes).toEqual([]);
    expect(none.bounds.width).toBeGreaterThan(0);
  });
});
