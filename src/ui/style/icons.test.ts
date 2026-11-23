import { describe, expect, it } from "vitest";
import { ICONS } from "../../core/style";
import { ICON_COMPONENTS } from "./icons";

describe("the icon drawings", () => {
  it("are exactly the catalogue's ids", () => {
    expect(Object.keys(ICON_COMPONENTS).sort()).toEqual(ICONS.map((i) => i.id).sort());
    for (const i of ICONS) expect(ICON_COMPONENTS[i.id], i.id).toBeDefined();
  });
});
