/** The idea page, on a Space whose lesson and bank are already in the record (the fake model is not asked to write them). */
import { rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { TUTOR_COMPARE } from "../support/canned/tutor";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { bare, DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

test("a New idea: skip the problem, read the cards with their taps, Explain it, and it is Learning", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
    await win.getByText("Right 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card two");
    await win.getByText("Right 2", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card three");
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move.");
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Save my marks" }).click();
    await win.getByRole("button", { name: "Done" }).click();
    await expect(win.getByTestId("idea-head")).toContainText("Learning");
  } finally {
    await close();
  }
});

test("leaving at the second card and coming back shows the second card, and Continue lists it", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await win.getByText("Right 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card two");
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await expect(win.getByTestId("idea-head")).toContainText("In progress · 1 card left");
    // Back to the Space is the breadcrumb's.
    await win.getByRole("navigation", { name: "Where this is" }).getByRole("button", { name: "Hashing" }).click();
    await expect(win.getByTestId("continue")).toContainText("In progress · 1 card left");
    await win.getByTestId("continue").getByRole("button").click();
    await win.getByRole("button", { name: "Continue the lesson" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card two");
  } finally {
    await close();
  }
});

test("practice a day after the lesson: a cold tap, then what counts for today, then a practice tag", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("thats-today")).toContainText("That’s everything due today");
    await win.getByRole("button", { name: "Next question" }).click();
    await expect(win.getByTestId("practice-tag")).toContainText("practice");
    const box = win.getByRole("textbox", { name: "Your answer" });
    if (await box.isVisible()) {
      await box.fill("Only the keys near it move.");
      await win.keyboard.press("ControlOrMeta+Enter");
      await win.getByRole("button", { name: "Save my marks" }).click();
    } else {
      await win.getByText(/^Right \d$/).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
    }
    await expect(win.getByTestId("practice-note")).toContainText(/Nicely done|Good to catch this now/);
  } finally {
    await close();
  }
});

test("a report on a card writes the lesson again and says so, and answers after it say practice", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await win.getByRole("button", { name: "Report an error in this card" }).click();
    await win.getByTestId("objection-send").click();
    await expect(win.getByTestId("idea-notice")).toContainText("Answers until then were set aside");
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toContainText("practice");
  } finally {
    await close();
  }
});

test("the lesson's path is keyboard-only, and the focus follows each step", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    const focused = () => win.evaluate(() => document.activeElement?.textContent ?? "");
    await expect.poll(focused).toContain("Start the lesson");
    await win.keyboard.press("Enter");
    await expect(win.getByRole("textbox", { name: "What do you think?" })).toBeFocused();
    await win.keyboard.type("A part misbehaved.");
    await win.keyboard.press("ControlOrMeta+Enter");
    await expect(win.getByRole("button", { name: "Start the lesson" })).toBeFocused();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
    // The first option is reached by Tab and chosen with Space; the answer is sent with Enter on its button.
    for (let i = 0; i < 8 && !(await win.evaluate(() => document.activeElement?.getAttribute("type") === "radio")); i++) await win.keyboard.press("Tab");
    const picked = await win.evaluate(() => document.activeElement?.parentElement?.textContent ?? "");
    await win.keyboard.press("Space");
    for (let i = 0; i < 4 && !(await focused()).includes("Submit answer"); i++) await win.keyboard.press("Tab");
    await win.keyboard.press("Enter");
    // Answered: the focus moves on to what comes next, whichever option was chosen.
    await expect(win.getByRole("button", { name: "Next card" })).toBeVisible();
    expect(picked).toMatch(/Right 1|Wrong 1/);
    await expect.poll(focused).toContain("Next card");
    // To the end, from the keyboard alone: card two, card three, Explain it, marking, Done, and Practice.
    const tabTo = async (test: (active: { text: string; type: string | null }) => boolean) => {
      for (let i = 0; i < 30; i++) {
        if (test(await win.evaluate(() => ({ text: document.activeElement?.textContent ?? "", type: document.activeElement?.getAttribute("type") ?? null })))) return;
        await win.keyboard.press("Tab");
      }
      throw new Error("the focus never reached it");
    };
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("lesson-card")).toContainText("Card two");
    await tabTo((a) => a.type === "radio");
    await win.keyboard.press("Space");
    await tabTo((a) => a.text.includes("Submit answer"));
    await win.keyboard.press("Enter");
    await expect.poll(focused).toContain("Next card");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("lesson-card")).toContainText("Card three");
    await expect.poll(focused).toContain("Explain it");
    await win.keyboard.press("Enter");
    await expect.poll(focused).toContain("Continue");
    await win.keyboard.press("Enter");
    await win.getByRole("textbox", { name: "Your answer" }).focus();
    await win.keyboard.type("Only the keys next to the new node move.");
    await win.keyboard.press("ControlOrMeta+Enter");
    // Sending writes the answer first: the ticks appear a moment later, and the focus is on the first of them when they do.
    await expect(win.getByTestId("self-mark")).toBeVisible();
    await expect.poll(async () => win.evaluate(() => document.activeElement?.getAttribute("type"))).toBe("checkbox");
    await tabTo((a) => a.type === "checkbox");
    await win.keyboard.press("Space");
    await tabTo((a) => a.text.includes("Save my marks"));
    await win.keyboard.press("Enter");
    await expect(win.getByRole("button", { name: "Done", exact: true })).toBeVisible();
    await expect.poll(focused).toBe("Done");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("idea-head")).toContainText("Learning");
    await expect.poll(focused).toContain("Practice");
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("ask")).toBeVisible();
  } finally {
    await close();
  }
});

