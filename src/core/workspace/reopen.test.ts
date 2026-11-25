import { describe, expect, it } from "vitest";
import { landing, NOWHERE, parseWhere, parseWindow, serializeWhere, serializeWindow, stepOf, windowToStart, type Known, type Rect, type Where } from "./reopen";
import type { AreaId, IdeaId, QuestionId, SpaceId } from "../ids";

const S = "s_00000000000a" as SpaceId;
const A = "a_00000000000a" as AreaId;
const I = "i_00000000000a" as IdeaId;
const Q = "q_00000000000a" as QuestionId;
const HOUR = 3_600_000;
const screen: Rect = { x: 0, y: 0, width: 1920, height: 1080 };

describe("the window file", () => {
  it("anything unusable is no window", () => {
    for (const text of [null, "", "{ torn", "[]", "7", JSON.stringify({ width: 900 }), JSON.stringify({ x: 0, y: 0, width: "9", height: 5 }), JSON.stringify({ x: 0, y: 0, width: 1 / 0, height: 5 })]) expect(parseWindow(text)).toBeNull();
  });
  it("what is written reads back", () => {
    const w = { x: 10, y: -4, width: 800, height: 600, maximized: true, fullscreen: false };
    expect(parseWindow(serializeWindow(w))).toEqual(w);
  });
  it("a state that is not true or false is false", () => {
    expect(parseWindow(JSON.stringify({ x: 0, y: 0, width: 800, height: 600, maximized: "yes", fullscreen: 1 }))).toMatchObject({ maximized: false, fullscreen: false });
  });
});

describe("the window to open", () => {
  const saved = { x: 200, y: 100, width: 1000, height: 700, maximized: false, fullscreen: false };
  it("nothing saved is the default size, placed by the system", () => {
    expect(windowToStart(null, [screen], true)).toEqual({ width: 960, height: 640, at: null, maximized: false, fullscreen: false });
  });
  it("a place on a screen is kept", () => {
    expect(windowToStart(saved, [screen], true).at).toEqual({ x: 200, y: 100 });
  });
  it("a place on a screen that is gone is the centre of the primary", () => {
    expect(windowToStart({ ...saved, x: 2500, y: 100 }, [screen], true).at).toEqual({ x: 460, y: 190 });
    expect(windowToStart({ ...saved, x: -3000, y: 100 }, [screen], true).at).toEqual({ x: 460, y: 190 });
  });
  it("a place with only a sliver on a screen, or its title bar above the screen, is not kept", () => {
    expect(windowToStart({ ...saved, x: 1900, y: 100 }, [screen], true).at).toEqual({ x: 460, y: 190 });
    expect(windowToStart({ ...saved, y: -300 }, [screen], true).at).toEqual({ x: 460, y: 190 });
  });
  it("a place on a second screen is kept while it is there", () => {
    const second: Rect = { x: 1920, y: 0, width: 1280, height: 1024 };
    expect(windowToStart({ ...saved, x: 2000 }, [screen, second], true).at).toEqual({ x: 2000, y: 100 });
    expect(windowToStart({ ...saved, x: 2000 }, [screen], true).at).toEqual({ x: 460, y: 190 });
  });
  it("where the platform does not place windows, only size and state are kept", () => {
    expect(windowToStart({ ...saved, maximized: true }, [screen], false)).toEqual({ width: 1000, height: 700, at: null, maximized: true, fullscreen: false });
  });
  it("a size is within the screen and above a floor", () => {
    expect(windowToStart({ ...saved, width: 9000, height: 9000, x: 0, y: 0 }, [screen], true)).toMatchObject({ width: 1920, height: 1080 });
    expect(windowToStart({ ...saved, width: 10, height: 10 }, [screen], true)).toMatchObject({ width: 480, height: 360 });
  });
});

