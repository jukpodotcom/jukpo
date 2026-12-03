/**
 * The plan rail beside a step, on a Space whose lesson and bank are in the record: it shows folded and unfolds, a card
 * read before is read again and the learner goes back, an answered question is shown back and Try again asks it again,
 * the keyboard, a sitting's groups (with the sitting's own window smoke: Start, the recap, Stop and the close), and the
 * thin line of a narrow window. What each press writes is the core's (src/core/study/study.plan.test.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import type { KeyPointId } from "../../src/core";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { sittingSpace } from "../support/sitting";
import { focusedName, windowUp } from "../support/ui";

const rail = (win: Page) => win.getByRole("navigation", { name: "Steps" });
const dot = (win: Page, name: RegExp) => rail(win).getByRole("link", { name });
/**
 * Presses a step on its dot, as a person does on the folded rail: a row is as wide as the unfolded rail, so its middle,
 * where a plain click lands, is under the card while the rail is folded.
 */
const press = (win: Page, name: RegExp) => dot(win, name).click({ position: { x: 12, y: 12 } });

/** Into the lesson, past the problem, to the third card (the first two checks answered). */
async function toThirdCard(win: Page) {
  await win.getByRole("button", { name: "Start the lesson" }).click();
  await win.getByRole("button", { name: "Skip", exact: true }).click();
  for (const n of [1, 2]) {
    await win.getByText(`Right ${n}`, { exact: true }).click();
    await win.getByRole("button", { name: "Next card" }).click();
  }
  await expect(win.getByTestId("lesson-card")).toContainText("Card three");
}

test(
  "the rail shows folded beside a " +
    "lesson, unfolds on hover, and a " +
    "card read before is read again " +
    "and left for where " +
    "the learner was",
  async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
    try {
      const win = await app.firstWindow();
      await open(win);
      // At the head there is no walk, so no rail.
      await expect(rail(win)).toHaveCount(0);
      await toThirdCard(win);
      await expect(rail(win)).toBeVisible();
      const panel = win.getByTestId("plan-rail-panel");
      const folded = (await panel.boundingBox())!.width;
      expect(folded).toBeLessThan(32);
      await expect(dot(win, /^Step 4 of the lesson, you are here: Card 3/)).toHaveAttribute("aria-current", "step");
      await expect(dot(win, /^Step 1 of the lesson, done: The opening problem$/)).toBeVisible();
      await expect(dot(win, /^Step 5 of the lesson, ahead: Explain it$/)).toHaveAttribute("aria-disabled", "true");
      // On the virtual display the window's real pointer may be set at its middle a moment after the hover, which
      // leaves the rail again: hover until it is unfolded and stays so (the hover is the pointer entering, so a left
      // rail needs it again).
      await expect(async () => {
        await panel.hover();
        await expect(rail(win)).toHaveAttribute("data-open", "true", { timeout: 1000 });
        await expect.poll(async () => (await panel.boundingBox())!.width, { timeout: 1000 }).toBeGreaterThan(200);
      }).toPass();
      await expect(rail(win).getByText("Card 1 · Card one says keys move")).toBeVisible();

      await press(win, /Card 1 ·/);
      await expect(win.getByTestId("looked-card")).toContainText("Card one says");
      await expect(win.getByTestId("lesson-card")).toHaveCount(0);
      await expect(dot(win, /Card 1 ·/)).toHaveAttribute("aria-label", /on screen/);
      // Folded again after the press, with its dots in view (a focused name must not scroll them out).
      await win.mouse.move(5, 5);
      await expect.poll(async () => (await panel.boundingBox())!.width).toBeLessThan(32);
      await expect.poll(() => panel.evaluate((p) => p.scrollLeft)).toBe(0);
      await win.getByRole("button", { name: "Back to where you were" }).click();
      await expect(win.getByTestId("lesson-card")).toContainText("Card three");
      await expect(win.getByTestId("looked-card")).toHaveCount(0);
      // Reading a card again did not move where the lesson was left: from the second card, the first is read again.
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await expect(win.getByTestId("idea-head")).toContainText("Learning");
    } finally {
      await close();
    }
  },
);

