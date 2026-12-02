/**
 * "How you did" is the model's reading of a typed answer, graded the moment it is sent; with no model the learner marks
 * it, and their own marks stand.
 */
import { expect, test } from "@playwright/test";
import { rm } from "node:fs/promises";
import { GRADE_MARKER } from "../../src/core/grading";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

const ANSWER = "Only the keys next to the new node move, and nothing else.";
/** Sent and, with no model that can grade it, marked by the learner. */
const sent = (win: import("@playwright/test").Page) =>
  (async () => {
    await win.getByRole("button", { name: "Practice" }).first().click();
    await win.getByRole("textbox", { name: "Your answer" }).fill(ANSWER);
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Save my marks" }).click();
  })();

const reply = (mark: string) =>
  JSON.stringify({
    answers: [
      {
        answer: "A1",
        summary: "You named the keys but not why the rest stay.",
        points: {
          P1: {
            mark,
            quote: "Only the keys next to the new node move",
            missing: "It does not say that every other key stays put.",
            tip: "Look at what happens to the rest of the ring.",
          },
        },
      },
    ],
  });
const pieces = (text: string) => [text.slice(0, 40), text.slice(40)];

test(
  "a typed answer is graded by the " +
    "model at once: the question and " +
    "marks lead, the " +
    "full answers are " +
    "optional, each thing is said once",
  async () => {
    const scratch = await scratchDir("jukpo-e2e-feedback-");
    const model = await fakeSpacesModel(scratch);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (
        await model.choose(h),
        await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 10 * DAY, successesAt: [8, 5] }))
      ),
    });
    try {
      // The grade is held until the test has seen the answer being read, so how long that takes does not matter.
      await model.claude.configure({
        ...(await model.claude.config()),
        replies: [{ when: GRADE_MARKER, reply: pieces(reply("partly")), holdUntil: "grade" }, ...model.replies()],
      });
      const win = await app.firstWindow();
      await open(win);
      await win.getByRole("button", { name: "Practice" }).first().click();
      await win.getByRole("textbox", { name: "Your answer" }).fill(ANSWER);
      await win.keyboard.press("ControlOrMeta+Enter");
      // At once: no marking of the learner's; the question and point lead while the full answers stay folded; Next is
      // live.
      const feedback = win.getByTestId("typed-feedback");
      await expect(feedback.getByTestId("feedback-state")).toHaveText("Reading your answer…");
      await expect(win.getByTestId("self-mark")).toHaveCount(0);
      await expect(feedback.getByTestId("answered-question")).toBeVisible();
      await expect(feedback.getByTestId("typed-point")).toHaveAttribute("data-state", "reading");
      const compare = feedback.getByTestId("answer-compare");
      await expect(compare).not.toHaveAttribute("open", "");
      await expect(feedback.getByTestId("your-answer")).not.toBeVisible();
      await compare.getByText("Compare the full answers").click();
      await expect(feedback.getByTestId("your-answer")).toHaveText(ANSWER);
      await expect(feedback.getByTestId("good-answer")).toBeVisible();
      await expect(win.getByRole("button", { name: "Next question" })).toBeEnabled();
      await expect(win.getByTestId("idea-where")).toHaveText("How you did");
      await model.claude.release("grade");
      // The grade lands: the summary once at the top, the mark, the learner's words, what was missing said from the
      // must-haves.
      await expect(feedback.getByTestId("feedback-summary")).toHaveText(
        "You named the keys but not why the rest stay.",
      );
      await expect(feedback.getByTestId("feedback-state")).toHaveCount(0);
      const point = feedback.getByTestId("typed-point");
      await expect(point).toContainText("Partly");
      await expect(point.locator("q")).toHaveText("Only the keys next to the new node move");
      await expect(point.getByTestId("point-missing")).toHaveText("Missing: only nearby keys.");
      await expect(point.getByTestId("point-tip")).toHaveCount(0);
      // No learner mark: no "the lower counts" line; something held against them can be disputed.
      await expect(point.getByTestId("differs")).toHaveCount(0);
      await point.getByRole("button", { name: "I did say that" }).click();
      await expect(point.getByTestId("disputed")).toBeVisible();
      await expect(feedback.getByRole("button", { name: "This wasn't taught" })).toBeVisible();
      await expect(feedback.getByRole("button", { name: "Report an error" })).toBeVisible();
    } finally {
      await close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);

test("with no model, How you did shows the learner's own marks and says the grader will read it later", async () => {
  const { app, close } = await launch({
    before: async (h) => seed(h, (s) => ring(s, { readCardsAt: Date.now() - 10 * DAY, successesAt: [8, 5] })),
  });
  try {
    const win = await app.firstWindow();
    await open(win);
    await sent(win);
    const feedback = win.getByTestId("typed-feedback");
    await expect(feedback.getByTestId("feedback-state")).toHaveText("The grader will read it later.");
    await expect(feedback.getByTestId("typed-point")).toContainText("Got it");
    await expect(feedback.getByRole("button", { name: "Report an error" })).toBeVisible();
  } finally {
    await close();
  }
});
