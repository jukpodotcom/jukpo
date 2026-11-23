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

test("Start after a break: a refresher, a cold revisit, everything that counts today, and the close, which leads with the break", async () => {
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
    // The first sitting back is revisits only: the half-read idea waits for Keep going.
    await expect(win.getByTestId("sitting-everything")).toContainText("That\u2019s everything that counts today.");
    await expect(win.getByTestId("keep-going-new")).toBeVisible();
    await win.getByTestId("sitting-finish").click();
    const close_ = win.getByTestId("sitting-close");
    await expect(close_).toContainText("Back after");
    await expect(close_).toContainText("you still had 1 of 1 point.");
    await expect(close_).toContainText("practice because you had just been reminded");
    await expect(close_).not.toContainText(/streak|overdue/i);
  } finally {
    await close();
  }
});

test("Start with no break: a cold revisit, the half-read idea with its recap, and the close", async () => {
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

/** The lesson of a new idea read through: the problem skipped, each card's tap answered, Explain it marked, and Done. */
async function readLesson(win: Page) {
  await win.getByRole("button", { name: "Skip", exact: true }).click();
  for (const n of [1, 2]) {
    await win.getByText(`Right ${n}`, { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
  }
  await win.getByRole("button", { name: "Explain it", exact: true }).click();
  await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move.");
  await win.keyboard.press("Control+Enter");
  await win.getByRole("checkbox", { name: "only nearby keys" }).check();
  await win.getByRole("button", { name: "Save my marks" }).click();
  await win.getByRole("button", { name: "Done", exact: true }).click();
}

test("a sitting has no length: revisits, a new idea, everything that counts today, Keep going with another idea, Stop, and the close", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Due", readDaysAgo: 8, successesDaysAgo: [1.8] },
      { title: "Fresh one", readDaysAgo: null },
      { title: "Fresh two", readDaysAgo: null },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    // One Start button and the Revisits only switch: no length to choose, and no time shown.
    await expect(win.getByRole("radio")).toHaveCount(0);
    await expect(win.getByTestId("start")).not.toContainText(/min/i);
    await win.getByTestId("start-sitting").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("Due");
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh one");
    await expect(win.getByText(/min left|time is up/i)).toHaveCount(0);
    await readLesson(win);
    const everything = win.getByTestId("sitting-everything");
    await expect(everything).toContainText("That\u2019s everything that counts today.");
    await win.getByTestId("keep-going-new").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh two");
    await win.getByTestId("sitting-stop").click();
    const close_ = win.getByTestId("sitting-close");
    await expect(close_).toContainText("You still had 1 of 1 point.");
    await expect(close_).not.toContainText(/streak|overdue/i);
  } finally {
    await close();
  }
});

test("Keep going with practice asks today's ideas again, labelled as practice, and Finish closes", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Due", readDaysAgo: 8, successesDaysAgo: [1.8] }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-sitting").click();
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await win.getByTestId("keep-going-practice").click();
    await expect(win.getByTestId("sitting-question")).toContainText("Not counted · asked again");
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await expect(win.getByTestId("sitting-everything")).toBeVisible();
    await win.getByTestId("sitting-finish").click();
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
    await expect(win.getByText(/min left/)).toHaveCount(0);
    // Whatever is asked (a miss is asked again at the end), each question is answered, and sent on, with the keyboard alone.
    for (let n = 0; n < 3 && (await win.getByTestId("sitting-everything").count()) === 0; n++) {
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
      await expect(win.getByTestId("sitting-question").or(win.getByTestId("sitting-everything"))).toBeVisible();
    }
    // Everything that counts today: the focus is on its first button (Keep going when practice is offered, else Finish), and Finish is at most a Tab away.
    await expect(win.getByTestId("sitting-everything")).toBeVisible();
    await expect.poll(focused).toMatch(/Keep going|Finish/);
    if ((await focused()).includes("Keep going")) await win.keyboard.press("Tab");
    await expect.poll(focused).toContain("Finish");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("sitting-close")).toBeVisible();
    await expect.poll(focused).toContain("Back to Hashing");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("space-title")).toHaveText("Hashing");
  } finally {
    await close();
  }
});