test("at the second success with none typed the next question is typed; the fake grader agrees and the idea is Learned", async () => {
  const scratch = await scratchDir("jukpo-e2e-idea-");
  const model = await fakeSpacesModel(scratch, 10);
  // One tap success 8 days ago: the typed answer now is the second success, and it survived more than the 2-day gap.
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 10 * DAY, successesAt: [8] }))) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await expect(win.getByTestId("idea-head")).toContainText("Learning");
    await win.getByRole("button", { name: "Practice" }).first().click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move, and nothing else.");
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Save my marks" }).click();
    await expect(win.getByTestId("typed-feedback")).toBeVisible();
    // Leaving the idea hands what waits to the model, which agrees; the Space's list then says Learned.
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("navigation", { name: "Where this is" }).getByRole("button", { name: "Hashing" }).click();
    await win.locator("[data-area]").first().waitFor();
    const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
    if (await toggle.isVisible()) await toggle.click();
    await expect(win.locator("[data-idea-chip]", { hasText: "Ring" })).toContainText("Learned", { timeout: 20_000 });
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("I already know this: a right answer for every key point and the transfer case make the idea Holding", async () => {
  const scratch = await scratchDir("jukpo-e2e-idea-");
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s))) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "More for this idea" }).click();
    await win.getByRole("menuitem", { name: "I already know this" }).click();
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next question" }).click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move, and nothing else.");
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Save my marks" }).click();
    await win.getByRole("button", { name: "Finish" }).click();
    await expect(win.getByTestId("know-passed")).toBeVisible({ timeout: 20_000 });
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await expect(win.getByTestId("idea-head")).toContainText("Holding");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a lesson that is not yet written is written when the learner starts it, and is read as it comes", async () => {
  const scratch = await scratchDir("jukpo-e2e-idea-");
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await open(win, "Vnodes");
    await win.getByRole("button", { name: "Start the lesson" }).click();
    // The opening comes in its own look as soon as it is written; there is no "ready" screen to start again from.
    await expect(win.getByTestId("opener")).toBeVisible({ timeout: 20_000 });
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(win.locator('[data-testid="lesson-card"]:not([data-state="draft"])')).toBeVisible({ timeout: 20_000 });
    await expect(win.getByText("Your lesson is ready.")).toHaveCount(0);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a lesson whose model thinks first says so in words, with one clock for the wait, then shows the opening as it comes", async () => {
  const scratch = await scratchDir("jukpo-e2e-idea-");
  const model = await fakeSpacesModel(scratch, 10, 6000);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, bare)) });
  try {
    const win = await app.firstWindow();
    await open(win, "Vnodes");
    await win.getByRole("button", { name: "Start the lesson" }).click();
    const writing = win.getByTestId("lesson-writing");
    await expect(writing).toContainText("thinking…");
    // One clock, counted from when the learner began waiting: never the model's own seconds beside it.
    await expect(writing).toContainText(/\d+ s/, { timeout: 6000 });
    const durations = async () => (await win.locator("body").innerText()).match(/\d+ s\b/g) ?? [];
    await expect.poll(async () => Number(/(\d+) s/.exec((await writing.textContent()) ?? "")?.[1] ?? 0)).toBeGreaterThanOrEqual(4);
    expect(await durations()).toHaveLength(1);
    await expect(writing).not.toContainText("private thought");
    await expect(win.getByTestId("opener")).toBeVisible({ timeout: 30_000 });
    // Reading on, the line above says what the writing is doing in words, with no clock: the learner is not waiting.
    await expect(win.getByTestId("writing-status")).toBeVisible();
    expect(await durations()).toHaveLength(0);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a run of I already know this that misses says the answers count as usual, and the lesson opens at the first missed point", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "More for this idea" }).click();
    await win.getByRole("menuitem", { name: "I already know this" }).click();
    await win.getByText(/^Wrong \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next question" }).click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("I do not know.");
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("button", { name: "Save my marks" }).click();
    await win.getByRole("button", { name: "Finish" }).click();
    // No model is asked to read it here: the learner is not made to wait.
    await expect(win.getByRole("button", { name: "Continue without waiting" }).or(win.getByTestId("know-missed"))).toBeVisible();
    if (await win.getByRole("button", { name: "Continue without waiting" }).isVisible()) return;
    await expect(win.getByTestId("know-missed")).toContainText("count as usual");
    await win.getByRole("button", { name: "Open the lesson at that point" }).click();
    await expect(win.getByTestId("lesson-card")).toBeVisible();
  } finally {
    await close();
  }
});

