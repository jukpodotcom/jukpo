import { describe, expect, it } from "vitest";
import {
  deserializeSpaceLayout,
  parsePersistedLayout,
  serializeSpaceLayout,
  type PersistedWorkspaceLayout,
} from "./layout-storage";
import {
  allPanes,
  openInPane,
  setSplitRatio,
  singlePaneLayout,
  splitWithNote,
  stripFor,
  toggleSplit,
} from "./split-layout";
import { activeNoteId, tabNotes } from "./tabs";

describe("layout-storage", () => {
  it("round-trips a nested split Space layout, active pane, ratios, and collapsed folders", () => {
    let layout = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    layout = toggleSplit(layout);
    const rootSplitId = layout.root.kind === "split" ? layout.root.id : -1;
    layout = setSplitRatio(layout, rootSplitId, 0.6);
    layout = splitWithNote(layout, "n3", layout.activePaneId, "bottom");

    const payload: PersistedWorkspaceLayout = {
      activeSpace: { accountId: "a1", spaceId: "s1" },
      spaces: { s1: serializeSpaceLayout(layout) },
      collapsedFolders: { s1: ["f1", "f2"] },
    };

    const parsed = parsePersistedLayout(JSON.stringify(payload));
    expect(parsed.activeSpace).toEqual({ accountId: "a1", spaceId: "s1" });
    expect(parsed.collapsedFolders).toEqual({ s1: ["f1", "f2"] });

    const spaceLayout = parsed.spaces.s1;
    expect(spaceLayout).toBeDefined();
    if (spaceLayout === undefined) return;
    const restored = deserializeSpaceLayout(spaceLayout);
    const panes = allPanes(restored.root);
    expect(panes).toHaveLength(3);
    expect(tabNotes(panes[0]?.strip ?? stripFor(restored, restored.activePaneId))).toEqual(["n1", "n2"]);
    expect(tabNotes(panes[1]?.strip ?? stripFor(restored, restored.activePaneId))).toEqual(["n2"]);
    expect(tabNotes(panes[2]?.strip ?? stripFor(restored, restored.activePaneId))).toEqual(["n3"]);
    expect(activeNoteId(stripFor(restored, restored.activePaneId))).toBe("n3");
    expect(restored.root.kind === "split" && restored.root.ratio).toBe(0.6);
  });

  it("recovers safely from malformed JSON and out-of-range fields", () => {
    expect(parsePersistedLayout(null)).toEqual({ spaces: {}, collapsedFolders: {} });
    expect(parsePersistedLayout("{bad json")).toEqual({ spaces: {}, collapsedFolders: {} });

    const parsed = parsePersistedLayout(
      JSON.stringify({
        activeSpace: { accountId: "", spaceId: "s1" },
        spaces: {
          s1: {
            root: {
              kind: "split",
              direction: "row",
              ratio: 9,
              first: { kind: "pane", strip: { tabs: ["n1", 42, ""], active: 99 } },
              second: { kind: "pane", strip: { tabs: [], active: -1 } },
            },
            activePath: [1, "bad"],
          },
          bad: "nope",
        },
        collapsedFolders: { s1: ["f1", 123, ""], empty: [] },
      }),
    );
    expect(parsed.activeSpace).toBeUndefined();
    expect(Object.keys(parsed.spaces)).toEqual(["s1"]);
    expect(parsed.spaces.s1).toEqual({
      root: {
        kind: "split",
        direction: "row",
        ratio: 0.75,
        first: { kind: "pane", strip: { tabs: ["n1"], active: 0 } },
        second: { kind: "pane", strip: { tabs: [null], active: 0 } },
      },
      activePath: [1],
    });
    expect(parsed.collapsedFolders).toEqual({ s1: ["f1"] });
  });

  it("folds over-deep persisted trees into a pane instead of discarding the Space", () => {
    let deep: Record<string, unknown> = { kind: "pane", strip: { tabs: ["n-leaf"], active: 0 } };
    for (let i = 0; i < 6; i++) {
      deep = {
        kind: "split",
        direction: "row",
        ratio: 0.5,
        first: { kind: "pane", strip: { tabs: [`n-${i}`], active: 0 } },
        second: deep,
      };
    }
    const parsed = parsePersistedLayout(JSON.stringify({ spaces: { s1: { root: deep, activePath: [] } } }));
    expect(parsed.spaces.s1).toBeDefined();
    if (parsed.spaces.s1 === undefined) return;
    const restored = deserializeSpaceLayout(parsed.spaces.s1);
    const notes = allPanes(restored.root).flatMap((pane) => tabNotes(pane.strip));
    expect(notes).toContain("n-leaf");
    expect(notes).toContain("n-0");
  });
});
