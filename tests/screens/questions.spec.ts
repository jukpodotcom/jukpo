/**
 * The question screens, both themes, into test-results/screens/q-<nn>-<surface>-<graphite|paper>.png:
 * every way a question is asked and answered (the four taps, a typed answer, Grade yourself, How you did,
 * the card's quick check, Explain it, practice, I already know this, a sitting's question), each asked and
 * then answered. The window is taller than the other screens' (1440×1100) so a whole step card fits.
 *
 * Like the other screens it asserts only that each state was reached; the pictures are for looking at.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { sittingSpace } from "../support/sitting";

const DAY = 86_400_000;
const THEMES = [["dark", "graphite"], ["light", "paper"]] as const;

async function start(app: ElectronApplication, scheme: "dark" | "light") {
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1440, height: 1100 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1.165));
  await win.emulateMedia({ colorScheme: scheme });
  return win;
}

async function snap(win: Page, name: string, theme: string) {
  await win.mouse.move(1400, 1080);
  await win.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined)));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/q-${name}-${theme}.png` });
}

/** Scroll the page (or the harness) so the element's top sits near the top of the window. */
const top = (win: Page, testId: string, nth = 0) =>
  win.evaluate(([id, n]) => {
    const el = document.querySelectorAll(`[data-testid="${id}"]`)[n as number] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "start" });
    const scroller = el?.closest(".overflow-y-auto");
    if (scroller) scroller.scrollTop -= 24;
  }, [testId, nth] as const);

