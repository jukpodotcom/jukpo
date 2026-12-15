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

  it("omits the create item on exact case-insensitive matches or invalid numeric-only tags", () => {
    expect(matchTags("TODO", ["todo"])).toEqual([{ tag: "todo", label: "#todo", section: "Tags", icon: "tag" }]);
    expect(matchTags("123", ["todo"])).toEqual([]);
  });
});
