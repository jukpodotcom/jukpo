import { describe, expect, it } from "vitest";
import { matchTags } from "./tags";

describe("matchTags", () => {
  it("ranks prefix matches before substring matches and offers creating a new tag", () => {
    const existing = ["fieldwork", "todo", "photos", "topic", "botany"];
    expect(matchTags("to", existing)).toEqual([
      { tag: "todo", label: "#todo", section: "Tags", icon: "tag" },
      { tag: "topic", label: "#topic", section: "Tags", icon: "tag" },
      { tag: "photos", label: "#photos", section: "Tags", icon: "tag" },
      { tag: "to", label: "Create #to", section: "New tag", icon: "plus" },
    ]);
  });

  it("omits create on exact matches, skips spaced tags, and rejects numeric-only tags", () => {
    expect(matchTags("TODO", ["todo", "to do"])).toEqual([
      { tag: "todo", label: "#todo", section: "Tags", icon: "tag" },
    ]);
    expect(matchTags("to", ["to do"])).toEqual([{ tag: "to", label: "Create #to", section: "New tag", icon: "plus" }]);
    expect(matchTags("123", ["todo"])).toEqual([]);
  });
});
