import { describe, expect, it } from "vitest";
import {
  deserializeSpaceLayout,
  parsePersistedLayout,
  serializeSpaceLayout,
  type PersistedWorkspaceLayout,
} from "./layout-storage";
import { openInPane, setSplitRatio, singlePaneLayout, toggleSplit } from "./split-layout";
import { activeNoteId, tabNotes } from "./tabs";

describe("layout-storage", () => {
  it("round-trips a split Space layout and collapsed folders", () => {
    let layout = openInPane(openInPane(singlePaneLayout(), "n1"), "n2", "new-tab");
    layout = toggleSplit(layout);
    layout = openInPane(layout, "n3", "new-tab", "right");
    layout = setSplitRatio(layout, 0.6);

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
    expect(tabNotes(restored.left.strip)).toEqual(["n1", "n2"]);
    expect(activeNoteId(restored.left.strip)).toBe("n2");
    expect(restored.right).toBeDefined();
    if (restored.right === undefined) return;
    expect(tabNotes(restored.right.strip)).toEqual(["n2", "n3"]);
    expect(activeNoteId(restored.right.strip)).toBe("n3");
    expect(restored.activePane).toBe("right");
    expect(restored.splitRatio).toBe(0.6);
  });

  it("recovers safely from malformed JSON and out-of-range fields", () => {
    expect(parsePersistedLayout(null)).toEqual({ spaces: {}, collapsedFolders: {} });
    expect(parsePersistedLayout("{bad json")).toEqual({ spaces: {}, collapsedFolders: {} });

    const parsed = parsePersistedLayout(
      JSON.stringify({
        activeSpace: { accountId: "", spaceId: "s1" },
        spaces: {
          s1: { left: { tabs: ["n1", 42, ""], active: 99 }, activePane: "right", splitRatio: 9 },
          bad: "nope",
        },
        collapsedFolders: { s1: ["f1", 123, ""], empty: [] },
      }),
    );
    expect(parsed.activeSpace).toBeUndefined();
    expect(Object.keys(parsed.spaces)).toEqual(["s1"]);
    expect(parsed.spaces.s1).toEqual({
      left: { tabs: ["n1"], active: 0 },
      activePane: "left",
      splitRatio: 0.75,
    });
    expect(parsed.collapsedFolders).toEqual({ s1: ["f1"] });
  });
});
