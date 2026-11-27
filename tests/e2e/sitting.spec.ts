/** Start and the sitting, on a Space whose lessons and banks are in the record and whose evidence is back-dated. */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { sittingSpace } from "../support/sitting";
import { windowUp } from "../support/ui";

async function openSpace(win: Page) {
  win.setDefaultTimeout(8000);
  await windowUp(win);
  await win.locator('[data-recent="Hashing"]').click();
  await win.locator("[data-area]").first().waitFor();
}

const right = async (win: Page) => {
  await win.getByText(/^Right \d$/).click();
};

const wrong = async (win: Page) => {
  await win.getByText(/^Wrong \d$/).first().click();
};

test("Review: a miss is taught again at once, asked again in a new form after other questions, and the close counts what stuck", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Ring", readDaysAgo: 10 },
      { title: "Vnodes", readDaysAgo: 9 },
      { title: "Moves", readDaysAgo: 8 },
      { title: "Half", readDaysAgo: 0.1, half: true },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await expect(win.getByTestId("start-review")).toHaveText("Only review");
    await win.getByTestId("start-review").click();
    // A review question is cold: no practice tag.
    await expect(win.getByTestId("sitting-kind")).toContainText("Revisit · ");
    const missed = (await win.getByTestId("sitting-kind").textContent())!.replace(/^Revisit · /, "");
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await wrong(win);
    await win.getByRole("button", { name: "Next" }).click();
    // Where the missed point is taught, at once.
    await expect(win.getByTestId("sitting-reteach")).toContainText(`${missed} in a sentence`);
    await expect(win.getByTestId("sitting-reteach")).toContainText(`${missed} card one says`);
    await expect(win.getByTestId("sitting-reteach")).toContainText("Where this is taught");
    await win.getByRole("button", { name: "Next" }).click();
    // Two other questions come between the miss and its re-ask.
    for (let n = 0; n < 2; n++) {
      await expect(win.getByTestId("sitting-kind")).toContainText("Revisit · ");
      await expect(win.getByTestId("sitting-kind")).not.toContainText(missed);
      await right(win);
      await win.getByRole("button", { name: "Next" }).click();
    }
    await expect(win.getByTestId("sitting-kind")).toContainText(`Asked again · ${missed}`);
    await expect(win.getByTestId("sitting-question")).toContainText("In a new form.");
    await expect(win.getByTestId("practice-tag")).toContainText("This is practice");
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    // Review gives no lesson: the half-read idea waits for Keep going.
    await expect(win.getByTestId("sitting-everything")).toContainText("That\u2019s a full visit.");
    await expect(win.getByTestId("keep-going-new")).toBeVisible();
    await expect(win.getByTestId("keep-going-review")).toHaveCount(0);
    await win.getByTestId("sitting-finish").click();
    const close_ = win.getByTestId("sitting-close");
    await expect(close_).toContainText(/still had 2 of 3 points\./);
    await expect(close_).not.toContainText(/streak|overdue|remind/i);
  } finally {
    await close();
  }
});

test("Both: what is ready first, then the half-read idea with its recap, and the close", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Due", readDaysAgo: 8 },
      { title: "Half", readDaysAgo: 0.1, half: true },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await expect(win.getByTestId("start")).toContainText("Pick up where you left off");
    await expect(win.getByTestId("start")).toContainText("Review what\u2019s ready, then continue Half.");
    await expect(win.getByTestId("start-learn")).toHaveText("Only the lesson");
    await expect(win.getByTestId("start-sitting")).toHaveText("Start");
    await win.getByTestId("start-sitting").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("Due");
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await expect(win.getByTestId("sitting-kind")).toContainText("Continue · Half");
    await expect(win.getByTestId("sitting-recap")).toContainText("Half card one");
    await expect(win.getByTestId("lesson-card")).toContainText("card two");
    await win.getByTestId("sitting-stop").click();
    await expect(win.getByTestId("sitting-close")).toContainText("ou still had 1 of 1 point.");
  } finally {
    await close();
  }
});

