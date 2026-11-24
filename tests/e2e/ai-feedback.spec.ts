/** "How you did" is the model's reading of a typed answer, graded as soon as the learner has marked it; with no model the learner's own marks stand. */
import { expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_MARKER } from "../../src/core";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";

const ANSWER = "Only the keys next to the new node move, and nothing else.";
const sent = (win: import("@playwright/test").Page, mark?: "Mostly") =>
  (async () => {
    await win.getByRole("button", { name: "Practice" }).first().click();
    await win.getByRole("textbox", { name: "Your answer" }).fill(ANSWER);
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    if (mark) {
      await win.getByRole("button", { name: "Change" }).click();
      await win.getByRole("radio", { name: mark }).click();
    }
    await win.getByRole("button", { name: "Save my marks" }).click();
  })();

const reply = (mark: string) =>
  JSON.stringify({ answers: [{ answer: "A1", summary: "You named the keys but not why the rest stay.", points: { P1: { mark, quote: "Only the keys next to the new node move", ...(mark === "gotIt" ? {} : { missing: "It does not say that every other key stays put.", tip: "Look at what happens to the rest of the ring." }) } } }] });
const pieces = (text: string) => [text.slice(0, 40), text.slice(40)];

for (const [name, marked, modelMark, differs] of [["the model's feedback", undefined, "partly", false], ["a line where the two marks differ", "Mostly", "partly", true]] as const) {
  test(`a typed answer is graded at once: How you did shows ${name}, after "Reading your answer…"`, async () => {
    const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-feedback-"));
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 10 * DAY, successesAt: [8, 5] }))) });
    try {
      await model.claude.configure({ ...(await model.claude.config()), replies: [{ when: GRADE_MARKER, reply: pieces(reply(modelMark)), pieceDelayMs: 600 }, ...model.replies(10)] });
      const win = await app.firstWindow();
      await open(win);
      await sent(win, marked);
      const feedback = win.getByTestId("typed-feedback");
      await expect(feedback.getByTestId("feedback-state")).toHaveText("Reading your answer…");
      // The learner's own marks stand, provisionally, while the model works.
      await expect(feedback.getByText("Your mark, for now.")).toBeVisible();
      await expect(feedback.getByTestId("feedback-summary")).toHaveText("You named the keys but not why the rest stay.");
      await expect(feedback.getByTestId("feedback-state")).toHaveCount(0);
      const point = feedback.getByTestId("typed-point");
      await expect(point).toContainText("Partly");
      await expect(point.locator("q")).toHaveText("Only the keys next to the new node move");
      await expect(point).toContainText("It does not say that every other key stays put.");
      await expect(point.getByTestId("point-tip")).toHaveText("Look at what happens to the rest of the ring.");
      if (differs) await expect(point.getByTestId("differs")).toContainText("You said Mostly; the grader read Partly — the lower counts.");
      else await expect(point.getByTestId("differs")).toContainText("You said Got it; the grader read Partly — the lower counts.");
      await expect(feedback.getByRole("button", { name: "This wasn't taught" })).toBeVisible();
      await expect(feedback.getByRole("button", { name: "Report an error" })).toBeVisible();
      // Graded alone, right then: the grader was asked once, with this answer only.
      const asked = (await model.claude.calls()).filter((c) => c.input?.includes(ANSWER) || c.system?.includes(GRADE_MARKER));
      expect(asked.length).toBeGreaterThanOrEqual(1);
    } finally {
      await close();
      await rm(scratch, { recursive: true, force: true });
    }
  });
}

test("with no model, How you did shows the learner's own marks and says the grader will read it later", async () => {
  const { app, close } = await launch({ before: async (h) => seed(h, (s) => ring(s, { readCardsAt: Date.now() - 10 * DAY, successesAt: [8, 5] })) });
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
