import { describe, expect, it, vi } from "vitest";
import type { SpaceSummary } from "../../bridge";
import { allowsSpaceAction, hasSpaceActions, spaceMenuActions, type SpaceAction } from "./space-actions";

function space(change: Partial<SpaceSummary> = {}): SpaceSummary {
  return {
    id: "s1",
    accountId: "a1",
    serverAddress: "https://notes.example",
    name: "Studio",
    color: null,
    icon: null,
    role: "owner",
    folderCount: 0,
    noteCount: 0,
    createdAt: 0,
    updatedAt: 0,
    shared: false,
    locked: false,
    held: false,
    refusal: null,
    hasRefusedEdits: false,
    ...change,
  };
}

describe("allowsSpaceAction and spaceMenuActions", () => {
  it("lists Share, Edit, and a separated destructive Delete for a solo Owner", () => {
    const actions = spaceMenuActions(space(), () => {});
    expect(
      actions.map((action) => ({
        label: action.label,
        dividerBefore: action.dividerBefore,
        destructive: action.destructive,
      })),
    ).toEqual([
      { label: "Share…", dividerBefore: false, destructive: false },
      { label: "Edit space…", dividerBefore: false, destructive: false },
      { label: "Delete space…", dividerBefore: true, destructive: true },
    ]);
    expect(allowsSpaceAction(space(), "leave")).toBe(false);
  });

  it("adds Leave space… in the parting group for a shared Owner", () => {
    const actions = spaceMenuActions(space({ shared: true }), () => {});
    expect(
      actions.map((action) => ({
        label: action.label,
        dividerBefore: action.dividerBefore,
        destructive: action.destructive,
      })),
    ).toEqual([
      { label: "Share…", dividerBefore: false, destructive: false },
      { label: "Edit space…", dividerBefore: false, destructive: false },
      { label: "Leave space…", dividerBefore: true, destructive: false },
      { label: "Delete space…", dividerBefore: false, destructive: true },
    ]);
  });

  it("shows Members… instead of Share… and Leave space… for Editors and Readers", () => {
    for (const role of ["editor", "reader"] as const) {
      const actions = spaceMenuActions(space({ role, shared: true }), () => {});
      expect(actions.map((action) => [action.label, action.dividerBefore, action.destructive])).toEqual([
        ["Members…", false, false],
        ["Leave space…", true, false],
      ]);
    }
  });

  it("returns no actions when Lease-locked", () => {
    const locked = space({ shared: true, locked: true, hasRefusedEdits: true });
    expect(spaceMenuActions(locked, () => {})).toEqual([]);
    expect(hasSpaceActions(locked)).toBe(false);
    expect(hasSpaceActions(space({ role: "reader", shared: true }))).toBe(true);
    const actions: readonly SpaceAction[] = ["share", "edit", "leave", "delete", "refused"];
    for (const action of actions) {
      expect(allowsSpaceAction(locked, action)).toBe(false);
    }
  });

  it("shows only Members… for a Held Space (plus Review unsaved changes… if edits wait)", () => {
    expect(spaceMenuActions(space({ held: true, shared: true }), () => {}).map((action) => action.label)).toEqual([
      "Members…",
    ]);
    expect(
      spaceMenuActions(space({ held: true, shared: true, hasRefusedEdits: true }), () => {}).map(
        (action) => action.label,
      ),
    ).toEqual(["Review unsaved changes…", "Members…"]);
  });

  it("shows only Review unsaved changes… for a lost Space with refused edits", () => {
    const run = vi.fn();
    const actions = spaceMenuActions(
      space({ role: "editor", shared: true, refusal: "not-a-member", hasRefusedEdits: true }),
      run,
    );
    expect(actions.map((action) => action.label)).toEqual(["Review unsaved changes…"]);
    actions[0]?.run({ x: 0, y: 0 });
    expect(run).toHaveBeenCalledWith("refused");
  });
});
