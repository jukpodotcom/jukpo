/**
 * The activity pill and plan usage, both themes, into test-results/screens/13x-<name>-<graphite|paper>.png: the pill
 * while a lesson is written (on the idea's page, and away from it with its clock), its list opened upwards, "✓ Lesson
 * ready", a failure with its reason and Try again, the list with the calls waiting unfolded, a lesson part-written with
 * its ring and "card 2 of about 3", and its Prepare ahead switch, and the Usage popover from the sidebar's foot. Three
 * providers in use: Claude (a session at 100%, a week, a model's week, extra usage off), Codex (a session and a week,
 * its credits) and Antigravity, which reports nothing.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { LESSON_MARKER } from "../../src/core/teaching";
import { lessonReply } from "../../src/core/teaching/fixtures";
import { fakePlans, fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { bare, open } from "../support/ring";
import { seed } from "../support/seed";
import { THEMES, scaled } from "../support/screens";
import { scratchDir } from "../support/scratch";

const iso = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const USAGE = {
  five_hour: { utilization: 100, resets_at: iso(2.55) },
  seven_day: { utilization: 63, resets_at: iso(100) },
  seven_day_opus: { utilization: 31, resets_at: iso(100) },
  extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: null },
};

async function snap(win: Page, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/${name}-${theme}.png` });
}
const rest = async (win: Page) => {
  await win.mouse.move(1400, 300);
  await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

/** A lesson's reply up to a few words into its third card: two cards whole, and one begun that never ends. */
const partWritten = (): string[] => {
  const text = lessonReply();
  const cut = text.indexOf("Card 3 begins") + 6;
  return Array.from({ length: 6 }, (_, i) => text.slice(Math.floor((cut * i) / 6), Math.floor((cut * (i + 1)) / 6)));
};

/**
 * The window with the fake model (thinking `think` ms before it writes; a lesson that fails, if `fail`; every lesson
 * stopped part-way through its third card, if `partWritten`), in `scheme`; `seeded` in place of the one bare Space, and
 * `rules` in the device folder, if given.
 */