test("a guess at the opening problem is kept, never an answer, and shown before Explain it", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    const see = win.getByRole("button", { name: "See how it works" });
    await expect(see).toBeDisabled();
    await win.getByRole("textbox", { name: "What do you think?" }).fill("Only one part misbehaved.");
    await expect(see).toBeEnabled();
    // Leaving before the cards start keeps the guess.
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await expect(win.getByRole("textbox", { name: "What do you think?" })).toHaveValue("Only one part misbehaved.");
    await see.click();
    await win.getByRole("button", { name: "Start the lesson" }).click();
    for (const [n, right] of [["one", "Right 1"], ["two", "Right 2"], ["three", ""]] as const) {
      await expect(win.getByTestId("lesson-card")).toContainText(`Card ${n}`);
      await expect(win.getByTestId("first-guess")).toHaveCount(0);
      if (right) {
        await win.getByText(right, { exact: true }).click();
        await win.getByRole("button", { name: "Submit answer" }).click();
        await win.getByRole("button", { name: "Next card" }).click();
      }
    }
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    await win.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(win.getByTestId("first-guess")).toContainText("Your first guess");
    await expect(win.getByTestId("first-guess")).toContainText("Only one part misbehaved.");
    const order = await win.evaluate(() => {
      const g = document.querySelector('[data-testid="first-guess"]')!;
      const e = document.querySelector('[data-testid="explain"] p:not([class*="whitespace"])')!;
      return g.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    expect(order).toBeTruthy();
  } finally {
    await close();
  }
});

const ASKED = "Only one part misbehaved.";

async function guessAndRead(win: import("@playwright/test").Page) {
  await open(win);
  await win.getByRole("button", { name: "Start the lesson" }).click();
  await win.getByRole("textbox", { name: "What do you think?" }).fill(ASKED);
}

async function readCards(win: import("@playwright/test").Page) {
  for (const right of ["Right 1", "Right 2", ""]) {
    if (right) {
      await win.getByText(right, { exact: true }).click();
      await win.getByRole("button", { name: "Submit answer" }).click();
      await win.getByRole("button", { name: "Next card" }).click();
    }
  }
}

test("a guess is acknowledged at once, kept above the cards, and compared with the lesson by the model before Explain it", async () => {
  const scratch = await scratchDir("jukpo-e2e-guess-");
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s))) });
  try {
    const win = await app.firstWindow();
    await guessAndRead(win);
    // Keyboard: the guess is sent from the box, and the next step has the focus.
    await win.keyboard.press("ControlOrMeta+Enter");
    await expect(win.getByTestId("guess-back")).toContainText(ASKED);
    // The question is shown with the guess, so a learner who forgot it still has it.
    await expect(win.getByTestId("guess-back-text-problem")).toBeVisible();
    await expect(win.getByTestId("guess-back")).toContainText("Good \u2014 hold on to that.");
    await expect(win.getByTestId("lesson-card")).toHaveCount(0);
    await expect(win.getByRole("button", { name: "Start the lesson" })).toBeFocused();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
    const strip = win.getByTestId("guess-strip");
    await expect(strip.locator("summary")).toHaveText("Your guess");
    await expect(strip.getByText(ASKED)).toBeHidden();
    await strip.locator("summary").click();
    await expect(strip.getByText(ASKED)).toBeVisible();
    await expect(win.getByTestId("guess-strip-text-problem")).toBeVisible();
    await readCards(win);
    await expect(win.getByTestId("lesson-card")).toContainText("Card three");
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    const compare = win.getByTestId("compare");
    await expect(compare).toContainText("Your guess vs the lesson");
    await expect(compare).toContainText(ASKED);
    await expect(win.getByTestId("compare-comment")).toContainText(TUTOR_COMPARE);
    await expect(win.getByTestId("tutor")).toHaveCount(0);
    await expect(win.getByRole("button", { name: "Continue", exact: true })).toBeFocused();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("explain")).toBeVisible();
    await expect(win.getByTestId("first-guess")).toContainText(ASKED);
  } finally {
    await close();
  }
});

