import { describe, expect, it } from "vitest";
import type { ModelInfo, ProviderStatus, Tier, Tiers } from "../port";
import { shortModel, CHOOSE_A_MODEL, SAME_AS_STANDARD, tierRows } from "./tiers";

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

/** The row of `tier` with `tiers` saved. */
const rowOf = (s: readonly ProviderStatus[] | null, tiers: Tiers | null, tier: Tier) =>
  tierRows(s, tiers).rows.find((r) => r.tier === tier)!;
/** The menu entries of the first provider `s` lists, for a Standard with nothing saved. */
const entriesOf = (s: readonly ProviderStatus[]) => rowOf(s, none, "standard").menu.providers[0]!.choices;

describe("the rows", () => {
  it("are Fast, Standard and Deep, in that order, with their words", () =>
    expect(tierRows(statuses, none).rows.map((r) => [r.tier, r.label])).toEqual([
      ["fast", "Fast"],
      ["standard", "Standard"],
      ["deep", "Deep"],
    ]));
  it("say nothing answers while Standard has no model, once the providers are known, read or not", () => {
    expect(tierRows(statuses, none).nothingAnswers).toBe(true);
    expect(tierRows(statuses, null).nothingAnswers).toBe(true);
    expect(tierRows(null, none).nothingAnswers).toBe(false);
    expect(tierRows(statuses, { ...none, standard: { provider: "claude", model: "opus" } }).nothingAnswers).toBe(false);
  });
});

describe("the menu: provider, then model", () => {
  const menu = rowOf(statuses, none, "fast").menu;
  it("lists only providers that are on and available, in the order given", () =>
    expect(menu.providers.map((p) => p.name)).toEqual(["Antigravity", "Claude"]));
  it(
    "a model offered at several levels is one entry, choosing it picks High, and its levels are listed " +
      "as the provider lists them",
    () => {
      expect(menu.providers[0]!.choices[0]).toMatchObject({
        label: "Gemini 4 Neon",
        value: { provider: "antigravity", model: "gemini-4-neon-high" },
      });
      const deep = { provider: "antigravity", model: "gemini-4-neon-low" } as const;
      expect(rowOf(statuses, { ...none, deep }, "deep").levels.map((l) => l.label)).toEqual(["Low", "Medium", "High"]);
    },
  );
  it("a model with no level is one entry with no levels; with no High the usual level is the middle one", () => {
    expect(menu.providers[0]!.choices[1]).toMatchObject({ label: "Gemini Flash" });
    const flash = { provider: "antigravity", model: "gemini-flash" } as const;
    expect(rowOf(statuses, { ...none, deep: flash }, "deep").levels).toEqual([]);
    const [x] = entriesOf([
      st("codex", [
        ["X", "Low"],
        ["X", "Medium"],
        ["X", "XHigh"],
        ["X", "Max"],
      ]),
    ]);
    expect(x!.value?.model).toBe("x-medium");
  });
  it("a name that only looks like a level is a model of its own", () => {
    const mixtral = [st("openai", ["Mixtral (High)"])];
    const [entry] = entriesOf(mixtral);
    expect(entry!.label).toBe("Mixtral (High)");
    expect(rowOf(mixtral, { ...none, standard: entry!.value }, "standard").levels).toEqual([]);
  });
  it("marks the choice now: Same as Standard, the model at any of its levels, or the kept choice", () => {
    expect(rowOf(statuses, none, "fast").chosen).toBe("same");
    const medium = { provider: "antigravity", model: "gemini-4-neon-medium" } as const;
    expect(rowOf(statuses, { ...none, fast: medium }, "fast").chosen).toBe(menu.providers[0]!.choices[0]!.key);
    expect(rowOf(statuses, { ...none, fast: { provider: "codex", model: "gone" } }, "fast").chosen).toBe("kept");
  });
});

describe("the thinking level select", () => {
  const choice = { provider: "antigravity", model: "gemini-4-neon-medium" } as const;
  it("offers the levels of the chosen model, whichever level is chosen, and marks the one chosen", () => {
    const row = rowOf(statuses, { ...none, deep: choice }, "deep");
    expect(row.levels.map((l) => l.label)).toEqual(["Low", "Medium", "High"]);
    expect(row.levels[1]!.value).toEqual(choice);
    expect(row.level).toBe("Medium");
  });
  it("offers nothing for a model with no levels, no choice, or a choice no provider offers", () => {
    const flash = { provider: "antigravity", model: "gemini-flash" } as const;
    expect(rowOf(statuses, { ...none, deep: flash }, "deep")).toMatchObject({ levels: [], level: null });
    expect(rowOf(statuses, none, "deep")).toMatchObject({ levels: [], level: null });
    const gone = { provider: "codex", model: "gone" } as const;
    expect(rowOf(statuses, { ...none, deep: gone }, "deep")).toMatchObject({ levels: [], level: null });
  });
});

describe("Same as Standard", () => {
  it("is offered for Fast and Deep, not for Standard, and saves no model of the tier's own", () => {
    const same = { key: "same", label: SAME_AS_STANDARD, value: null };
    expect(tierRows(statuses, none).rows.map((r) => r.menu.same)).toEqual([same, null, same]);
  });
  it("a tier with no model of its own reads Same as Standard; Standard with none reads Choose a model", () => {
    expect([rowOf(statuses, none, "fast").summary, rowOf(statuses, null, "standard").summary]).toEqual([
      SAME_AS_STANDARD,
      CHOOSE_A_MODEL,
    ]);
  });
});

describe("a saved choice", () => {
  const opus: Tiers = { ...none, standard: { provider: "claude", model: "opus" } };
  it("reads as the model's name and its provider", () =>
    expect(rowOf(statuses, opus, "standard").summary).toBe("Opus · Claude"));
  it("leaves the thinking level to the level select", () =>
    expect(
      rowOf(statuses, { ...none, fast: { provider: "antigravity", model: "gemini-4-neon-high" } }, "fast").summary,
    ).toBe("Gemini 4 Neon · Antigravity"));
  it("is not repeated in the menu while a provider offers it", () =>
    expect(rowOf(statuses, opus, "standard").menu.kept).toBeNull());
  it(
    "stays, first, when none offers it, and is marked unavailable once the providers have answered, " + "not before",
    () => {
      const gone: Tiers = { ...none, deep: { provider: "codex", model: "gpt-low" } };
      expect(rowOf(statuses, gone, "deep").menu.kept).toEqual({
        key: "kept",
        label: "GPT (Low) · Codex",
        value: gone.deep,
        unavailable: true,
      });
      expect(rowOf(null, gone, "deep").menu.kept?.unavailable).toBe(false);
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