describe("the place file", () => {
  it("anything unusable is nowhere (Home)", () => {
    for (const text of [null, "{ torn", "[]", "3", JSON.stringify({ route: 4 }), JSON.stringify({ route: { page: "space" } }), JSON.stringify({ route: { page: "space", space: "../x" } }), JSON.stringify({ route: { page: "bogus" } })]) {
      expect(parseWhere(text).route).toEqual({ page: "home" });
    }
    expect(parseWhere(null)).toEqual(NOWHERE);
  });
  it("what is written reads back, for each kind of page", () => {
    const wheres: Where[] = [
      { ...NOWHERE, route: { page: "space", space: S, area: A, idea: I }, at: 5 },
      { ...NOWHERE, route: { page: "idea", space: S, idea: I }, area: A, step: { kind: "question", question: Q }, at: 7 },
      { ...NOWHERE, route: { page: "idea", space: S, idea: I }, step: { kind: "card" } },
      { ...NOWHERE, route: { page: "settings" }, settings: "model" },
      { ...NOWHERE, route: { page: "sitting", space: S }, sitting: { revisitsOnly: true } },
    ];
    for (const w of wheres) expect(parseWhere(serializeWhere(w))).toEqual(w);
  });
  it("a field that is odd falls back by itself", () => {
    const w = parseWhere(JSON.stringify({ route: { page: "idea", space: S, idea: I }, settings: "nope", area: "x", step: { kind: "question", question: "bad" }, at: "yesterday" }));
    expect(w).toEqual({ ...NOWHERE, route: { page: "idea", space: S, idea: I } });
  });
  it("History is not reopened: it lands on the page it was opened from, and an idea opened from it forgets the way back", () => {
    const history = (space: string | null) => ({ route: { page: "history", space, day: "2026-11-24", show: "answers" } });
    expect(parseWhere(JSON.stringify(history(S))).route).toEqual({ page: "space", space: S });
    expect(parseWhere(JSON.stringify(history(null))).route).toEqual({ page: "home" });
    expect(parseWhere(JSON.stringify({ route: { page: "idea", space: S, idea: I, back: history(S).route } })).route).toEqual({ page: "idea", space: S, idea: I });
    const known: Known = () => ({ areas: [] });
    expect(landing({ ...NOWHERE, route: { page: "history", space: S, day: null, show: "all" } }, known, 0, 1)).toMatchObject({ kind: "go", route: { page: "space", space: S } });
  });
  it("an idea route without its idea is its Space", () => {
    expect(parseWhere(JSON.stringify({ route: { page: "idea", space: S } })).route).toEqual({ page: "space", space: S });
  });
  it("a step belongs to an idea's page only", () => {
    expect(parseWhere(JSON.stringify({ route: { page: "space", space: S }, step: { kind: "card" } })).step).toBeNull();
  });
});

describe("the step of an idea's page", () => {
  const ask = (stage: string) => ({ stage, question: { id: Q } });
  it("a lesson card is the card, whatever check it holds", () => {
    expect(stepOf({ kind: "card", ask: ask("asking") })).toEqual({ kind: "card" });
    expect(stepOf({ kind: "card", ask: null })).toEqual({ kind: "card" });
  });
  it("a question being asked is that question", () => {
    expect(stepOf({ kind: "practice", ask: ask("asking") })).toEqual({ kind: "question", question: Q });
    expect(stepOf({ kind: "explain", ask: ask("asking") })).toEqual({ kind: "question", question: Q });
  });
  it("an answered question, the head and the rest are the head", () => {
    expect(stepOf({ kind: "practice", ask: ask("answered") })).toBeNull();
    expect(stepOf({ kind: "practice", ask: ask("marking") })).toBeNull();
    expect(stepOf({ kind: "head" })).toBeNull();
    expect(stepOf({ kind: "opener" })).toBeNull();
    expect(stepOf(null)).toBeNull();
  });
});

