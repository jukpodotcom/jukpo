import { describe, expect, it } from "vitest";
import type { ModelInfo, ProviderStatus, Tiers } from "../port";
import { levelsOf, shortModel, CHOOSE_A_MODEL, SAME_AS_STANDARD, tierMenu, tierSummary } from "./tiers";

/**
 * A model by its name, or one level of a model as `[model, level]`, as a provider lists it ("Gemini 4 Neon (High)").
 */
const model = (m: string | [string, string]): ModelInfo => {
  const name = typeof m === "string" ? m : `${m[0]} (${m[1]})`;
  const id = name.toLowerCase().replace(/\W+/g, "-").replace(/-$/, "");
  return typeof m === "string" ? { id, name } : { id, name, thinking: { model: m[0], level: m[1] } };
};
const st = (
  id: ProviderStatus["id"],
  models: (string | [string, string])[],
  over: Partial<ProviderStatus> = {},
): ProviderStatus => ({
  id,
  name: id,
  enabled: true,
  state: "available",
  models: models.map(model),
  detail: null,
  account: null,
  baseUrl: null,
  hasKey: null,
  ...over,
});
const none: Tiers = { fast: null, standard: null, deep: null };
const statuses = [
  st("antigravity", [["Gemini 4 Neon", "Low"], ["Gemini 4 Neon", "Medium"], ["Gemini 4 Neon", "High"], "Gemini Flash"]),
  st("claude", ["Sonnet", "Opus"]),
  st("codex", [["GPT", "Low"]], { enabled: false }),
  st("openai", ["llama3:8b"], { state: "error" }),
];

describe("the menu: provider, then model", () => {
  const menu = tierMenu(statuses, none, "fast");
  it("lists only providers that are on and available, in the order given", () =>
    expect(menu.providers.map((p) => p.name)).toEqual(["Antigravity", "Claude"]));
  it(
    "a model offered at several levels is one entry, choosing it picks High, and its levels are listed " +
      "as the provider lists them",
    () => {
      expect(menu.providers[0]!.entries[0]).toMatchObject({
        label: "Gemini 4 Neon",
        usual: { provider: "antigravity", model: "gemini-4-neon-high" },
      });
      expect(menu.providers[0]!.entries[0]!.levels.map((l) => l.label)).toEqual(["Low", "Medium", "High"]);
    },
  );
  it("a model with no level is one entry with no levels; with no High the usual level is the middle one", () => {
    expect(menu.providers[0]!.entries[1]).toMatchObject({ label: "Gemini Flash", levels: [] });
    const m = tierMenu(
      [
        st("codex", [
          ["X", "Low"],
          ["X", "Medium"],
          ["X", "XHigh"],
          ["X", "Max"],
        ]),
      ],
      none,
      "standard",
    ).providers[0]!.entries[0]!;
    expect(m.usual.model).toBe("x-medium");
  });
  it("a name that only looks like a level is a model of its own", () => {
    expect(tierMenu([st("openai", ["Mixtral (High)"])], none, "standard").providers[0]!.entries[0]).toMatchObject({
      label: "Mixtral (High)",
      levels: [],
    });
  });
});

describe("the thinking level select", () => {
  const choice = { provider: "antigravity", model: "gemini-4-neon-medium" } as const;
  it("offers the levels of the chosen model, whichever level is chosen", () => {
    expect(levelsOf(tierMenu(statuses, { ...none, deep: choice }, "deep"), choice).map((l) => l.label)).toEqual([
      "Low",
      "Medium",
      "High",
    ]);
  });
  it("offers nothing for a model with no levels, no choice, or a choice no provider offers", () => {
    expect(levelsOf(tierMenu(statuses, none, "deep"), { provider: "antigravity", model: "gemini-flash" })).toEqual([]);
    expect(levelsOf(tierMenu(statuses, none, "deep"), null)).toEqual([]);
    expect(levelsOf(tierMenu(statuses, none, "deep"), { provider: "codex", model: "gone" })).toEqual([]);
  });
});

describe("Same as Standard", () => {
  it("is offered for Fast and Deep, not for Standard", () => {
    expect([
      tierMenu(statuses, none, "fast").same,
      tierMenu(statuses, none, "deep").same,
      tierMenu(statuses, none, "standard").same,
    ]).toEqual([true, true, false]);
  });
  it("a tier with no model of its own reads Same as Standard; Standard with none reads Choose a model", () => {
    expect([tierSummary(statuses, none, "fast"), tierSummary(statuses, none, "standard")]).toEqual([
      SAME_AS_STANDARD,
      CHOOSE_A_MODEL,
    ]);
  });
});

describe("a saved choice", () => {
  it("reads as the model's name and its provider", () =>
    expect(tierSummary(statuses, { ...none, standard: { provider: "claude", model: "opus" } }, "standard")).toBe(
      "Opus · Claude",
    ));
  it("leaves the thinking level to the level select", () =>
    expect(
      tierSummary(statuses, { ...none, fast: { provider: "antigravity", model: "gemini-4-neon-high" } }, "fast"),
    ).toBe("Gemini 4 Neon · Antigravity"));
  it("is not repeated in the menu while a provider offers it", () =>
    expect(
      tierMenu(statuses, { ...none, standard: { provider: "claude", model: "opus" } }, "standard").kept,
    ).toBeNull());
  it(
    "stays, first, when none offers it, and is marked unavailable once the providers have answered, " + "not before",
    () => {
      const gone: Tiers = { ...none, deep: { provider: "codex", model: "gpt-low" } };
      expect(tierMenu(statuses, gone, "deep").kept).toEqual({
        choice: gone.deep,
        label: "GPT (Low) · Codex",
        unavailable: true,
      });
      expect(tierMenu(null, gone, "deep").kept?.unavailable).toBe(false);
    },
  );
});

describe("a model as the activity pill names it", () => {
  it("is the provider, then the model's name as its provider lists it (else its id with a capital)", () => {
    const statuses = [
      {
        id: "codex",
        name: "Codex",
        enabled: true,
        state: "available",
        models: [{ id: "gpt-5.5@high", name: "GPT-5.5 (High)" }],
        detail: null,
        account: null,
        baseUrl: null,
        hasKey: null,
      },
    ] as const;
    expect(shortModel(statuses, { provider: "codex", model: "gpt-5.5@high" })).toBe("Codex GPT-5.5 (High)");
    expect(shortModel(null, { provider: "claude", model: "sonnet" })).toBe("Claude Sonnet");
  });
});