async function withModel(
  scheme: "dark" | "light",
  options: { think: number; fail?: string; partWritten?: boolean; seeded?: Parameters<typeof seed>[1]; rules?: object },
  use: (win: Page) => Promise<void>,
) {
  const scratch = await scratchDir("jukpo-screens-status-");
  const model = await fakeSpacesModel(scratch, 10, options.think);
  const config = await model.claude.config();
  const first = options.fail
    ? [{ when: LESSON_MARKER, reply: [], error: options.fail }]
    : options.partWritten
      ? [{ when: LESSON_MARKER, reply: partWritten(), pieceDelayMs: 50, thinkMs: 0, hang: true }]
      : [];
  await model.claude.configure({
    ...config,
    usage: USAGE,
    ...(first.length > 0 ? { replies: [...first, ...(config.replies ?? [])] } : {}),
  });
  await fakePlans(join(scratch, "fakebin"));
  const before = async (h: string) => {
    await model.choose(h);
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
    if (options.rules) await writeFile(join(h, "rules.json"), JSON.stringify(options.rules));
    await seed(h, options.seeded ?? bare);
  };
  const { app, close } = await launch({ env: model.env, before });
  try {
    const win = await app.firstWindow();
    await scaled(app, win);
    await win.emulateMedia({ colorScheme: scheme });
    await use(win);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

for (const [scheme, theme] of THEMES) {
  test(`the idle pill, and a frame of the leaves that fall when work ends, in ${theme}`, async () => {
    await withModel(scheme, { think: 0 }, async (win) => {
      const pill = win.getByTestId("activity-pill");
      await expect(pill).toHaveText("Nothing running");
      await rest(win);
      await snap(win, "137-pill-idle", theme);
      // No work ahead, so nothing starts again and takes the leaves away.
      await pill.click();
      const background = win.getByTestId("activity-background").getByRole("switch", { name: "Prepare ahead" });
      await background.click();
      await expect(background).toHaveAttribute("aria-checked", "false");
      await win.keyboard.press("Escape");
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(win.getByTestId("pill-leaves").locator(".pill-leaf")).toHaveCount(3, { timeout: 30_000 });
      // A still frame of the burst: the leaves held part-way down at their faintest.
      await win.addStyleTag({
        content:
          ".pill-leaf { animation: none " +
          "!important; opacity: " +
          "0.3 !important; " +
          "transform: translate(0, 12px) " +
          "rotate(30deg) !important; }",
      });
      await rest(win);
      await snap(win, "138-pill-leaves-falling", theme);
    });
  });

  test(`the Usage popover, and the pill while lessons are written and its list, in ${theme}`, async () => {
    await withModel(scheme, { think: 60_000 }, async (win) => {
      await expect(win.getByTestId("activity-pill")).toHaveText("Nothing running");
      await win.getByTestId("usage-button").click();
      const usage = win.getByTestId("usage-popover");
      await expect(usage.getByTestId("usage-none-antigravity")).toBeVisible();
      await expect(usage.getByTestId("usage-card-codex").getByTestId("usage-limit")).toHaveCount(2);
      await expect(usage.getByTestId("usage-card-claude").getByTestId("usage-limit")).toHaveCount(3);
      await win.mouse.move(1400, 300);
      await snap(win, "130-usage-popover", theme);
      await win.keyboard.press("Escape");
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      const pill = win.getByTestId("activity-pill");
      await expect(pill.getByTestId("pill-line")).toHaveText("Writing the lesson for Vnodes", { timeout: 20_000 });
      await rest(win);
      await snap(win, "131-pill-on-the-ideas-page", theme);
      await win.getByRole("button", { name: "Back to Space" }).click();
      await expect(pill.getByTestId("pill-phase")).toHaveText(/ · ([3-9]|\d\d) s$/, { timeout: 20_000 });
      await rest(win);
      await snap(win, "132-pill-with-its-clock", theme);
      await pill.click();
      await expect(win.getByTestId("activity-list")).toBeVisible();
      await win.mouse.move(1400, 300);
      await snap(win, "133-pill-list-open", theme);
    });
  });

  test(
    `the pill's list with the calls ` +
      `waiting unfolded ` +
      `(prepared ahead, ` +
      `the Space on screen's) and the ` +
      `Prepare ahead switch, in ${theme}`,
    async () => {
      const days = Date.now() - 10 * 86_400_000;
      const seeded: Parameters<typeof seed>[1] = async (s) => {
        await s.space("Hashing", { Partitioning: ["Arcs", "Spread", "Vnodes"] }, days);
        await s.space("Optics", { Light: ["Refraction", "Reflection", "Lenses"] }, days);
      };
      await withModel(
        scheme,
        { think: 60_000, partWritten: true, seeded, rules: { callsAtOnce: 2, background: true } },
        async (win) => {
          const pill = win.getByTestId("activity-pill");
          await win.locator('aside [data-space="Hashing"]').click();
          await expect(pill).toBeVisible({ timeout: 20_000 });
          await win.locator('aside [data-space="Optics"]').click();
          await pill.click();
          const list = win.getByTestId("activity-list");
          await list.getByTestId("activity-waiting").getByRole("button").click({ timeout: 20_000 });
          // Hashing's lesson runs, prepared ahead, in its one slot; Optics's work, the Space on screen's, waits.
          const refraction = list
            .getByTestId("activity-queued")
            .filter({ hasText: "Writing the lesson for Refraction" });
          await expect(refraction).toContainText("prepared ahead", { timeout: 20_000 });
          const arcs = list.getByTestId("activity-call").filter({ hasText: "Arcs" });
          await expect(arcs).toContainText("prepared ahead");
          // Two cards of Arcs's lesson are whole: the ring is two thirds round, and the row says so in words.
          await expect(arcs).toContainText("card 2 of about 3", { timeout: 20_000 });
          await expect(arcs.getByTestId("activity-ring")).toHaveAttribute("data-done", "2");
          // The arc's ease to where it is, over.
          await win.evaluate(() =>
            Promise.all(
              document
                .getAnimations()
                .filter((a) => a instanceof CSSTransition)
                .map((a) => a.finished),
            ),
          );
          await win.mouse.move(1400, 300);
          await snap(win, "136-pill-list-waiting-unfolded", theme);
        },
      );
    },
  );

  test(`“Lesson ready”, then a failed call with its reason and Try again, in ${theme}`, async () => {
    await withModel(scheme, { think: 0 }, async (win) => {
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(win.getByTestId("pill-ended").filter({ hasText: "Lesson ready" })).toBeVisible({ timeout: 20_000 });
      await rest(win);
      await snap(win, "134-pill-lesson-ready", theme);
    });
    await withModel(scheme, { think: 0, fail: "You've reached your usage limit. It resets at 6pm." }, async (win) => {
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      const pill = win.getByTestId("activity-pill");
      await expect(pill.getByTestId("pill-ended")).toContainText("Couldn’t finish", { timeout: 20_000 });
      await pill.click();
      const list = win.getByTestId("activity-list");
      await expect(list.getByRole("button", { name: "Try again" }).first()).toBeVisible();
      await win.mouse.move(1400, 300);
      await snap(win, "135-pill-list-failed-try-again", theme);
    });
  });
}