describe("where to land", () => {
  const known: Known = (id) => (id === S ? { areas: [{ id: A, ideas: [I] }, { id: "a_00000000000b", ideas: [] }] } : null);
  const now = 100 * HOUR;
  const at = (hoursAgo: number) => now - hoursAgo * HOUR;
  const idea = (extra: Partial<Where> = {}): Where => ({ ...NOWHERE, route: { page: "idea", space: S, idea: I }, area: A, step: { kind: "card" }, at: at(1), ...extra });

  it("Home and Settings need nothing to be live; Settings keeps its section", () => {
    expect(landing(NOWHERE, known, now, 12)).toMatchObject({ kind: "go", route: { page: "home" } });
    expect(landing({ ...NOWHERE, route: { page: "settings" }, settings: "model" }, known, now, 12)).toEqual({ kind: "go", route: { page: "settings" }, settings: "model", step: null });
  });
  it("a Space that is gone is Home, for every page of it", () => {
    const gone = "s_0000000000zz" as SpaceId;
    for (const route of [{ page: "space", space: gone }, { page: "idea", space: gone, idea: I }, { page: "sitting", space: gone }] as const) {
      expect(landing({ ...NOWHERE, route, at: now }, known, now, 12)).toMatchObject({ kind: "go", route: { page: "home" }, step: null });
    }
  });
  it("a Space's page keeps what is live and drops what is gone", () => {
    const route = { page: "space", space: S, area: A, idea: I } as const;
    expect(landing({ ...NOWHERE, route }, known, now, 12)).toMatchObject({ route });
    expect(landing({ ...NOWHERE, route: { ...route, idea: "i_0000000000zz" as IdeaId } }, known, now, 12)).toMatchObject({ route: { page: "space", space: S, area: A } });
    expect(landing({ ...NOWHERE, route: { ...route, area: "a_0000000000zz" as AreaId } }, known, now, 12)).toMatchObject({ route: { page: "space", space: S, idea: I } });
    expect(landing({ ...NOWHERE, route: { page: "space", space: S, area: "a_0000000000zz" as AreaId, idea: "i_0000000000zz" as IdeaId } }, known, now, 12)).toMatchObject({ route: { page: "space", space: S } });
  });
  it("an idea that is there opens, and a recent card or question is resumed", () => {
    expect(landing(idea(), known, now, 12)).toEqual({ kind: "go", route: { page: "idea", space: S, idea: I }, settings: "appearance", step: { kind: "card" } });
    const q = { kind: "question", question: Q } as const;
    expect(landing(idea({ step: q }), known, now, 12)).toMatchObject({ step: q });
  });
  it("a step left longer ago than the rule says is not resumed: the idea's head", () => {
    expect(landing(idea({ at: at(13) }), known, now, 12)).toMatchObject({ route: { page: "idea" }, step: null });
    expect(landing(idea({ at: at(12) }), known, now, 12)).toMatchObject({ step: { kind: "card" } });
    expect(landing(idea({ at: at(2) }), known, now, 1)).toMatchObject({ step: null });
  });
  it("an idea that is gone (split, merged, deleted) is its area, or else its Space", () => {
    const gone = { page: "idea", space: S, idea: "i_0000000000zz" as IdeaId } as const;
    expect(landing(idea({ route: gone }), known, now, 12)).toEqual({ kind: "go", route: { page: "space", space: S, area: A }, settings: "appearance", step: null });
    expect(landing(idea({ route: gone, area: "a_0000000000zz" as AreaId }), known, now, 12)).toMatchObject({ route: { page: "space", space: S } });
    expect(landing(idea({ route: gone, area: null }), known, now, 12)).toMatchObject({ route: { page: "space", space: S }, step: null });
  });
  it("a recent sitting starts again as it was; an old one says it ended", () => {
    const sitting = { ...NOWHERE, route: { page: "sitting", space: S }, sitting: { revisitsOnly: true } } as const;
    expect(landing({ ...sitting, at: at(1) }, known, now, 12)).toEqual({ kind: "sitting", space: S, revisitsOnly: true });
    expect(landing({ ...sitting, at: at(20) }, known, now, 12)).toEqual({ kind: "ended", space: S });
  });
});
