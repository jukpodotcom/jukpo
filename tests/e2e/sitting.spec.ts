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

test("Start 5 minutes after a break: a refresher, a cold revisit, and the close, which leads with the break", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Old", readDaysAgo: 230, successesDaysAgo: [220] },
      { title: "Due", readDaysAgo: 8 },
      { title: "Half", readDaysAgo: 0.1, half: true },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-sitting").click();
    // After a break the most forgotten point gets a reminder first, and the question after it is practice.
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
    // The first sitting back is revisits only: the half-read idea waits.
    const close_ = win.getByTestId("sitting-close");
    await expect(close_).toContainText("Back after");
    await expect(close_).toContainText("you still had 1 of 1 point.");
    await expect(close_).toContainText("practice because you had just been reminded");
    await expect(close_).not.toContainText(/streak|overdue/i);
  } finally {
    await close();
  }
});

test("Start 5 minutes with no break: a cold revisit, the half-read idea with its recap, and the close", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Due", readDaysAgo: 8, successesDaysAgo: [1.8] },
      { title: "Half", readDaysAgo: 0.1, half: true },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-sitting").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("Due");
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await expect(win.getByTestId("sitting-kind")).toContainText("Continue · Half");
    await expect(win.getByTestId("sitting-recap")).toContainText("Half card one");
    await expect(win.getByTestId("lesson-card")).toContainText("card two");
    await win.getByTestId("sitting-stop").click();
    await expect(win.getByTestId("sitting-close")).toContainText("You still had 1 of 1 point.");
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
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Due", readDaysAgo: 8, successesDaysAgo: [1.8] }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    win.setDefaultTimeout(8000);
    await windowUp(win);
    await expect(win.getByTestId("start")).toContainText("in Hashing");
    const focused = () => win.evaluate(() => document.activeElement?.textContent ?? "");
    await win.getByTestId("start-sitting").focus();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("sitting-question")).toBeVisible();
    await expect(win.getByTestId("sitting-left")).toContainText("min left");
    // Whatever is asked (a miss is asked again at the end), each question is answered, and sent on, with the keyboard alone.
    for (let n = 0; n < 3 && (await win.getByTestId("sitting-close").count()) === 0; n++) {
      // The first question is reached by Tab from Start's press; a later one starts from the page's top, so the focus is put on its first option.
      if (n === 0) for (let i = 0; i < 8 && !(await win.evaluate(() => document.activeElement?.getAttribute("type") === "radio")); i++) await win.keyboard.press("Tab");
      else await win.getByTestId("sitting-question").getByRole("radio").first().focus();
      await win.keyboard.press("Space");
      for (let i = 0; i < 4 && !(await focused()).includes("Submit answer"); i++) await win.keyboard.press("Tab");
      await win.keyboard.press("Enter");
      // Answered: the focus is on Next.
      await expect.poll(focused).toContain("Next");
      await win.keyboard.press("Enter");
      // The answered question is gone (the next one, or the close, has replaced it) before the loop looks again.
      await expect(win.getByRole("button", { name: "Next" })).toHaveCount(0);
      await expect(win.getByTestId("sitting-question").or(win.getByTestId("sitting-close"))).toBeVisible();
    }
    await expect(win.getByTestId("sitting-close")).toBeVisible();
    await expect.poll(focused).toContain("Back to Hashing");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("space-title")).toHaveText("Hashing");
  } finally {
    await close();
  }
});