test(
  "an answered question is shown " +
    "back with its " +
    "feedback, Try again " +
    "asks it again as practice, and " +
    "the question left is as it was",
  async () => {
    const { app, close } = await launch({
      before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })),
    });
    try {
      const win = await app.firstWindow();
      await open(win);
      await expect(win.getByTestId("idea-head")).toContainText("Learning");
      await win.getByRole("button", { name: "Practice" }).first().click();
      await win.getByText(/^Right \d$/).click();
      await win.getByRole("button", { name: "Next question" }).click();
      await expect(dot(win, /^Step 2 of practice, you are here: Question 2/)).toBeVisible();
      await expect(rail(win).getByRole("img", { name: "More to come" })).toBeVisible();

      await press(win, /Question 1 · Recall/);
      const looked = win.getByTestId("looked-question");
      await expect(looked).toBeVisible();
      // The rail stays beside what is looked at, the question looked at marked as on screen.
      await expect(dot(win, /Question 1 · Recall/)).toHaveAttribute("aria-label", /on screen/);
      await expect(dot(win, /Question 1 · Recall/)).toBeVisible();
      await expect(looked.getByTestId("ask")).toContainText(/Right \d/);
      await looked.getByRole("button", { name: "Try again" }).click();
      await expect(looked.getByTestId("practice-tag")).toContainText(/practice/i);
      await looked
        .getByText(/^Wrong \d$/)
        .last()
        .click();
      await expect(looked.getByTestId("again-note")).toBeVisible();
      await expect(looked.getByRole("button", { name: "Try again" })).toBeVisible();

      await looked.getByRole("button", { name: "Back to where you were" }).click();
      await expect(win.getByTestId("looked-question")).toHaveCount(0);
      // The question there is as it was left: not answered, its Next not live.
      await expect(win.getByTestId("ask")).toBeVisible();
      await expect(win.getByRole("button", { name: "Next question", disabled: false })).toHaveCount(0);
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await expect(win.getByTestId("idea-head")).toContainText("Learning");
    } finally {
      await close();
    }
  },
);

test("a fill question answered and shown back keeps what the learner typed in its graded boxes", async () => {
  const fill = (kp: KeyPointId, n: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "fill" as const,
    taughtBy: { sentence: "Taught." },
    prompt: `Fill ${n}: the [[1]] key moves.`,
    gaps: [{ kind: "text" as const, accepted: ["next"] }],
  });
  const { app, close } = await launch({
    before: (home) =>
      seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY, questions: (kp) => [fill(kp, 1), fill(kp, 2)] })),
  });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practice" }).first().click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("previous");
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next question" }).click();
    await expect(dot(win, /^Step 2 of practice, you are here: Question 2/)).toBeVisible();

    await press(win, /Question 1 ·/);
    const looked = win.getByTestId("looked-question");
    await expect(looked.getByTestId("fill-mark")).toContainText("next");
    await expect(looked.getByRole("textbox", { name: "Your answer" })).toHaveValue("previous");
  } finally {
    await close();
  }
});

test(
  "the keyboard: the rail is " + "one Tab stop, ↑/↓ move " + "inside it, and Alt+↑/↓ move " + "along what can be shown",
  async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
    try {
      const win = await app.firstWindow();
      await open(win);
      await toThirdCard(win);
      await win.keyboard.press("Alt+ArrowUp");
      await expect(win.getByTestId("looked-card")).toContainText("Card two");
      await win.keyboard.press("Alt+ArrowUp");
      await expect(win.getByTestId("looked-card")).toContainText("Card one");
      await win.keyboard.press("Alt+ArrowUp");
      await expect(win.getByTestId("looked-opener")).toContainText("Suppose a node joins");
      await win.keyboard.press("Alt+ArrowDown");
      await win.keyboard.press("Alt+ArrowDown");
      await win.keyboard.press("Alt+ArrowDown");
      await expect(win.getByTestId("lesson-card")).toContainText("Card three");

      // One Tab stop: the dot here; the names unfold while the focus is in the rail.
      await dot(win, /you are here/).focus();
      expect(await focusedName(win)).toMatch(/^Step 4 of the lesson, you are here: Card 3/);
      await expect
        .poll(async () => (await win.getByTestId("plan-rail-panel").boundingBox())!.width)
        .toBeGreaterThan(200);
      await win.keyboard.press("ArrowUp");
      expect(await focusedName(win)).toMatch(/^Step 3 of the lesson, done: Card 2/);
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("looked-card")).toContainText("Card two");
      await expect(rail(win).locator("button[tabindex='0']")).toHaveCount(1);
    } finally {
      await close();
    }
  },
);

