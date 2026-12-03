import { describe, expect, it } from "vitest";
import { checkWarning, countLine, taskRows } from "./customize";
import { TASKS } from "../tasks";
import { CONTRACT_HEAD } from "./tasks";
import type { ProviderStatus, Tiers } from "../port";

const claude = (model: string) => ({ provider: "claude", model }) as const;
const tiers: Tiers = { fast: claude("haiku"), standard: claude("sonnet"), deep: null };
const status = (id: ProviderStatus["id"], models: { id: string; name: string }[]): ProviderStatus => ({
  id,
  name: id,
  enabled: true,
  state: "available",
  models,
  detail: null,
  account: null,
  baseUrl: null,
  hasKey: null,
});
const statuses = [
  status("claude", [
    { id: "sonnet", name: "Sonnet 5.5" },
    { id: "opus", name: "Opus 5.5" },
  ]),
  status("codex", [
    { id: "g@low", name: "GPT-5.5 (Low)" },
    { id: "g@high", name: "GPT-5.5 (High)" },
  ]),
];
const row = (settings: Parameters<typeof taskRows>[3], id: string) =>
  taskRows(TASKS, statuses, tiers, settings)
    .flatMap((g) => g.rows)
    .find((r) => r.task.id === id)!;

describe("the task list", () => {
  it(
    "lists the groups in order, and each task where it runs: its tier and the model that answers " +
      "(Standard's for a tier with none)",
    () => {
      expect(taskRows(TASKS, statuses, tiers, {}).map((g) => g.label)).toEqual([
        "Planning a Space",
        "Teaching",
        "Questions",
        "Grading",
        "Tutor",
      ]);
      expect(row({}, "bridge.suggest")).toMatchObject({
        runsOn: "Fast · Haiku · Claude",
        choice: "Default (Fast)",
        modelChanged: false,
        instructionsChanged: false,
      });
      expect(row({}, "idea.check").runsOn).toBe("Deep · Sonnet 5.5 · Claude");
      expect(taskRows(TASKS, null, { fast: null, standard: null, deep: null }, {})[0]!.rows[0]!.runsOn).toBe(
        "Standard · no model yet",
      );
      expect(taskRows(TASKS, null, null, {})[0]!.rows[0]!.runsOn).toBe("Standard · no model yet");
    },
  );

  it("says what was changed: moved to a tier, a model of its own, instructions", () => {
    expect(row({ "idea.lesson": { model: "deep" } }, "idea.lesson")).toMatchObject({
      runsOn: "Moved to Deep · Sonnet 5.5 · Claude",
      choice: "Deep",
      modelChanged: true,
    });
    expect(row({ "idea.lesson": { model: { provider: "codex", model: "g@high" } } }, "idea.lesson")).toMatchObject({
      runsOn: "Its own model · GPT-5.5 (High) · Codex",
      choice: "GPT-5.5 (High) · Codex",
    });
    expect(row({ "idea.ask": { instructions: "Short." } }, "idea.ask")).toMatchObject({
      modelChanged: false,
      instructionsChanged: true,
    });
  });
});

describe("a task's model menu", () => {
  it("offers its own tier as the default, the other tiers, then each provider's models at each level", () => {
    const { menu } = row({}, "bridge.suggest");
    expect(menu.tiers.map((t) => [t.label, t.value])).toEqual([
      ["Default (Fast)", null],
      ["Standard", "standard"],
      ["Deep", "deep"],
    ]);
    expect(menu.providers.map((p) => p.choices.map((c) => c.label))).toEqual([
      ["Sonnet 5.5", "Opus 5.5"],
      ["GPT-5.5 (Low)", "GPT-5.5 (High)"],
    ]);
    expect(row({}, "bridge.suggest").chosen).toBe("default");
    expect(row({ "bridge.suggest": { model: "deep" } }, "bridge.suggest").chosen).toBe("tier:deep");
    expect(row({ "bridge.suggest": { model: claude("opus") } }, "bridge.suggest").chosen).toBe(
      menu.providers[0]!.choices[1]!.key,
    );
  });

  it("shows the fixed part a task is sent with: the line that says it holds, then the contract", () =>
    expect(row({}, "idea.lesson").fixed).toBe(`${CONTRACT_HEAD}\n\n${TASKS.info("idea.lesson").prompt.contract}`));
  it("counts the instructions against the cap", () => expect(countLine("x".repeat(1204))).toBe("1,204 / 8,000"));
});

