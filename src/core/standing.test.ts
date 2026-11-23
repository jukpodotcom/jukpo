import { describe, expect, it } from "vitest";
import type { AreaView, IdeaView } from "./replay";
import { nextIdea, standingOf } from "./standing";

const idea = (title: string, opened = false, mastered = false) => ({ id: title, title, opened, mastered }) as unknown as IdeaView;
const area = (title: string, ...ideas: IdeaView[]) => ({ id: title, title, ideas }) as unknown as AreaView;

describe("standing", () => {
  it("next is the first idea, in area order, that is neither opened nor mastered", () => {
    const areas = [area("A", idea("a1", true), idea("a2", false, true)), area("B", idea("b1"), idea("b2"))];
    expect(nextIdea(areas)?.idea.title).toBe("b1");
    expect(nextIdea(areas)?.area.title).toBe("B");
    expect(nextIdea([area("A", idea("a1", true))])).toBeNull();
    expect(nextIdea([])).toBeNull();
  });
  it("mastered holds, the next one is next, an opened one is learning, the rest are not started", () => {
    expect(standingOf(idea("x", true, true), false)).toBe("holding");
    expect(standingOf(idea("x"), true)).toBe("next");
    expect(standingOf(idea("x", true), false)).toBe("learning");
    expect(standingOf(idea("x"), false)).toBe("none");
  });
});