for (const [scheme, theme] of THEMES) {
  test(`the four taps, asked and answered, in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await start(app, scheme);
      await win.getByRole("button", { name: "Taps harness" }).click();
      const shape = (s: string) => win.getByTestId(`tap-${s}`);
      await shape("choose").getByText("Doubling the partitions").click();
      await snap(win, "01-tap-choose-asking", theme);
      await shape("choose").getByRole("button", { name: "Submit answer" }).click();
      await expect(shape("choose").getByRole("button", { name: "Submit answer" })).toHaveCount(0);
      await snap(win, "02-tap-choose-wrong", theme);
      await shape("spot").getByText("Hash the key onto the ring.").click();
      await shape("spot").getByRole("button", { name: "Submit answer" }).click();
      await shape("order").getByRole("button", { name: "Submit answer" }).click();
      const match = shape("match");
      const lefts = ["Mod N", "Ring"];
      const rights = ["Moves almost every key", "Moves about 1/N of the keys"];
      await match.getByRole("button", { name: new RegExp(`^${lefts[0]}`) }).click();
      await match.getByRole("button", { name: new RegExp(`^${rights[1]}`) }).click();
      await match.getByRole("button", { name: new RegExp(`^${lefts[1]}`) }).click();
      await match.getByRole("button", { name: new RegExp(`^${rights[0]}`) }).click();
      await match.getByRole("button", { name: "Submit answer" }).click();
      await expect(match.getByRole("button", { name: "Submit answer" })).toHaveCount(0);
      await top(win, "tap-spot");
      await snap(win, "03-tap-spot-order-match-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`sort into groups and label the diagram, asked and answered wrong, in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await start(app, scheme);
      await win.getByRole("button", { name: "Taps harness" }).click();
      const sort = win.getByTestId("tap-sort");
      const put = async (item: string, group: string) => {
        await sort.getByRole("button", { name: new RegExp(`^${item}, `) }).click();
        await sort.getByRole("button", { name: new RegExp(`^${group}: put `) }).click();
      };
      await put("Going from mod 8 to mod 9", "Almost every key");
      await put("Adding a node to a ring", "About 1/N of the keys");
      await top(win, "tap-sort");
      await snap(win, "04-sort-asking", theme);
      await put("Rehashing with a new seed", "About 1/N of the keys");
      await put("Removing a node from a ring", "About 1/N of the keys");
      await sort.getByRole("button", { name: "Submit answer" }).click();
      await expect(sort.getByText("Belongs in: Almost every key")).toBeVisible();
      await top(win, "tap-sort");
      await snap(win, "05-sort-wrong", theme);
      const label = win.getByTestId("tap-label");
      await label.getByRole("button", { name: /^Blank 1/ }).click();
      await label.getByRole("button", { name: /^Hash the key/ }).click();
      await top(win, "tap-label");
      await snap(win, "06-label-asking", theme);
      await label.getByRole("button", { name: /^Blank 2/ }).click();
      await label.getByRole("button", { name: /^Take it mod N/ }).click();
      await label.getByRole("button", { name: "Submit answer" }).click();
      await expect(label.getByText("Goes with: Walk clockwise")).toBeVisible();
      await top(win, "tap-label");
      await snap(win, "07-label-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`fill the gap and give a number, asked and answered wrong, in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await start(app, scheme);
      await win.getByRole("button", { name: "Fill harness" }).click();
      const cloze = win.getByTestId("fill-cloze");
      await cloze.getByRole("textbox", { name: "Gap 1" }).fill("previous");
      await top(win, "fill-cloze");
      await snap(win, "08-cloze-asking", theme);
      await cloze.getByRole("textbox", { name: "Gap 2" }).fill("1/N");
      await cloze.getByRole("button", { name: "Submit answer" }).click();
      await expect(cloze.getByText("Right answer: next")).toBeVisible();
      await top(win, "fill-cloze");
      await snap(win, "09-cloze-wrong", theme);
      const number = win.getByTestId("fill-number");
      await number.getByRole("textbox", { name: "Your answer" }).fill("90");
      await top(win, "fill-number");
      await snap(win, "0a-number-asking", theme);
      await number.getByRole("textbox", { name: "Your answer" }).fill("250");
      await number.getByRole("button", { name: "Submit answer" }).click();
      await expect(number.getByTestId("fill-mark")).toBeVisible();
      await top(win, "fill-number");
      await snap(win, "0b-number-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`choose and say why, asked and answered wrong, in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await start(app, scheme);
      await win.getByRole("button", { name: "Taps harness" }).click();
      const card = win.getByTestId("tap-reason");
      await card.getByText("Every key is rehashed").click();
      await card.getByRole("textbox", { name: "Your reason" }).fill("Hashing spreads them.");
      await top(win, "tap-reason");
      await snap(win, "0c-reason-asking", theme);
      await card.getByRole("button", { name: "Submit answer" }).click();
      await expect(card.getByTestId("reason-feedback")).toBeVisible();
      await top(win, "tap-reason");
      await snap(win, "0d-reason-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`write code, asked and answered wrong, in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await start(app, scheme);
      await win.getByRole("button", { name: "Code harness" }).click();
      const harness = win.getByTestId("code-harness");
      await harness.getByRole("textbox", { name: "Your code" }).click();
      await win.keyboard.type("def owner(ring, key):\nreturn ring[-1]");
      await expect(harness.locator(".cm-content .tok-keyword").first()).toBeVisible();
      await snap(win, "0e-code-asking", theme);
      await harness.getByRole("button", { name: "Submit answer" }).click();
      await expect(harness.getByTestId("self-mark")).toBeVisible();
      await harness.getByRole("checkbox", { name: "wraps round to the first node" }).check();
      await snap(win, "0e-code-grade-yourself", theme);
      await harness.getByRole("button", { name: "Save my marks" }).click();
      await win.getByRole("button", { name: "Model disagrees" }).click();
      await expect(harness.getByTestId("code-compare")).toBeVisible();
      await snap(win, "0f-code-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`a typed answer, graded by the learner and then the grader, in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await start(app, scheme);
      await win.getByRole("button", { name: "Typed harness" }).click();
      const harness = win.getByTestId("typed-harness");
      await win.getByRole("textbox", { name: "Your answer" }).fill("The keys near the new node move.");
      await snap(win, "10-typed-asking", theme);
      await win.getByRole("button", { name: "Submit answer" }).click();
      await harness.getByRole("checkbox", { name: "the keys between the new node and its predecessor" }).check();
      await snap(win, "11-typed-grade-yourself", theme);
      await harness.getByRole("button", { name: "Save my marks" }).click();
      await expect(harness.getByTestId("feedback-state")).toBeVisible();
      await snap(win, "12-typed-how-you-did-reading", theme);
      await win.getByRole("button", { name: "Model disagrees" }).click();
      await expect(harness.getByTestId("reteach").first()).toBeVisible();
      await snap(win, "13-typed-how-you-did-missed", theme);
      await win.getByRole("button", { name: "Start again" }).click();
      await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys between the new node and the one before it move, and they go to the new node.");
      await win.getByRole("button", { name: "Submit answer" }).click();
      for (const name of ["the keys between the new node and its predecessor", "no other key moves", "to the new node"]) await harness.getByRole("checkbox", { name }).check();
      await harness.getByRole("button", { name: "Save my marks" }).click();
      await win.getByRole("button", { name: "Model agrees" }).click();
      await expect(harness.getByText("You did this").first()).toBeVisible();
      await snap(win, "14-typed-how-you-did-right", theme);
    } finally {
      await close();
    }
  });

  test(`practice on the idea page: right, wrong and typed, in ${theme}`, async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 3 * DAY })) });
    try {
      const win = await start(app, scheme);
      await open(win);
      await win.getByRole("button", { name: "Practice" }).first().click();
      await win.getByText(/^Right \d$/).click();
      await snap(win, "20-practice-asking", theme);
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByTestId("thats-today")).toBeVisible();
      await snap(win, "21-practice-right", theme);
      await win.getByRole("button", { name: "Next question" }).click();
      await expect(win.getByTestId("practice-tag")).toBeVisible();
      const box = win.getByRole("textbox", { name: "Your answer" });
      if (await box.isVisible()) {
        await box.fill("I do not know.");
        await win.getByRole("button", { name: "Submit answer" }).click();
        await win.getByRole("button", { name: "Save my marks" }).click();
      } else {
        await win.getByText(/^Wrong \d$/).click();
        await win.getByRole("button", { name: "Submit answer" }).click();
      }
      await expect(win.getByRole("button", { name: "Next question" })).toBeVisible();
      await snap(win, "22-practice-wrong-not-counted", theme);
    } finally {
      await close();
    }
  });

  test(`the end of a practice round, in ${theme}`, async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 3 * DAY })) });
    try {
      const win = await start(app, scheme);
      await open(win);
      await win.getByRole("button", { name: "Practice" }).first().click();
      const end = win.getByTestId("round-end");
      const option = win.getByText(/^Right \d$/);
      const box = win.getByRole("textbox", { name: "Your answer" });
      for (let i = 0; i < 20; i++) {
        await expect(option.or(box).or(end)).toBeVisible();
        if (await end.isVisible()) break;
        if (await box.isVisible()) {
          await box.fill("Only the nearby keys move.");
          await win.getByRole("button", { name: "Submit answer" }).click();
          await win.getByRole("button", { name: "Save my marks" }).click();
        } else {
          await option.click();
          await win.getByRole("button", { name: "Submit answer" }).click();
        }
        const next = win.getByRole("button", { name: "Next question" });
        await next.click();
        // The answered question goes before the next is looked for.
        await expect(next).toBeHidden();
      }
      await expect(end).toContainText("Round done");
      await snap(win, "26-practice-round-done", theme);
    } finally {
      await close();
    }
  });

  test(`a typed question in practice, in ${theme}`, async () => {
    // At the third success with none typed, the next question is typed.
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 10 * DAY, successesAt: [8, 5] })) });
    try {
      const win = await start(app, scheme);
      await open(win);
      await win.getByRole("button", { name: "Practice" }).first().click();
      const box = win.getByRole("textbox", { name: "Your answer" });
      await box.fill("Only the nearby keys move when a node joins.");
      await snap(win, "23-practice-typed-asking", theme);
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByTestId("self-mark")).toBeVisible();
      await win.getByRole("checkbox", { name: "only nearby keys" }).check();
      await snap(win, "24-practice-grade-yourself", theme);
      await win.getByRole("button", { name: "Save my marks" }).click();
      await expect(win.getByTestId("typed-feedback")).toBeVisible();
      await snap(win, "25-practice-how-you-did-later", theme);
    } finally {
      await close();
    }
  });

  test(`the card's quick check and Explain it, in ${theme}`, async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
    try {
      const win = await start(app, scheme);
      await open(win);
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await win.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(win.getByTestId("lesson-card")).toContainText("Card one");
      await snap(win, "30-quick-check-asking", theme);
      await win.getByText("Wrong 1", { exact: true }).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByRole("button", { name: "Next card" })).toBeVisible();
      await snap(win, "31-quick-check-wrong", theme);
      await win.getByRole("button", { name: "Next card" }).click();
      await win.getByText("Right 2", { exact: true }).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByRole("button", { name: "Next card" })).toBeVisible();
      await snap(win, "32-quick-check-right", theme);
      await win.getByRole("button", { name: "Next card" }).click();
      await win.getByRole("button", { name: "Explain it", exact: true }).click();
      await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys near the new node move.");
      await snap(win, "33-explain-asking", theme);
    } finally {
      await close();
    }
  });

  test(`I already know this, in ${theme}`, async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })) });
    try {
      const win = await start(app, scheme);
      await open(win);
      await win.getByRole("button", { name: "More for this idea" }).click();
    await win.getByRole("menuitem", { name: "I already know this" }).click();
      await snap(win, "40-know-asking", theme);
      await win.getByText(/^Wrong \d$/).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByRole("button", { name: "Next question" })).toBeVisible();
      await snap(win, "41-know-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`a sitting's questions, in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (home) => seed(home, (s) => sittingSpace(s, [
        { title: "Consistent hashing", readDaysAgo: 230, successesDaysAgo: [220] },
        { title: "Virtual nodes", readDaysAgo: 8 },
      ]).then(() => undefined)),
    });
    try {
      const win = await start(app, scheme);
      await win.getByTestId("start-sitting").click();
      await win.getByRole("button", { name: "Ask me" }).click();
      await expect(win.getByTestId("practice-tag")).toBeVisible();
      await snap(win, "50-sitting-practice-asking", theme);
      await win.getByText(/^Right \d$/).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByRole("button", { name: "Next", exact: true })).toBeVisible();
      await snap(win, "51-sitting-practice-right", theme);
      await win.getByRole("button", { name: "Next", exact: true }).click();
      await win.getByText(/^Wrong \d$/).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await expect(win.getByRole("button", { name: "Next", exact: true })).toBeVisible();
      await snap(win, "52-sitting-recall-wrong", theme);
    } finally {
      await close();
    }
  });

  test(`the notes hidden while a question is answered, and shown, in ${theme}`, async () => {
    const { app, close } = await launch({
      before: async (home) => {
        await seed(home, async (s) => {
          await ring(s, { readCardsAt: Date.now() - 2 * DAY });
          const handle = s.record.space((await s.record.spaces())[0]!.id as never);
          const idea = (await handle.state()).areas[0]!.ideas[0]!;
          const note = await handle.startNote({ idea: idea.id });
          await handle.writeNote({ idea: idea.id }, "# Ring\n\nKeys sit on a circle. A node owns the arc before it, so a new node only takes keys from its next neighbour.", note);
        });
        await writeFile(join(home, "notes.json"), `${JSON.stringify({ format: 1, panelOpen: true, hintSeen: 0, reads: {}, dismissed: {} })}\n`);
      },
    });
    try {
      const win = await start(app, scheme);
      await open(win);
      await win.getByRole("button", { name: "Practice" }).first().click();
      await expect(win.getByTestId("notes-cover")).toBeVisible();
      await snap(win, "60-notes-covered", theme);
      await win.getByRole("button", { name: "Show notes" }).click();
      await expect(win.getByTestId("notes-cover")).toHaveCount(0);
      await snap(win, "61-notes-shown-on-a-question", theme);
    } finally {
      await close();
    }
  });
}
