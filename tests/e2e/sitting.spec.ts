/**
 * Start and the sitting, on a Space whose lessons and banks are in the record and whose evidence is back-dated: what
 * only a window shows (a take typed at one opener is not in the next one's box; the keyboard-only path). What a visit
 * plans and asks is the core's (src/core/learning/sitting.test.ts, src/core/study/sittings.test.ts); a sitting's window
 * smoke is plan-rail.spec.ts's.
 */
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

/**
 * The lesson of a new idea read through from its opener: each card's tap answered, Explain it marked (this model cannot
 * grade it), and its end.
 */
async function readLesson(win: Page) {
  for (const n of [1, 2]) {
    await win.getByText(`Right ${n}`, { exact: true }).click();
    await win.getByRole("button", { name: "Next card" }).click();
  }
  await win.getByRole("button", { name: "Explain it", exact: true }).click();
  await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move.");
  await win.keyboard.press("ControlOrMeta+Enter");
  await win.getByRole("checkbox", { name: "only nearby keys" }).check();
  await win.getByRole("button", { name: "Save my marks" }).click();
  await win.getByRole("button", { name: "Next", exact: true }).click();
  // Every point covered: no question follows; the lesson's end, and the sitting goes on.
  await win.getByTestId("lesson-end").getByRole("button", { name: "Next", exact: true }).click();
}

test("a take typed at one idea's opener is not there at the next idea's opener", async () => {
  const { app, close } = await launch({
    before: (home) =>
      seed(home, (s) =>
        sittingSpace(s, [
          { title: "Fresh one", readDaysAgo: null, take: true },
          { title: "Fresh two", readDaysAgo: null, take: true },
        ]).then(() => undefined),
      ),
  });
  try {
    const win = await app.firstWindow();
    await openSpace(win);
    await win.getByTestId("start-learn").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh one");
    const take = win.getByRole("textbox", { name: "Your take" });
    await take.fill("Keys should barely move.");
    await win.getByRole("button", { name: "Save and read" }).click();
    await readLesson(win);
    await win.getByTestId("keep-going-new").click();
    await expect(win.getByTestId("sitting-kind")).toContainText("New · Fresh two");
    await expect(win.getByTestId("opener")).toContainText("What is your take on Fresh two?");
    await expect(take).toHaveValue("");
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
    // Whatever is asked (a miss is taught and asked again), each question is answered, and sent on, with the keyboard
    // alone.
    for (let n = 0; n < 6 && (await win.getByTestId("sitting-everything").count()) === 0; n++) {
      // The first question is reached by Tab from Start's press; a later one starts from the page's top, so the focus
      // is put on its first option.
      if (n === 0)
        for (
          let i = 0;
          i < 8 && !(await win.evaluate(() => document.activeElement?.getAttribute("type") === "radio"));
          i++
        )
          await win.keyboard.press("Tab");
      else await win.getByTestId("sitting-question").getByRole("radio").first().focus();
      // Space on an option is the answer: no Submit.
      await win.keyboard.press("Space");
      // Answered: the focus is on Next.
      await expect.poll(focused).toContain("Next");
      await win.keyboard.press("Enter");
      // The answered question is gone: the next one (its Next not live yet), a miss taught again, or a full visit has
      // replaced it.
      await expect(
        win.getByTestId("sitting-question").getByRole("button", { name: "Next", disabled: false }),
      ).toHaveCount(0);
      await expect(
        win
          .getByTestId("sitting-question")
          .or(win.getByTestId("sitting-reteach"))
          .or(win.getByTestId("sitting-everything")),
      ).toBeVisible();
      if (await win.getByTestId("sitting-reteach").isVisible()) {
        // A miss is taught again: its Next has the focus too.
        await expect.poll(focused).toContain("Next");
        await win.keyboard.press("Enter");
        await expect(win.getByTestId("sitting-reteach")).toHaveCount(0);
      }
      await expect(win.getByTestId("sitting-question").or(win.getByTestId("sitting-everything"))).toBeVisible();
    }
    // A full visit: the focus is on its first button (Keep going when something is offered, else Finish), and Finish is
    // at most a Tab away.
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
