/**
 * History: a day of the activity grid opens History at that day (a Space's from its page, every Space's from
 * Home), "Show all history" opens every day, the switch shows the answers or the changes, an answer's row opens
 * its idea and Back returns to History as it was, "Show earlier" pages back, and all of it by keyboard too.
 */
import { expect, test, type Page } from "@playwright/test";
import type { AreaId, IdeaId, KeyPointId, SpaceId } from "../../src/core";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { shot, space, tabTo, windowUp } from "../support/ui";

/**
 * Noon on this computer's calendar, `ago` days back: the seed writes in this machine's offset, so the day is the one
 * the grid shows.
 */
const noon = (ago: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ago);
  return d.getTime();
};
const dayOf = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** The days answered on, newest first: 20 of them, so a page of 14 leaves some for "Show earlier". */
const ANSWERED = Array.from({ length: 20 }, (_, i) => i + 1);
const WORDS = "Light slows down in glass.\nSo it bends toward the normal.";

async function seeded(home: string) {
  await seed(home, async (s) => {
    const optics = (await s.space("Optics", { Light: ["Refraction", "Reflection"] }, noon(30))) as SpaceId;
    await s.space("Baking", { Bread: ["Proofing"] }, noon(25));
    const handle = s.record.space(optics);
    const state = await handle.state();
    const idea = state.areas[0]!.ideas[0]!;
    const kp = idea.keyPoints[0]!.id as KeyPointId;
    for (const ago of ANSWERED) {
      s.clock.now = noon(ago);
      const id = await handle.evidence.recordAttempt({
        idea: idea.id as IdeaId,
        keyPoints: [kp],
        question: "q_000000000001",
        prompt: "Why does light bend?",
        form: "typed",
        answer: { text: WORDS },
        counts: "cold",
        via: "sitting",
        grades: [{ by: { kind: "learner" }, points: { [kp]: { mark: "gotIt" } } }],
      } as never);
      await handle.evidence.addGrade(id, {
        by: { kind: "model", provider: "claude-code", model: "m" },
        points: { [kp]: { mark: "gotIt", quote: "Light slows down in glass" } },
      });
    }
    // A change on an answered day: that day has both.
    s.clock.now = noon(1) + 3600_000;
    await handle.outline.set(state.areas[0]!.id as AreaId, { title: "Light and lenses" });
  });
}

const days = (win: Page) => win.getByTestId("history").locator("section[data-day]");
const cell = (win: Page, day: string) => win.getByTestId("activity").locator(`button[data-day="${day}"]`);
const openSpace = async (win: Page, title: string) => {
  await space(win, title).getByRole("button").first().click();
  await expect(win.getByTestId("space-title")).toHaveText(title);
};

test(
  "a day of the grid opens History at " +
    "that day, a Space's from its page " +
    "and every Space's " +
    "from Home; picking " +
    "it again, or ×, shows every day",
  async () => {
    const { app, close } = await launch({ before: seeded });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await openSpace(win, "Optics");
      const yesterday = dayOf(noon(1));
      // A day with nothing is not a button; a day with something says what it had.
      await expect(win.getByTestId("activity").locator(`[data-day="${dayOf(noon(40))}"]`)).not.toHaveAttribute(
        "type",
        "button",
      );
      // A tooltip opens on the pointer moving over its cell: if the grid drew again under a still pointer, move off and
      // on again.
      await expect(async () => {
        await win.mouse.move(0, 0);
        await cell(win, yesterday).hover();
        await expect(win.getByRole("tooltip")).toContainText(/1 answer, 1 change$/, { timeout: 2000 });
      }).toPass();
      await cell(win, yesterday).click();

      await expect(win.getByTestId("history-title")).toContainText("Optics");
      await expect(win.getByTestId("history-day")).toBeVisible();
      await expect(days(win)).toHaveCount(1);
      await expect(days(win).first()).toHaveAttribute("data-day", yesterday);
      await expect(cell(win, yesterday)).toHaveAttribute("aria-pressed", "true");
      await shot(win, "history-space-day");

      // The same day again shows every day.
      await cell(win, yesterday).click();
      await expect(win.getByTestId("history-day")).toHaveCount(0);
      await expect(days(win)).toHaveCount(14);
      // × does too.
      await cell(win, dayOf(noon(3))).click();
      await expect(days(win)).toHaveCount(1);
      await win.getByRole("button", { name: "Show every day" }).click();
      await expect(days(win)).toHaveCount(14);

      // Home's grid: every Space's History at that day, each line with its Space's tile and name.
      await win.locator("aside").getByRole("button", { name: "Home", exact: true }).click();
      await cell(win, dayOf(noon(25))).click();
      await expect(win.getByTestId("history-title")).toContainText("Home");
      await expect(days(win)).toHaveCount(1);
      await expect(win.getByTestId("history-space").first()).toContainText("Baking");
      await expect(win.getByTestId("history-space").first().locator("[data-tile]")).toHaveCount(1);
      await win.getByRole("button", { name: "Show every day" }).click();
      await expect(days(win)).toHaveCount(14);
      await shot(win, "history-all-spaces");
      // Home's "Show all history" too.
      await win.getByTestId("history-title").getByRole("button").click();
      await win.getByRole("button", { name: "Show all history" }).click();
      await expect(days(win)).toHaveCount(14);
      await expect(win.getByTestId("history-day")).toHaveCount(0);
    } finally {
      await close();
    }
  },
);