test(
  "a sitting for both: what is " +
    "ready first, then " +
    "the half-read " +
    "idea with its recap, the rail " +
    "one level up, and the close",
  async () => {
    const { app, close } = await launch({
      before: (home) =>
        seed(home, (s) =>
          sittingSpace(s, [
            { title: "Due", readDaysAgo: 8 },
            { title: "Half", readDaysAgo: 0.1, half: true },
          ]).then(() => undefined),
        ),
    });
    try {
      const win = await app.firstWindow();
      win.setDefaultTimeout(8000);
      await windowUp(win);
      await win.locator('[data-recent="Hashing"]').click();
      await win.locator("[data-area]").first().waitFor();
      await expect(win.getByTestId("start")).toContainText("Pick up where you left off");
      await expect(win.getByTestId("start")).toContainText("Review what\u2019s ready, then continue Half.");
      await expect(win.getByTestId("start-learn")).toHaveText("Only the lesson");
      await expect(win.getByTestId("start-sitting")).toHaveText("Start");
      await win.getByTestId("start-sitting").click();
      await expect(win.getByTestId("sitting-kind")).toContainText("Due");
      await expect(win.getByTestId("practice-tag")).toHaveCount(0);
      // The rail is one level up: each of the sitting's steps a group, the idea under way with its own steps.
      await expect(dot(win, /^Step 1 of practice, you are here: Question 1/)).toBeVisible();
      await expect(rail(win).getByText("Revisit · Due")).toBeAttached();
      await win.getByText(/^Right \d$/).click();
      await win.getByRole("button", { name: "Next" }).click();
      await expect(win.getByTestId("sitting-kind")).toContainText("Continue · Half");
      await expect(win.getByTestId("sitting-recap")).toContainText("Half card one");
      await expect(win.getByTestId("lesson-card")).toContainText("card two");
      await expect(dot(win, /^Step 1 of the sitting, done: Revisit · Due$/)).toBeVisible();
      await expect(
        rail(win)
          .getByText(/Continue · Half|New idea · Half/)
          .first(),
      ).toBeAttached();
      await expect(dot(win, /you are here: Card 2/)).toBeVisible();
      await expect(rail(win).getByRole("img", { name: "More to come" }).last()).toBeVisible();
      await press(win, /Card 1 ·/);
      await expect(win.getByTestId("looked-card")).toContainText("Half card one");
      await win.getByRole("button", { name: "Back to where you were" }).click();
      await expect(win.getByTestId("lesson-card")).toContainText("Half card two");
      await win.getByTestId("sitting-stop").click();
      await expect(win.getByTestId("sitting-close")).toContainText("ou still had 1 of 1 point.");
    } finally {
      await close();
    }
  },
);

test("a narrow window shows a thin line of the steps over the card instead of the rail", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await toThirdCard(win);
    await expect(rail(win)).toBeVisible();
    await expect(win.getByTestId("plan-line")).toBeHidden();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(760, 700));
    await expect(win.getByTestId("plan-line")).toBeVisible();
    await expect(win.getByRole("img", { name: "Step 4 of the lesson" })).toBeVisible();
    await expect(rail(win)).toBeHidden();
    // Alt+↑ still goes back a step.
    await win.keyboard.press("Alt+ArrowUp");
    await expect(win.getByTestId("looked-card")).toContainText("Card two");
  } finally {
    await close();
  }
});
