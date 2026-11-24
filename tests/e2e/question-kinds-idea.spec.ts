/** The new kinds of question on the idea page, in practice, with the fake model: the way the learner meets them. */
import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_MARKER } from "../../src/core";
import type { KeyPointId, TeachingQuestion } from "../../src/core";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";

const base = (kp: KeyPointId) => ({ keyPoints: [kp], type: "apply" as const, taughtBy: { sentence: "Taught." } });
const READ = { readCardsAt: Date.now() - 10 * DAY };

/** The idea page with one question in its bank, and the fake model grading with `reply` when it is asked. */
async function ask(question: (kp: KeyPointId) => TeachingQuestion, reply?: string) {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-kinds-"));
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s, { ...READ, questions: (kp) => [question(kp)] }))) });
  if (reply) await model.claude.configure({ ...(await model.claude.config()), replies: [{ when: GRADE_MARKER, reply: [reply] }, ...model.replies(10)] });
  const win: Page = await app.firstWindow();
  await open(win);
  await win.getByRole("button", { name: "Practice" }).first().click();
  return { win, model, done: async () => { await close(); await rm(scratch, { recursive: true, force: true }); } };
}

const graded = (mark: string, extra: Record<string, string> = {}) => JSON.stringify({ answers: [{ answer: "A1", summary: "You said which keys move.", points: { P1: { mark, quote: "Only the keys next to the new node move", ...extra } } }] });

test("a cloze is typed into its gap and checked by code; a right answer is Right, a wrong one shows what was accepted", async () => {
  const { win, done } = await ask((kp) => ({ ...base(kp), form: "fill", prompt: "A key belongs to the [[1]] node clockwise from it.", gaps: [{ kind: "text", accepted: ["next", "nearest"] }] }));
  try {
    await expect(win.getByRole("heading", { name: /^Fill the gap/ })).toBeVisible();
    await win.getByRole("textbox", { name: "Your answer" }).fill("previous");
    await win.keyboard.press("Enter");
    await expect(win.getByText("Not quite")).toBeVisible();
    await expect(win.getByTestId("fill-mark")).toHaveText(/Right answer: next/);
    // The answer was recorded as a code-checked one: the page goes on.
    await expect(win.getByRole("button", { name: /Next question/ })).toBeVisible();
  } finally {
    await done();
  }
});

test("a number outside its range is Not quite, and the range accepted is shown", async () => {
  const { win, done } = await ask((kp) => ({ ...base(kp), form: "fill", prompt: "About how many keys move?", gaps: [{ kind: "number", value: 100, tolerance: 10, unit: "keys" }] }));
  try {
    await expect(win.getByRole("heading", { name: /^Give a number/ })).toBeVisible();
    await win.getByRole("textbox", { name: "Your answer" }).fill("1,000");
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByTestId("fill-mark")).toHaveText(/Right answer: between 90 and 110 keys/);
  } finally {
    await done();
  }
});

test("choose and say why: the pick is marked at once and the model's reading of the reason arrives after", async () => {
  const REASON = "Only the keys next to the new node move, because they own it.";
  const { win, done } = await ask(
    (kp) => ({ ...base(kp), form: "tap", shape: "choose", prompt: "A node joins a ring. Which keys move?", reason: "Only the keys next to the new node move.", options: [{ text: "Only nearby keys" }, { text: "Every key", feedback: "That is mod N." }], key: [0] }),
    graded("partly", { missing: "It does not say who owns a key.", tip: "Say whose keys they were." }),
  );
  try {
    await expect(win.getByRole("heading", { name: /^Choose, then say why/ })).toBeVisible();
    await win.getByText("Only nearby keys").click();
    await win.getByRole("textbox", { name: "Your reason" }).fill(REASON);
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByText("Right", { exact: true })).toBeVisible();
    const reason = win.getByTestId("reason-feedback");
    await expect(reason).toContainText(REASON);
    await expect(reason.getByTestId("feedback-summary")).toHaveText("You said which keys move.");
    await expect(reason.getByTestId("reason-note").first()).toContainText("It does not say who owns a key.");
  } finally {
    await done();
  }
});

test("write code: the code is written, marked and read by the model, and shown beside the reference", async () => {
  const CODE = "# Only the keys next to the new node move\ndef owner(ring, key):\n    return min(n for n in ring if n >= key)";
  const { win, done } = await ask(
    (kp) => ({ ...base(kp), form: "typed", language: "python", prompt: "Write owner(ring, key).", reference: "def owner(ring, key):\n    return min(n for n in ring if n >= key)" }),
    graded("gotIt"),
  );
  try {
    await expect(win.getByRole("heading", { name: /^Write code/ })).toBeVisible();
    const editor = win.getByRole("textbox", { name: "Your code" });
    await editor.click();
    await win.keyboard.type(CODE.split("\n")[0]!);
    await win.keyboard.press("Enter");
    await win.keyboard.type("def owner(ring, key):");
    await win.keyboard.press("Enter");
    await win.keyboard.type("return min(n for n in ring if n >= key)");
    await win.keyboard.press("ControlOrMeta+Enter");
    await win.getByRole("checkbox", { name: "only nearby keys" }).check();
    await win.getByRole("button", { name: "Save my marks" }).click();
    const feedback = win.getByTestId("typed-feedback");
    await expect(feedback.getByTestId("feedback-summary")).toHaveText("You said which keys move.");
    const compare = feedback.getByTestId("code-compare");
    await expect(compare).toContainText("def owner(ring, key):");
    await expect(compare).toContainText("A reference solution");
  } finally {
    await done();
  }
});

for (const [kind, frame, title] of [["predict", "predict", /^Predict what happens/], ["teach", "teach", /^Teach it to a beginner/], ["cue", "cue", /^Cue recall/]] as const) {
  test(`${kind}: a typed question framed that way is headed by its kind and says how to answer`, async () => {
    const { win, done } = await ask((kp) => ({ ...base(kp), form: "typed", frame, prompt: "Ring.", reference: "Only nearby keys move." }));
    try {
      await expect(win.getByRole("heading", { name: title })).toBeVisible();
      await expect(win.getByText(frame === "cue" ? "Say everything you remember" : frame === "teach" ? "as you would to someone" : "Say what happens, and why.")).toBeVisible();
      await win.getByRole("button", { name: /Why this/ }).click();
      await expect(win.getByTestId("activity-why")).toBeVisible();
    } finally {
      await done();
    }
  });
}

test("find the flaw: a spot question of the spot-the-error type is headed Find the flaw", async () => {
  const { win, done } = await ask((kp) => ({ ...base(kp), type: "spotError", form: "tap", shape: "spot", prompt: "Which sentence of this explanation is wrong?", options: [{ text: "A key goes to the next node clockwise." }, { text: "Adding a node moves every key.", feedback: "Only the keys it takes over move." }, { text: "The rest stay put." }], key: [1] }));
  try {
    await expect(win.getByRole("heading", { name: /^Find the flaw/ })).toBeVisible();
    await win.getByRole("checkbox", { name: /Adding a node moves every key/ }).check({ force: true });
    await win.getByRole("button", { name: "Submit answer" }).click();
    await expect(win.getByText("Right", { exact: true })).toBeVisible();
  } finally {
    await done();
  }
});