test(
  "Show all history opens every day, a " +
    "page at a time with month headings; the " +
    "switch shows answers or changes; an " +
    "answer row opens its " +
    "idea and Back returns",
  async () => {
    const { app, close } = await launch({ before: seeded });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await openSpace(win, "Optics");
      await win.getByRole("button", { name: "Show all history" }).click();
      await expect(days(win)).toHaveCount(14);
      // Every month shown is headed once, newest first.
      const months = await win
        .getByTestId("history")
        .locator("section[data-month]")
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-month")));
      expect(months.length).toBeGreaterThanOrEqual(1);
      expect([...months].sort().reverse()).toEqual(months);
      await win.getByRole("button", { name: "Show earlier" }).click();
      // 20 answered days and the day the Space was made.
      await expect(days(win)).toHaveCount(21);
      await expect(win.getByRole("button", { name: "Show earlier" })).toHaveCount(0);

      // An answer is a row: the idea, the kind of question, how it went, and the learner's words, the first line until
      // "more".
      const answer = win.locator("[data-answer]").first();
      await expect(answer).toContainText("Refraction");
      await expect(answer.getByTestId("answer-asked")).toHaveText("Recall");
      await expect(answer.getByTestId("answer-result")).toHaveText("Correct");
      await expect(answer.getByTestId("answer-words")).toHaveText("Light slows down in glass.");
      await answer.getByRole("button", { name: "more" }).click();
      await expect(answer.getByTestId("answer-words")).toHaveText(WORDS);

      // The switch.
      await win.getByRole("radio", { name: "Changes" }).click();
      await expect(win.locator("[data-answer]")).toHaveCount(0);
      await expect(win.getByTestId("history")).toContainText("Area renamed from “Light” to “Light and lenses”");
      await win.getByRole("radio", { name: "Answers" }).click();
      await expect(win.locator('[data-history-kind]:not([data-history-kind="answer"])')).toHaveCount(0);
      await expect(days(win)).toHaveCount(14);
      await shot(win, "history-space-answers");

      // A row opens its idea; Back returns to History as it was: the switch, the page.
      await win.getByRole("button", { name: "Show earlier" }).click();
      await expect(days(win)).toHaveCount(20);
      await win.locator("[data-answer]").last().getByRole("button").first().click();
      await expect(win.getByTestId("idea-title")).toHaveText("Refraction");
      await win.getByRole("button", { name: "Back to History" }).click();
      await expect(win.getByRole("radio", { name: "Answers" })).toBeChecked();
      await expect(days(win)).toHaveCount(20);
      const scroller = win.getByTestId("history").evaluateHandle((el) => el.closest('[data-testid="page-body"]')!);
      await expect.poll(async () => (await scroller).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await close();
    }
  },
);

test(
  "by keyboard: Tab reaches a " +
    "day of the grid, Enter opens " +
    "History there, and the switch " +
    "and rows are " +
    "reached the same way",
  async () => {
    const { app, close } = await launch({ before: seeded });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await openSpace(win, "Optics");
      // "Show all history" sits just before the grid: the next Tab is the grid's first day with something, the day the
      // Space was made.
      await win.getByRole("button", { name: "Show all history" }).focus();
      await tabTo(win, /· 3 changes$/, 1);
      await expect(cell(win, dayOf(noon(30)))).toBeFocused();
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("history-day")).toBeVisible();
      await expect(days(win)).toHaveCount(1);
      await expect(days(win).first()).toHaveAttribute("data-day", dayOf(noon(30)));
      // From the top of the page: the switch, then the chip's ×, then the grid's days, then the rows.
      await win.getByTestId("history-title").getByRole("button").focus();
      await tabTo(win, "Show every day");
      await win.keyboard.press("Enter");
      await expect(days(win)).toHaveCount(14);
      await tabTo(win, /^Refraction · Recall · Correct/, 120);
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("idea-title")).toHaveText("Refraction");
    } finally {
      await close();
    }
  },
);
