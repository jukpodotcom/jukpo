/** Start and the sitting, on a Space whose lessons and banks are in the record and whose evidence is back-dated. */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "./launch";
import { seed } from "./seed";
import { sittingSpace } from "./sitting";
import { windowUp } from "./ui";

async function openSpace(win: Page) {
  win.setDefaultTimeout(8000);
  await windowUp(win);
  await win.locator('[data-recent="Hashing"]').click();
  await win.locator("[data-area]").first().waitFor();
}

const right = async (win: Page) => {
  await win.getByText(/^Right \d$/).click();
  await win.getByRole("button", { name: "Submit answer" }).click();
};

test("Start 5 minutes: a refresher, a cold revisit, the half-read idea with its recap, and the close", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Old", readDaysAgo: 230, successesDaysAgo: [220] },
      { title: "Due", readDaysAgo: 8, successesDaysAgo: [3] },
      { title: "Half", readDaysAgo: 0.1, half: true },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-sitting").click();
    // The most forgotten point gets a reminder first, and the question after it is practice.
    await expect(win.getByTestId("sitting-refresher")).toContainText("Old");
    await win.getByRole("button", { name: "Ask me" }).click();
    await expect(win.getByTestId("practice-tag")).toContainText("reminded");
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    // The revisit is cold: no practice tag.
    await expect(win.getByTestId("sitting-kind")).toContainText("Due");
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    // The half-read idea, from its card, with a line of where it was left.
    await expect(win.getByTestId("sitting-kind")).toContainText("Continue · Half");
    await expect(win.getByTestId("sitting-recap")).toContainText("Half card one");
    await expect(win.getByTestId("lesson-card")).toBeVisible();
    await win.getByTestId("sitting-stop").click();
    const close_ = win.getByTestId("sitting-close");
    await expect(close_).toContainText("You still had 1 of 1 point.");
    await expect(close_).toContainText("practice because you had just been reminded");
    await expect(close_).not.toContainText(/streak|overdue/i);
  } finally {
    await close();
  }
});

test("Start 2 minutes is three questions and the close; stopping and starting again goes on", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [1, 2, 3, 4, 5].map((n) => ({ title: `Idea ${n}`, readDaysAgo: 3 + n, successesDaysAgo: [] }))).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByRole("radio", { name: "2 min" }).click();
    await win.getByTestId("start-sitting").click();
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await win.getByTestId("sitting-stop").click();
    await expect(win.getByTestId("sitting-close")).toContainText("You still had 1 of 1 point.");
    await win.getByRole("button", { name: /^Back to/ }).click();
    await win.getByRole("radio", { name: "2 min" }).click();
    await win.getByTestId("start-sitting").click();
    for (let i = 0; i < 3; i++) {
      await expect(win.getByTestId("sitting-question")).toBeVisible();
      await right(win);
      await win.getByRole("button", { name: "Next" }).click();
    }
    await expect(win.getByTestId("sitting-close")).toBeVisible();
  } finally {
    await close();
  }
});

test("Home offers Start for the Space with the most at risk, and the path is keyboard-only", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Due", readDaysAgo: 8, successesDaysAgo: [3] }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    win.setDefaultTimeout(8000);
    await windowUp(win);
    await expect(win.getByTestId("start")).toContainText("in Hashing");
    await win.getByTestId("start-sitting").focus();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("sitting-question")).toBeVisible();
    await expect(win.getByTestId("sitting-left")).toContainText("min left");
  } finally {
    await close();
  }
});
