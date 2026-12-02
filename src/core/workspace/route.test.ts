import { describe, expect, it } from "vitest";
import type { IdeaId, SpaceId } from "../ids";
import { recovered, spaceIn, type Route } from "./route";

const A = "s_aaaaaaaaaaaa" as SpaceId;
const B = "s_bbbbbbbbbbbb" as SpaceId;
const I = "i_aaaaaaaaaaaa" as IdeaId;

describe("where the window goes when its Space is gone", () => {
  const inA: Route[] = [
    { page: "space", space: A },
    { page: "space", space: A, idea: I },
    { page: "idea", space: A, idea: I },
    { page: "sitting", space: A },
  ];
  const inNone: Route[] = [{ page: "home" }, { page: "settings" }, { page: "archive" }, { page: "notes" }];

  it("a page in a gone Space goes Home", () => {
    for (const r of inA) expect(recovered(r, (s) => s === A)).toEqual({ page: "home" });
  });
  it("a page in a Space still there, or in none, stays", () => {
    for (const r of inA) expect(recovered(r, (s) => s === B)).toBeNull();
    for (const r of inNone) expect(recovered(r, () => true)).toBeNull();
  });
  it("knows the Space a page is in", () => {
    for (const r of inA) expect(spaceIn(r)).toBe(A);
    for (const r of inNone) expect(spaceIn(r)).toBeNull();
  });

  it("All notes is in no Space: a note of a gone Space closes, and the page stays", () => {
    const shown: Route = { page: "notes", open: { space: A, note: "space" } };
    expect(spaceIn(shown)).toBeNull();
    expect(recovered(shown, (s) => s === A)).toEqual({ page: "notes" });
    expect(recovered(shown, (s) => s === B)).toBeNull();
  });
});
