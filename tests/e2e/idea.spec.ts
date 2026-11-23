/** The idea page, on a Space whose lesson and bank are already in the record (the fake model is not asked to write them). */
import { expect, test, type Page } from "@playwright/test";
import type { Seeder } from "./seed";
import { launch } from "./launch";
import { seed } from "./seed";
import { windowUp } from "./ui";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

/** One idea ("Ring") with one key point, a two-card lesson with a tap after each card, five practice taps and a whole typed question. */
async function ring(s: Seeder, options: { readCardsAt?: number } = {}) {
  const now = Date.now();
  const id = await s.space("Hashing", { Partitioning: ["Ring"] }, now - 10 * DAY);
  const handle = s.record.space(id as never);
  const idea = (await handle.state()).areas[0]!.ideas[0]!;
  const kp = idea.keyPoints[0]!.id;
  const tap = (n: number, card?: number) => ({
    keyPoints: [kp], type: "recall" as const, form: "tap" as const, shape: "choose" as const, taughtBy: { sentence: "Taught." }, ...(card === undefined ? {} : { card }),
    prompt: `Which moves when a node joins (${n})?`, options: [{ text: `Right ${n}` }, { text: `Wrong ${n}`, feedback: "Not that." }], key: [0],
  });
  await handle.setTeaching(idea.id, {
    lesson: { opener: { kind: "problem", text: "Suppose a node joins. What moves?" }, cards: [{ text: "Card one says **keys** move.", keyPoints: [kp] }, { text: "Card two says few move.", keyPoints: [kp] }], by: MODEL },
    criteria: [{ keyPoint: kp, mustHaves: ["only nearby keys"], wrongs: [{ text: "all keys", why: "That is mod N." }] }],
    checklist: [],
    questions: [tap(1, 0), tap(2, 1), tap(3), tap(4), tap(5), { keyPoints: [kp], type: "apply", form: "typed", taughtBy: { sentence: "Taught." }, prompt: "Explain the ring.", reference: "Only nearby keys move." }],
    questionsBy: MODEL,
  });
  if (options.readCardsAt !== undefined) {
    s.clock.now = options.readCardsAt;
    await handle.set(idea.id, { opened: true });
    const lesson = (await handle.lesson(idea.id))!;
    for (const c of lesson.cards) await handle.set(idea.id, { progress: { lesson: lesson.file, card: c.card } });
  }
}

async function open(win: Page) {
  await windowUp(win);
  await win.locator('[data-recent="Hashing"]').click();
  await win.getByRole("button", { name: "Ring", exact: true }).click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
}

test("a New idea: skip the problem, read the cards with their taps, Explain it, and it is Learning", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip the problem" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
    await win.getByText("Right 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card two");
    await win.getByText("Right 2", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Explain it" }).click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the keys next to the new node move.");
    await win.keyboard.press("Control+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Done marking" }).click();
    await win.getByRole("button", { name: "Done" }).click();
    await expect(win.getByTestId("idea-head")).toContainText("Learning");
  } finally {
    await close();
  }
});

test("leaving mid-lesson and coming back shows the same card", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip the problem" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("button", { name: "Back to Space" }).click();
    await expect(win.getByTestId("continue")).toContainText("In progress");
    await win.getByTestId("continue").getByRole("button").click();
    await win.getByRole("button", { name: "Continue the lesson" }).click();
    await expect(win.getByTestId("lesson-card")).toContainText("Card one");
  } finally {
    await close();
  }
});

test("practice a day after the lesson: a cold tap, then what counts for today, then a practice tag", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY })) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practise" }).first().click();
    await win.screenshot({ path: "/tmp/idea-practise.png" });
    await expect(win.getByTestId("practice-tag")).toHaveCount(0);
    await win.getByText(/^Right \d$/).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("thats-today")).toContainText("That's what counts for today");
    await win.getByRole("button", { name: "Next question" }).click();
    await expect(win.getByTestId("practice-tag")).toContainText("Practice");
  } finally {
    await close();
  }
});

test("a report on a card writes the lesson again and says so", async () => {
  const { app, close } = await launch({ before: (home) => seed(home, (s) => ring(s)) });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip the problem" }).click();
    await win.getByRole("button", { name: "Report an error in this card" }).click();
    await expect(win.getByTestId("idea-notice")).toContainText("answers until then count for nothing");
  } finally {
    await close();
  }
});
