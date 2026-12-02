/**
 * The plan rail beside a step, both themes, into test-results/screens/: folded beside a lesson card, unfolded, an
 * answered question looked at again (with Try again under way), a sitting's rail one level up, and the thin line of a
 * narrow window.
 */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { DAY, ring } from "../support/ring";
import { THEMES, scaled } from "../support/screens";
import { seed } from "../support/seed";
import { sittingSpace } from "../support/sitting";

async function snap(win: Page, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/${name}-${theme}.png` });
}

const rail = (win: Page) => win.getByRole("navigation", { name: "Steps" });
const text = {
  opener: "Suppose a node joins a ring of four. Which keys have to move?",
  card: "### Each key has one owner\n\nOn a ring, each key belongs to the **first node clockwise** from it.",
  more: [
    "### Why so few keys move\n\nA new node takes over only the keys between it and the node before it.",
    "### The rest stay put\n\nEvery other key stays where it was, which is why the ring scales.",
  ],
} as const;

async function toIdea(win: Page) {
  await win.locator('[data-recent="Hashing"]').click();
  await win.locator("[data-area]").first().waitFor();
  const fold = win.getByRole("button", { name: "Show the ideas of Partitioning" });
  if (await fold.isVisible()) await fold.click();
  await win.locator("[data-idea-chip]").first().click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
}

for (const [scheme, theme] of THEMES) {
  test(`the plan rail beside a lesson, folded and unfolded, and narrow, in ${theme}`, async () => {
    const { app, close } = await launch({ before: (h) => seed(h, (s) => ring(s, { text })) });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await toIdea(win);
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await win.getByRole("button", { name: "Skip", exact: true }).click();
      await win.getByText("Right 1", { exact: true }).click();
      await win.getByRole("button", { name: "Next card" }).click();
      await expect(win.getByTestId("lesson-card")).toContainText("Why so few keys move");
      await win.mouse.move(1400, 880);
      await snap(win, "139-plan-rail-folded", theme);
      await win.getByTestId("plan-rail-panel").hover();
      await expect
        .poll(async () => (await win.getByTestId("plan-rail-panel").boundingBox())!.width)
        .toBeGreaterThan(200);
      await snap(win, "139-plan-rail-unfolded", theme);
      await rail(win)
        .getByRole("link", { name: /Card 1 ·/ })
        .click();
      await expect(win.getByTestId("looked-card")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "139-plan-rail-card-again", theme);
      await win.getByRole("button", { name: "Back to where you were" }).click();
      await scaled(app, win, 760, 700);
      await expect(win.getByTestId("plan-line")).toBeVisible();
      await snap(win, "139-plan-rail-narrow", theme);
    } finally {
      await close();
    }
  });

  test(`an answered question looked at again, and Try again, in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (h) => seed(h, (s) => ring(s, { text, readCardsAt: Date.now() - 2 * DAY })),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await toIdea(win);
      await win.getByRole("button", { name: "Practice" }).first().click();
      await win.getByText(/^Wrong \d$/).click();
      await win.getByRole("button", { name: "Next question" }).click();
      await rail(win)
        .getByRole("link", { name: /Question 1 ·/ })
        .click();
      await expect(win.getByTestId("looked-question")).toBeVisible();
      await win.mouse.move(1400, 880);
      await expect(rail(win).getByRole("link", { name: /Question 1 ·/ })).toBeVisible();
      await snap(win, "139-plan-rail-question-again", theme);
      await win.getByTestId("looked-question").getByRole("button", { name: "Try again" }).click();
      await win
        .getByTestId("looked-question")
        .getByText(/^Right \d$/)
        .last()
        .click();
      await expect(win.getByTestId("again-note")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "139-plan-rail-tried-again", theme);
    } finally {
      await close();
    }
  });

  test(`a sitting's rail, one level up, in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (home) =>
        seed(home, (s) =>
          sittingSpace(s, [
            { title: "Due", readDaysAgo: 8, successesDaysAgo: [1.8] },
            { title: "Half", readDaysAgo: 0.1, half: true },
          ]).then(() => undefined),
        ),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.locator('[data-recent="Hashing"]').click();
      await win.locator("[data-area]").first().waitFor();
      await win.getByTestId("start-sitting").click();
      await win.getByRole("textbox", { name: "Your answer" }).fill("The keys next to the new node move.");
      await win.getByRole("button", { name: "Submit answer" }).click();
      await win.getByRole("checkbox", { name: "only nearby keys" }).check();
      await win.getByRole("button", { name: "Save my marks" }).click();
      await win.getByRole("button", { name: "Next", exact: true }).click();
      await expect(win.getByTestId("sitting-kind")).toContainText("Half");
      await expect(win.getByTestId("lesson-card")).toBeVisible();
      await win.getByTestId("plan-rail-panel").hover();
      await expect
        .poll(async () => (await win.getByTestId("plan-rail-panel").boundingBox())!.width)
        .toBeGreaterThan(200);
      await snap(win, "139-plan-rail-sitting", theme);
    } finally {
      await close();
    }
  });
}
