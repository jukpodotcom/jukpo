import { describe, expect, it } from "vitest";
import { createPlaces, landing, stepOf, type Showing } from "./places";
import type { IdeaId, QuestionId, SpaceId } from "../ids";

const S = "s_00000000000a" as SpaceId;
const T = "s_00000000000b" as SpaceId;
const I = "i_00000000000a" as IdeaId;
const J = "i_00000000000b" as IdeaId;
const Q = "q_00000000000a" as QuestionId;
const ask = (stage: string) => ({ stage, question: { id: Q } });
const home = { page: "home" } as const;
const space = (s: SpaceId) => ({ page: "space", space: s }) as const;
const idea = (s: SpaceId, i: IdeaId) => ({ page: "idea", space: s, idea: i }) as const;
const asking = (i: IdeaId): Showing => ({ idea: i, step: { kind: "practice", ask: ask("asking") } });

describe("the step of an idea's page", () => {
  it("a lesson card is the card, whatever check it holds", () => {
    expect(stepOf({ kind: "card", ask: ask("asking") })).toEqual({ kind: "card" });
    expect(stepOf({ kind: "card", ask: null })).toEqual({ kind: "card" });
  });
  it("a question being asked is that question", () => {
    expect(stepOf({ kind: "practice", ask: ask("asking") })).toEqual({ kind: "question", question: Q });
    expect(stepOf({ kind: "explain", ask: ask("asking") })).toEqual({ kind: "question", question: Q });
  });
  it("an answered question, a round's end, the head and the rest are the head", () => {
    expect(stepOf({ kind: "practice", ask: ask("answered") })).toBeNull();
    expect(stepOf({ kind: "practice", ask: ask("marking") })).toBeNull();
    expect(stepOf({ kind: "practice", ask: null })).toBeNull();
    expect(stepOf({ kind: "head" })).toBeNull();
    expect(stepOf({ kind: "opener" })).toBeNull();
    expect(stepOf(null)).toBeNull();
  });
});

describe("the places kept", () => {
  it("nothing is remembered at first: every Space is entered on its page", () => {
    expect(createPlaces().entering(space(S), home)).toBeNull();
  });
  it("an idea's page and its step are the place, entered from Home or another Space", () => {
    const p = createPlaces();
    p.keep(idea(S, I), asking(I), null);
    expect(p.entering(space(S), home)).toEqual({ kind: "idea", idea: I, step: { kind: "question", question: Q } });
    expect(p.entering(space(S), space(T))).toEqual({ kind: "idea", idea: I, step: { kind: "question", question: Q } });
    expect(p.entering(space(S), { page: "history", space: null, day: null, show: "all" })).not.toBeNull();
  });
  it("from inside the Space, or with an area or idea named, the route is gone to as it is", () => {
    const p = createPlaces();
    p.keep(idea(S, I), asking(I), null);
    expect(p.entering(space(S), idea(S, I))).toBeNull();
    expect(p.entering(space(S), { page: "sitting", space: S })).toBeNull();
    expect(p.entering({ page: "space", space: S, idea: J }, home)).toBeNull();
    expect(p.entering({ page: "space", space: S, area: "unsorted" }, home)).toBeNull();
    expect(p.entering(idea(S, J), home)).toBeNull();
  });
  it("the step survives the session closing as the page is left, but not another idea's", () => {
    const p = createPlaces();
    p.keep(idea(S, I), asking(I), null);
    p.keep(idea(S, I), null, null);
    expect(p.entering(space(S), home)).toMatchObject({ step: { kind: "question" } });
    p.keep(idea(S, J), asking(I), null);
    expect(p.entering(space(S), home)).toEqual({ kind: "idea", idea: J, step: null });
  });
  it("the Space's page, its History, or a page of the Space with a selection is the Space's page", () => {
    const p = createPlaces();
    for (const route of [
      space(S),
      { page: "history", space: S, day: null, show: "all" } as const,
      { page: "space", space: S, idea: I } as const,
    ]) {
      p.keep(idea(S, I), asking(I), null);
      p.keep(route, null, null);
      expect(p.entering(space(S), home)).toBeNull();
    }
  });
  it("each Space keeps its own place; pages in no Space change none", () => {
    const p = createPlaces();
    p.keep(idea(S, I), asking(I), null);
    p.keep(space(T), null, null);
    p.keep(home, null, null);
    p.keep({ page: "settings" }, null, null);
    expect(p.entering(space(S), home)).toMatchObject({ idea: I });
    expect(p.entering(space(T), home)).toBeNull();
  });
  it("a sitting under way is the place; one at its close, or ended as its page is left, is not taken further", () => {
    const p = createPlaces();
    const sitting = { page: "sitting", space: S } as const;
    p.keep(sitting, null, { intent: "review", step: { kind: "question" } });
    p.keep(sitting, null, null);
    expect(p.entering(space(S), home)).toEqual({ kind: "sitting", intent: "review" });
    p.keep(sitting, null, { intent: "review", step: { kind: "close" } });
    p.keep(sitting, null, null);
    expect(p.entering(space(S), home)).toBeNull();
  });
});

describe("where an entry lands", () => {
  const has = (i: IdeaId) => i === I;
  it("an idea still there, at its step", () => {
    expect(landing(S, { kind: "idea", idea: I, step: { kind: "card" } }, has)).toEqual({
      kind: "go",
      route: idea(S, I),
      step: { kind: "card" },
    });
  });
  it("an idea that is gone (removed, split, merged, synced away) is the Space's page", () => {
    expect(landing(S, { kind: "idea", idea: J, step: { kind: "card" } }, has)).toEqual({
      kind: "go",
      route: space(S),
      step: null,
    });
  });
  it("a sitting starts again as it was", () => {
    expect(landing(S, { kind: "sitting", intent: "learn" }, has)).toEqual({
      kind: "sitting",
      space: S,
      intent: "learn",
    });
  });
});