describe("the check moved onto the writer's provider", () => {
  it("says nothing unless the check was moved, or when it is on another provider", () => {
    expect(checkWarning(TASKS, statuses, tiers, {}, "idea.check")).toBeNull();
    expect(
      checkWarning(
        TASKS,
        statuses,
        tiers,
        { "idea.check": { model: { provider: "codex", model: "g" } } },
        "idea.check",
      ),
    ).toBeNull();
  });
  it(
    "says another tier's model checks when one is elsewhere, and that the check is not independent " + "when none is",
    () => {
      const elsewhere: Tiers = { ...tiers, deep: { provider: "codex", model: "g" } };
      expect(checkWarning(TASKS, statuses, elsewhere, { "idea.check": { model: "fast" } }, "idea.check")).toMatch(
        /also writes the lessons.*another provider will check instead/,
      );
      expect(checkWarning(TASKS, statuses, tiers, { "idea.check": { model: "fast" } }, "idea.check")).toMatch(
        /not independently checked/,
      );
    },
  );
  it("passes over a provider that is turned off, as the check itself does: then no tier is elsewhere", () => {
    const elsewhere: Tiers = { ...tiers, deep: { provider: "codex", model: "g@high" } };
    const off = statuses.map((s) => (s.id === "codex" ? { ...s, enabled: false } : s));
    const check = (st: typeof statuses) =>
      taskRows(TASKS, st, elsewhere, { "idea.check": { model: claude("opus") } })
        .flatMap((g) => g.rows)
        .find((r) => r.task.id === "idea.check")!.warning;
    expect(check(statuses)).toMatch(/another provider will check instead/);
    expect(check(off)).toMatch(/not independently checked/);
  });
});

describe("more of what a row says", () => {
  it("the check warning shows when the lesson writer was moved onto the check's provider too", () => {
    const split: Tiers = { fast: claude("haiku"), standard: claude("sonnet"), deep: { provider: "codex", model: "g" } };
    expect(checkWarning(TASKS, statuses, split, {}, "idea.check")).toBeNull();
    expect(
      checkWarning(
        TASKS,
        statuses,
        split,
        { "idea.lesson": { model: { provider: "codex", model: "g2" } } },
        "idea.check",
      ),
    ).toMatch(/Codex, which also writes the lessons/);
    // Only a task that checks another's work can warn.
    expect(
      checkWarning(
        TASKS,
        statuses,
        split,
        { "idea.lesson": { model: { provider: "codex", model: "g2" } } },
        "idea.lesson",
      ),
    ).toBeNull();
  });

  it("a task's own model that cannot answer now says why; a tier's model is the tiers' business", () => {
    const off = statuses.map((s) => (s.id === "codex" ? { ...s, enabled: false } : s));
    const rowIn = (st: typeof statuses, settings: Parameters<typeof taskRows>[3], id: string) =>
      taskRows(TASKS, st, tiers, settings)
        .flatMap((g) => g.rows)
        .find((r) => r.task.id === id)!;
    expect(rowIn(off, { "idea.ask": { model: { provider: "codex", model: "g@high" } } }, "idea.ask").warning).toMatch(
      /turned off/,
    );
    expect(
      rowIn(statuses, { "idea.ask": { model: { provider: "codex", model: "gone" } } }, "idea.ask").warning,
    ).toMatch(/no longer offers/);
    expect(
      rowIn(statuses, { "idea.ask": { model: { provider: "codex", model: "g@high" } } }, "idea.ask").warning,
    ).toBeNull();
    expect(rowIn(off, { "idea.ask": { model: "fast" } }, "idea.ask").warning).toBeNull();
  });

  it("the redraft follows the area draft's instructions", () => {
    const redraft = row({ "area.open": { instructions: "Small." } }, "area.redraft");
    expect(redraft.follows?.id).toBe("area.open");
    expect(redraft.instructionsChanged).toBe(true);
    expect(redraft.modelChanged).toBe(false);
  });
});
