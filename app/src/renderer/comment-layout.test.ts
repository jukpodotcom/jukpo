import { describe, expect, it } from "vitest";
import { layoutMarginComments, type MarginItem } from "./comment-layout";

const card = (id: string, anchorTop: number | undefined, height = 80, anchorPos = 0): MarginItem => ({
  id,
  anchorTop,
  anchorPos,
  height,
});

describe("layoutMarginComments", () => {
  it("aligns spaced cards directly with their anchored text", () => {
    const { positions, totalHeight } = layoutMarginComments([card("a", 120, 80, 10), card("b", 400, 90, 50)]);
    expect(positions.get("a")).toBe(120);
    expect(positions.get("b")).toBe(400);
    expect(totalHeight).toBe(490);
  });

  it("sorts by anchor vertical position and document offset, pushing colliding cards down", () => {
    const { positions } = layoutMarginComments(
      [card("later", 100, 80, 30), card("earlier", 100, 80, 10), card("below", 130, 60, 40)],
      { gap: 10 },
    );
    expect(positions.get("earlier")).toBe(100);
    expect(positions.get("later")).toBe(190);
    expect(positions.get("below")).toBe(280);
  });

  it("pulls the active card up to its anchor and shifts cards above without going past minTop", () => {
    const { positions } = layoutMarginComments(
      [card("a", 180, 80, 10), card("b", 200, 80, 20), card("c", 220, 80, 30)],
      { activeId: "b", minTop: 0, gap: 10 },
    );
    expect(positions.get("b")).toBe(200);
    expect(positions.get("a")).toBe(110);
    expect(positions.get("c")).toBe(290);
  });

  it("clamps shifted cards above minTop when an active card sits near the top", () => {
    const { positions } = layoutMarginComments([card("a", 10, 80, 10), card("b", 30, 80, 20)], {
      activeId: "b",
      minTop: 0,
      gap: 10,
    });
    expect(positions.get("a")).toBe(0);
    expect(positions.get("b")).toBe(90);
  });

  it("stacks detached cards cleanly below the lowest anchored card", () => {
    const { positions, totalHeight } = layoutMarginComments(
      [card("gone", undefined, 70, 0), card("anchored", 150, 80, 20), card("gone2", undefined, 60, 1)],
      { gap: 10 },
    );
    expect(positions.get("anchored")).toBe(150);
    expect(positions.get("gone")).toBe(250);
    expect(positions.get("gone2")).toBe(330);
    expect(totalHeight).toBe(390);
  });
});