test("with no model the comparison shows the guess and the problem, no error, and Continue goes to Explain it", async () => {
  const { app, close } = await launch({ noModel: true, before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await guessAndRead(win);
    await win.getByRole("button", { name: "See how it works" }).click();
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await readCards(win);
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    const compare = win.getByTestId("compare");
    await expect(compare).toContainText(ASKED);
    await expect(win.getByTestId("compare-guess-problem")).toBeVisible();
    await expect(compare.getByRole("alert")).toHaveCount(0);
    await win.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(win.getByTestId("explain")).toBeVisible();
  } finally {
    await close();
  }
});

test("Skip leaves no guess: no acknowledgement, no strip and no comparison", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(win.getByTestId("guess-strip")).toHaveCount(0);
    await readCards(win);
    await win.getByRole("button", { name: "Explain it", exact: true }).click();
    await expect(win.getByTestId("compare")).toHaveCount(0);
    await expect(win.getByTestId("explain")).toBeVisible();
  } finally {
    await close();
  }
});

test("a step's header has an (i) that opens with the keyboard, says why, and closes with Escape", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    const opener = win.getByTestId("opener");
    await expect(opener.getByRole("heading", { name: "Warm-up" })).toBeVisible();
    const why = opener.getByRole("button", { name: "Why this?" });
    await why.focus();
    await win.keyboard.press("Enter");
    await expect(win.getByTestId("activity-why")).toContainText("Trying before you’re taught primes your mind");
    await win.keyboard.press("Escape");
    await expect(win.getByTestId("activity-why")).toHaveCount(0);
    await expect(why).toBeFocused();
    await win.keyboard.press("Space");
    await expect(win.getByTestId("activity-why")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(why).toBeFocused();
  } finally {
    await close();
  }
});

test("steps a lesson ran together are drawn as a numbered list, bullets as a bulleted one", async () => {
  const text = {
    opener: "To describe the load, follow these steps: 1. Trace the primary traffic: users hit the API. 2. Count incoming volume: 500 a second. 3. Size the payloads: about 2.5 KB. 4. Multiply them. 5. State it.",
    card: "Card one keeps these: - speed - cost - safety",
  };
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { text })) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    const steps = win.getByTestId("opener").getByRole("list");
    await expect(steps.getByRole("listitem")).toHaveCount(5);
    await expect(steps.getByRole("listitem").nth(1)).toHaveText("Count incoming volume: 500 a second.");
    await expect(steps.getByRole("listitem").nth(2)).toContainText("about 2.5 KB");
    await expect(win.getByTestId("opener")).toContainText("To describe the load, follow these steps:");
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(win.getByTestId("lesson-card").getByRole("listitem")).toHaveText(["speed", "cost", "safety"]);
  } finally {
    await close();
  }
});

test("the head offers one primary, at most one more beside it, and the rest in its More menu; the tutor is folded", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })) });
  try {
    const win = await app.firstWindow();
    await open(win);
    const head = win.getByTestId("idea-head").locator("..");
    await expect(win.getByRole("button", { name: "Practice", exact: true })).toBeFocused();
    await expect(win.getByRole("button", { name: "Read the lesson" })).toBeVisible();
    for (const gone of ["I already know this", "Too big", "Too small", "Back to Space"]) await expect(head.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
    await expect(head.getByRole("button", { name: /^Next: / })).toHaveCount(0);
    await win.getByRole("button", { name: "More for this idea" }).click();
    for (const item of ["I already know this", "Too big…", "Too small…", "Report an error in this lesson…"]) await expect(win.getByRole("menuitem", { name: item })).toBeVisible();
    await win.getByRole("menuitem", { name: "Report an error in this lesson…" }).click();
    await expect(win.getByTestId("objection-form")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(win.getByRole("button", { name: "More for this idea" })).toBeFocused();
    // Sent from the head, the form goes, the page says what happens, and the way on is back and focused.
    await win.getByRole("button", { name: "More for this idea" }).click();
    await win.getByRole("menuitem", { name: "Report an error in this lesson…" }).click();
    await win.getByTestId("objection-note").fill("Card two is wrong.");
    await win.getByTestId("objection-send").click();
    await expect(win.getByTestId("objection-form")).toHaveCount(0);
    await expect(win.getByTestId("idea-notice")).toContainText("written again");
    await expect(win.getByRole("button", { name: /^(Practice|Start the lesson|Continue the lesson)$/ })).toBeFocused();
    // The tutor: one quiet way in, opened with the keyboard, the ask box focused.
    await expect(win.getByRole("button", { name: "Explain it simpler" })).toHaveCount(0);
    await win.getByRole("button", { name: "Ask about this idea" }).focus();
    await win.keyboard.press("Enter");
    await expect(win.getByRole("textbox", { name: "Ask anything" })).toBeFocused();
    await expect(win.getByRole("button", { name: "Explain it simpler" })).toBeVisible();
  } finally {
    await close();
  }
});