/** The lesson of a new idea read through: the problem skipped, each card's tap answered, Explain it marked (this model cannot grade it), and its end. */
async function readLesson(win: Page, covered = true, opener: "skip" | "open" = "skip") {
  if (opener === "skip") await win.getByRole("button", { name: "Skip", exact: true }).click();
  for (const n of [1, 2]) {
    await win.getByText(`Right ${n}`, { exact: true }).click();
    await win.getByRole("button", { name: "Next card" }).click();
  }
  await win.getByRole("button", { name: "Explain it", exact: true }).click();
  await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move.");
  await win.keyboard.press("ControlOrMeta+Enter");
  if (covered) await win.getByRole("checkbox", { name: "only nearby keys" }).check();
  await win.getByRole("button", { name: "Save my marks" }).click();
  await win.getByRole("button", { name: "Next", exact: true }).click();
  // Every point covered: no question follows; the lesson's end, and the sitting goes on.
  if (covered) await win.getByTestId("lesson-end").getByRole("button", { name: "Next", exact: true }).click();
}

test("a visit has no length: review, a new idea and a question on what its explanation missed, a full visit, Keep going with another idea, Stop, and the close", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [
      { title: "Due", readDaysAgo: 8 },
      { title: "Fresh one", readDaysAgo: null },
      { title: "Fresh two", readDaysAgo: null },
    ]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    // Three ways in, no length to choose, and no count or time shown.
    const start = win.getByTestId("start");
    await expect(start).toContainText("Review what\u2019s ready, then learn Fresh one.");
    await expect(start.getByRole("button")).toHaveText(["Start", "Only the lesson", "Only review"]);
    await expect(win.getByRole("radio")).toHaveCount(0);
    await expect(start).not.toContainText(/min|\d/i);
    await win.getByTestId("start-sitting").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("Due");
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh one");
    await expect(win.getByText(/min left|time is up/i)).toHaveCount(0);
    await readLesson(win, false);
    // The explanation missed its key point: one quick question on it, in the lesson's wrap-up, not a card's own check, and practice.
    const recall = win.getByTestId("recall");
    await expect(recall).toBeVisible();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh one");
    await expect(recall).not.toContainText(/which is right \([12]\)/);
    await expect(win.getByTestId("practice-tag")).toContainText("This is practice");
    await recall.getByText(/^Right \d$/).click();
    await recall.getByRole("button", { name: "Done" }).click();
    await win.getByTestId("lesson-end").getByRole("button", { name: "Next", exact: true }).click();
    const everything = win.getByTestId("sitting-everything");
    await expect(everything).toContainText("That\u2019s a full visit.");
    await win.getByTestId("keep-going-new").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh two");
    await win.getByTestId("sitting-stop").click();
    const close_ = win.getByTestId("sitting-close");
    await expect(close_).toContainText(/still had 1 of 1 point\./);
    await expect(close_).not.toContainText(/streak|overdue/i);
  } finally {
    await close();
  }
});

test("a take typed at one idea's opener is not there at the next idea's opener", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Fresh one", readDaysAgo: null, take: true }, { title: "Fresh two", readDaysAgo: null, take: true }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-learn").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh one");
    const take = win.getByRole("textbox", { name: "Your take" });
    await take.fill("Keys should barely move.");
    await win.getByRole("button", { name: "Save and read" }).click();
    await readLesson(win, true, "open");
    await win.getByTestId("keep-going-new").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh two");
    await expect(win.getByTestId("opener")).toContainText("What is your take on Fresh two?");
    await expect(take).toHaveValue("");
  } finally {
    await close();
  }
});

test("Learn goes straight to the next lesson when it builds on nothing ready", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Due", readDaysAgo: 8 }, { title: "Fresh one", readDaysAgo: null }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-learn").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh one");
    await win.getByTestId("sitting-stop").click();
    await expect(win.getByTestId("sitting-close")).toContainText("Nothing was asked this time.");
  } finally {
    await close();
  }
});

