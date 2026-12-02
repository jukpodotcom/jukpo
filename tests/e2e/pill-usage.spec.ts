/**
 * The activity pill: always there, quiet when idle, with one clock while the model works; its list; "✓ Lesson ready";
 * the setting that turns it off. The Usage popover from the sidebar, with the fake plans.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakePlans, fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { bare, open } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

/** What the fake `claude` reports for its plan: a session 42% used, a week 70% used. */
const USAGE = {
  five_hour: { utilization: 42, resets_at: new Date(Date.now() + 3.5 * 3_600_000).toISOString() },
  seven_day: { utilization: 70, resets_at: new Date(Date.now() + 4.2 * 86_400_000).toISOString() },
};

async function start(scratch: string) {
  // A model that thinks for a few seconds before it writes, so the clock is seen to count.
  const model = await fakeSpacesModel(scratch, 0, 4000);
  await model.claude.configure({ ...(await model.claude.config()), usage: USAGE });
  await fakePlans(join(scratch, "fakebin"));
  return launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      // Deep on Codex and one task on Antigravity: three providers in use.
      const file = join(h, "settings.json");
      const settings = JSON.parse(await readFile(file, "utf8"));
      settings.models.tiers.deep = { provider: "codex", model: "gpt-5.5@low" };
      await writeFile(file, JSON.stringify(settings));
      await writeFile(
        join(h, "tasks.json"),
        JSON.stringify({
          format: 1,
          tasks: { "idea.explain": { model: { provider: "antigravity", model: "gemini-pro" } } },
        }),
      );
      // Nothing prepared ahead: the work the tests wait out is the lesson the learner starts, and its questions.
      await writeFile(join(h, "rules.json"), JSON.stringify({ background: false }));
      await seed(h, bare);
    },
  });
}

const pillSpace = (win: import("@playwright/test").Page) =>
  win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pill-space").trim());