test("Keep going with Practice asks what is begun, labelled as practice, round and round until Stop", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Due", readDaysAgo: 8 }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    // Nothing to learn: no lesson to pick alone, and the one way in says what it does.
    await expect(win.getByTestId("start-learn")).toHaveCount(0);
    await expect(win.getByTestId("start")).toContainText("Review what\u2019s ready.");
    await expect(win.getByTestId("start-review")).toHaveText("Review");
    await win.getByTestId("start-review").click();
    await right(win);
    await win.getByRole("button", { name: "Next" }).click();
    await win.getByTestId("keep-going-practice").click();
    // Practice on what is begun, round and round: the same day as the review answer, so practice, and said so.
    await expect(win.getByTestId("sitting-kind")).toContainText("Practice · Due");
    await expect(win.getByTestId("sitting-question")).toContainText("This is practice");
    for (let i = 0; i < 2; i++) {
      await right(win);
      await win.getByRole("button", { name: "Next" }).click();
      await expect(win.getByTestId("sitting-question")).toBeVisible();
    }
    await expect(win.getByTestId("sitting-everything")).toHaveCount(0);
    await win.getByTestId("sitting-stop").click();
    await expect(win.getByTestId("sitting-close")).toBeVisible();
  } finally {
    await close();
  }
});

test("Start is on the Space's page, not on Home, and the path is keyboard-only", async () => {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => sittingSpace(s, [{ title: "Due", readDaysAgo: 8 }]).then(() => undefined)),
  });
  try {
    const win = await app.firstWindow();
    win.setDefaultTimeout(8000);
    await windowUp(win);
    await expect(win.getByTestId("start")).toHaveCount(0);
    await win.locator('aside [data-space="Hashing"]').click();
    await expect(win.getByTestId("start")).toBeVisible();
    const focused = () => win.evaluate(() => document.activeElement?.textContent ?? "");
    await win.getByTestId("start-review").focus();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("sitting-question")).toBeVisible();
    await expect(win.getByText(/min left/)).toHaveCount(0);
    // Whatever is asked (a miss is taught and asked again), each question is answered, and sent on, with the keyboard alone.
    for (let n = 0; n < 6 && (await win.getByTestId("sitting-everything").count()) === 0; n++) {
      // The first question is reached by Tab from Start's press; a later one starts from the page's top, so the focus is put on its first option.
      if (n === 0) for (let i = 0; i < 8 && !(await win.evaluate(() => document.activeElement?.getAttribute("type") === "radio")); i++) await win.keyboard.press("Tab");
      else await win.getByTestId("sitting-question").getByRole("radio").first().focus();
      // Space on an option is the answer: no Submit.
      await win.keyboard.press("Space");
      // Answered: the focus is on Next.
      await expect.poll(focused).toContain("Next");
      await win.keyboard.press("Enter");
      // The answered question is gone: the next one (its Next not live yet), a miss taught again, or a full visit has replaced it.
      await expect(win.getByTestId("sitting-question").getByRole("button", { name: "Next", disabled: false })).toHaveCount(0);
      await expect(win.getByTestId("sitting-question").or(win.getByTestId("sitting-reteach")).or(win.getByTestId("sitting-everything"))).toBeVisible();
      if (await win.getByTestId("sitting-reteach").isVisible()) {
        // A miss is taught again: its Next has the focus too.
        await expect.poll(focused).toContain("Next");
        await win.keyboard.press("Enter");
        await expect(win.getByTestId("sitting-reteach")).toHaveCount(0);
      }
      await expect(win.getByTestId("sitting-question").or(win.getByTestId("sitting-everything"))).toBeVisible();
    }
    // A full visit: the focus is on its first button (Keep going when something is offered, else Finish), and Finish is at most a Tab away.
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