test(
  "the pill is always there (quiet " +
    "when idle), with " +
    "one clock, opens " +
    "into the list, says the lesson " +
    "is ready, and can be turned off",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-pill-");
    const launched = await start(scratch);
    try {
      const win = await launched.app.firstWindow();
      const pill = win.getByTestId("activity-pill");
      await expect(win.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
      // Nothing runs: the pill is there, quiet.
      await expect(pill).toHaveText("Nothing running");
      await expect(pill).toHaveAttribute("data-state-working", "no");
      await expect.poll(() => pillSpace(win)).toBe("52px");

      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(pill.getByTestId("pill-line")).toHaveText("Writing the lesson for Vnodes", { timeout: 15_000 });
      // On the idea's own page the wait has its clock there: the pill says the phase, not the seconds again.
      await expect(pill.getByTestId("pill-phase")).toHaveText("thinking");
      await expect(pill.getByTestId("pill-model")).toHaveText("Claude Sonnet");
      // The notices rise above the pill while it shows; the band it floats over is always there. The pill sets the
      // space in an effect after it is drawn, so the space is waited for, not read the moment the pill appears.
      await expect.poll(() => pillSpace(win)).toBe("52px");
      await expect(win.getByTestId("pane-foot")).toHaveCount(1);
      // A screen reader hears what the learner asked for start, never the seconds.
      await expect(win.getByTestId("activity-announce")).toContainText("Started: Writing the lesson for Vnodes.");
      await expect(win.getByTestId("activity-announce")).not.toHaveText(/\d+ s\b/);

      // Opened from the keyboard: what runs, each asked for or prepared ahead.
      await pill.focus();
      await win.keyboard.press("Enter");
      const list = win.getByTestId("activity-list");
      await expect(list).toBeVisible();
      await expect(
        list.locator('[data-testid="activity-call"][data-outcome="running"]', { hasText: "Vnodes" }),
      ).toContainText("asked for · thinking");
      await win.keyboard.press("Escape");
      await expect(list).toHaveCount(0);
      await expect(pill).toBeFocused();

      // Away from the idea, the pill carries the one clock.
      await win.getByRole("button", { name: "Back to Space" }).click();
      await expect(pill.getByTestId("pill-phase")).toHaveText(/^\w+ · \d+ s$/, { timeout: 15_000 });

      // Work the learner waits for ends with a brief "Lesson ready", wherever they are.
      await expect(pill.getByTestId("pill-ended").filter({ hasText: "Lesson ready" })).toContainText("Vnodes", {
        timeout: 60_000,
      });
      // Once nothing runs, the pill is quiet again (nothing moves).
      await expect(pill).toHaveAttribute("data-state-working", "no", { timeout: 60_000 });
      // It says so: the call that just finished is not shown as if it still ran (no line, no phase, no clock).
      await expect(pill).toHaveText("Nothing running", { timeout: 10_000 });
      await expect(pill.getByTestId("pill-phase")).toHaveCount(0);
      await expect.poll(() => pillSpace(win)).toBe("52px");

      // Settings › Appearance turns it off.
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await win
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("button", { name: "Appearance" })
        .click();
      await win.getByRole("switch", { name: "Show the model’s activity" }).click();
      await expect
        .poll(
          async () =>
            JSON.parse(await readFile(join(launched.home, "appearance.json"), "utf8").catch(() => "{}")).activityPill,
        )
        .toBe(false);
      await expect(pill).toHaveCount(0);
      await expect.poll(() => pillSpace(win)).toBe("");
    } finally {
      await launched.close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

test(
  "the Usage button opens a card per " +
    "provider in use, each limit with its " +
    "use and reset, and one that reports " +
    "nothing; Settings " +
    "› Model opens it too",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-usage-");
    const launched = await start(scratch);
    try {
      const win = await launched.app.firstWindow();
      await win.getByTestId("usage-button").click();
      const usage = win.getByTestId("usage-popover");
      await expect(usage.getByRole("heading", { name: "Usage" })).toBeVisible();
      const claude = usage.getByTestId("usage-card-claude");
      await expect(claude.getByTestId("usage-plan-claude")).toHaveText("max");
      await expect(claude.getByTestId("usage-limit")).toHaveCount(2);
      await expect(claude.getByTestId("usage-limit").first()).toContainText(/Session42% used.*resets in 3h \d+m · \d/);
      await expect(usage.getByTestId("usage-card-codex")).toContainText("Credits");
      await expect(usage.getByTestId("usage-none-antigravity")).toHaveText("Usage not reported by Antigravity");
      await claude.getByRole("button", { name: "Refresh Claude" }).click();
      await usage.getByRole("button", { name: "Close" }).click();
      await expect(usage).toHaveCount(0);

      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
      await win.getByRole("button", { name: "Show usage" }).click();
      await expect(win.getByTestId("usage-card-claude")).toBeVisible();
    } finally {
      await launched.close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

test(
  "the pill names each call waiting " +
    "for a turn, prepared ahead, " +
    "with its Space, " +
    "and turns Prepare " +
    "ahead off and on with Settings",
  async () => {
    test.setTimeout(120_000);
    const scratch = await scratchDir("jukpo-e2e-pill-queue-");
    // A model that thinks for a while, and two calls at once: one slot is the learner's, so the lessons prepared ahead
    // wait in line.
    const model = await fakeSpacesModel(scratch, 0, 15_000);
    const launched = await launch({
      env: model.env,
      before: async (h) => {
        await model.choose(h);
        await writeFile(join(h, "rules.json"), JSON.stringify({ callsAtOnce: 2, background: true }));
        await seed(h, async (s) => {
          await s.space("Hashing", { Partitioning: ["Arcs", "Spread", "Vnodes"] }, Date.now() - 10 * 86_400_000);
          await s.space("Optics", { Light: ["Refraction", "Reflection", "Lenses"] }, Date.now() - 10 * 86_400_000);
        });
      },
    });
    const rules = async () =>
      JSON.parse(await readFile(join(launched.home, "rules.json"), "utf8")) as { background: boolean };
    try {
      const win = await launched.app.firstWindow();
      const pill = win.getByTestId("activity-pill");
      // Optics's page prepares its next lesson ahead, in the one slot such work has; Hashing's then waits for it. Back
      // on Optics.
      await win.locator('aside [data-space="Optics"]').click();
      await expect(win.getByTestId("space-title")).toHaveText("Optics");
      await expect(pill).toContainText("Refraction", { timeout: 15_000 });
      await win.locator('aside [data-space="Hashing"]').click();
      await expect(win.getByTestId("space-title")).toHaveText("Hashing");
      await win.locator('aside [data-space="Optics"]').click();
      await expect(win.getByTestId("space-title")).toHaveText("Optics");
      await pill.click();
      const list = win.getByTestId("activity-list");
      const waiting = list.getByTestId("activity-waiting").getByRole("button");
      await expect(waiting).toHaveText(/\d+ more waiting for a turn/, { timeout: 20_000 });
      await expect(waiting).toHaveAttribute("aria-expanded", "false");
      // The heading says what runs and what waits apart.
      await expect(list.getByTestId("activity-heading")).toHaveText(/^\d+ running · \d+ waiting$/);
      await waiting.focus();
      await win.keyboard.press("Enter");
      await expect(waiting).toHaveAttribute("aria-expanded", "true");
      // Another Space's call: in the feed's words, prepared ahead, its Space named (it waits behind the Space on
      // screen's).
      const hashing = list.getByTestId("activity-queued").filter({ hasText: "in Hashing" }).first();
      await expect(hashing).toContainText("Writing the lesson for Arcs", { timeout: 20_000 });
      await expect(hashing).toContainText("prepared ahead · in Hashing");
      // The Space on screen's own calls do not name it.
      await expect(list.getByTestId("activity-queued").filter({ hasText: "in Optics" })).toHaveCount(0);

      // The switch at the list's foot is Settings' own: off, the work prepared ahead that waits is no longer in line.
      const background = list.getByRole("switch", { name: "Prepare ahead" });
      await expect(background).toHaveAttribute("aria-checked", "true");
      await background.click();
      await expect(background).toHaveAttribute("aria-checked", "false");
      await expect.poll(async () => (await rules()).background).toBe(false);
      await expect(list.getByTestId("activity-waiting")).toHaveCount(0, { timeout: 10_000 });
      await win.keyboard.press("Escape");

      // Settings shows it at once, and turning it on there shows in the pill.
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
      const inSettings = win.getByRole("switch", { name: "Prepare ahead" });
      await expect(inSettings).toHaveAttribute("aria-checked", "false");
      await inSettings.click();
      await expect(inSettings).toHaveAttribute("aria-checked", "true");
      await expect.poll(async () => (await rules()).background).toBe(true);
      await win.locator('aside [data-space="Hashing"]').click();
      await expect(pill).toBeVisible({ timeout: 15_000 });
      await pill.click();
      await expect(list.getByRole("switch", { name: "Prepare ahead" })).toHaveAttribute("aria-checked", "true");
    } finally {
      await launched.close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

const savedLeaves = async (home: string) =>
  JSON.parse(await readFile(join(home, "appearance.json"), "utf8").catch(() => "{}")).leaves;
const toAppearance = async (win: import("@playwright/test").Page) => {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Appearance" }).click();
};

test(
  "leaves fall once when work " +
    "finishes, the Appearance switch " +
    "removes them and " +
    "the choice persists, " +
    "and reduced motion shows none",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-leaves-");
    const launched = await start(scratch);
    let relaunched: Awaited<ReturnType<typeof start>> | null = null;
    try {
      const win = await launched.app.firstWindow();
      const pill = win.getByTestId("activity-pill");
      const leaves = win.getByTestId("pill-leaves");
      await expect(pill).toBeVisible();
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(pill.getByTestId("pill-line")).toBeVisible({ timeout: 15_000 });
      // When the work ends and the pill is quiet again, three leaves fall.
      await expect(leaves.getByTestId("pill-leaf")).toHaveCount(3, { timeout: 90_000 });
      await toAppearance(win);
      await win.getByRole("switch", { name: "Falling leaves" }).click();
      await expect(leaves).toHaveCount(0);
      await expect.poll(() => savedLeaves(launched.home)).toBe(false);
      await win.getByRole("switch", { name: "Falling leaves" }).click();
      await expect(leaves.getByTestId("pill-leaf")).toHaveCount(3);
      // Reduce motion overrides the switch.
      await win.getByRole("switch", { name: "Reduce motion" }).click();
      await expect(leaves).toHaveCount(0);
      await expect(win.getByRole("switch", { name: "Falling leaves" })).toBeChecked();
      await win.getByRole("switch", { name: "Reduce motion" }).click();
      await win.getByRole("switch", { name: "Falling leaves" }).click();
      await expect.poll(() => savedLeaves(launched.home)).toBe(false);
      // A restart: a fresh window on the device folder's saved choices.
      const saved = await readFile(join(launched.home, "appearance.json"), "utf8");
      await launched.close();
      relaunched = await launch({ before: (h) => writeFile(join(h, "appearance.json"), saved) });
      const again = await relaunched.app.firstWindow();
      await expect(again.getByTestId("activity-pill")).toBeVisible();
      await toAppearance(again);
      await expect(again.getByRole("switch", { name: "Falling leaves" })).not.toBeChecked();
    } finally {
      await (relaunched ?? launched).close().catch(() => undefined);
      await rm(scratch, { recursive: true, force: true });
    }
  },
);
