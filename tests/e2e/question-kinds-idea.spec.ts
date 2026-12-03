/**
 * The kinds of question on the idea page, in practice, with the fake model: one launch meets each the way the learner
 * does. How each is checked (a fill by code, a pick before its reason, the kind each question is) is the core's:
 * src/core/learning/fill.test.ts, taps.test.ts, kinds.test.ts and src/core/study/grader.test.ts; each kind's own
 * controls are question-kinds.spec.ts's.
 */
import { expect, test, type Page } from "@playwright/test";
import { rm } from "node:fs/promises";
import { GRADE_MARKER } from "../../src/core/grading";
import type { KeyPointId } from "../../src/core";
import type { TeachingQuestion } from "../../src/core/record/space-teaching";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

const base = (kp: KeyPointId) => ({
  keyPoints: [kp],
  asks: "explain" as const,
  target: 0,
  taughtBy: { sentence: "Taught." },
});
const READ = { readCardsAt: Date.now() - 10 * DAY };
const SAID = "Only the keys next to the new node move";

/** The idea page with `questions` as its bank, and the fake model grading every answer with `reply`, in practice. */
async function practise(questions: (kp: KeyPointId) => TeachingQuestion[], reply: string) {
  const scratch = await scratchDir("jukpo-e2e-kinds-");
  const model = await fakeSpacesModel(scratch);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s, { ...READ, questions }))),
  });
  await model.claude.configure({
    ...(await model.claude.config()),
    replies: [{ when: GRADE_MARKER, reply: [reply] }, ...model.replies()],
  });
  const win: Page = await app.firstWindow();
  await open(win);
  await win.getByRole("button", { name: "Practice" }).first().click();
  return {
    win,
    done: async () => {
      await close();
      await rm(scratch, { recursive: true, force: true });
    },
  };
}

const KINDS = {
  reason: /^Choose, then say why/,
  code: /^Write code/,
  predict: /^Predict what happens/,
  teach: /^Teach it to a beginner/,
  cue: /^Cue recall/,
  flaw: /^Find the flaw/,
} as const;
const HOW = {
  predict: "Say what happens, and why.",
  teach: "as you would to someone",
  cue: "Say everything you remember",
} as const;

test(
  "each kind of " +
    "question is headed " +
    "by its kind and answered " +
    "its way; a reason and code " +
    "are read by the model after",
  async () => {
    const REASON = `${SAID}, because they own it.`;
    const CODE = `# ${SAID}\ndef owner(ring, key):\n    return min(n for n in ring if n >= key)`;
    // "mostly" counts as right, so every kind is reached in one round: two answers short of that would bring the lesson
    // offer first.
    const reply = JSON.stringify({
      answers: [
        {
          answer: "A1",
          summary: "You said which keys move.",
          points: {
            P1: {
              mark: "mostly",
              quote: SAID,
              missing: "It does not say who owns a key.",
              tip: "Say whose keys they were.",
            },
          },
        },
      ],
    });
    const { win, done } = await practise(
      (kp) => [
        {
          ...base(kp),
          form: "tap",
          shape: "choose",
          prompt: "A node joins a ring. Which keys move?",
          reason: "Only the keys next to the new node move.",
          options: [{ text: "Only nearby keys" }, { text: "Every key", feedback: "That is mod N." }],
          key: [0],
        },
        {
          ...base(kp),
          form: "typed",
          language: "python",
          prompt: "Write owner(ring, key).",
          reference: "def owner(ring, key):\n    return min(n for n in ring if n >= key)",
        },
        ...(["predict", "teach", "recall"] as const).map((asks) => ({
          ...base(kp),
          form: "typed" as const,
          asks,
          prompt: `Ring (${asks}).`,
          reference: "Only nearby keys move.",
        })),
        {
          ...base(kp),
          asks: "critique",
          form: "tap",
          shape: "spot",
          prompt: "Which sentence of this explanation is wrong?",
          options: [
            { text: "A key goes to the next node clockwise." },
            { text: "Adding a node moves every key.", feedback: "Only the keys it takes over move." },
            { text: "The rest stay put." },
          ],
          key: [1],
        },
      ],
      reply,
    );
    try {
      const seen = new Set<keyof typeof KINDS>();
      for (let n = 0; n < Object.keys(KINDS).length; n++) {
        if (n > 0) await win.getByRole("button", { name: /Next question/ }).click();
        // The question asked now (the one answered stays until it is replaced), whichever kind the round brings next.
        const heading = win.locator('[data-testid="ask"]:not([data-answered])').getByRole("heading", {
          name: new RegExp(
            Object.values(KINDS)
              .map((k) => k.source)
              .join("|"),
          ),
        });
        await expect(heading).toBeVisible();
        const text = (await heading.textContent())!;
        const kind = (Object.keys(KINDS) as (keyof typeof KINDS)[]).find((k) => KINDS[k].test(text))!;
        expect(seen).not.toContain(kind);
        seen.add(kind);
        const ask = win.getByTestId("ask").filter({ has: win.getByRole("heading", { name: KINDS[kind] }) });
        if (kind === "reason") {
          // The pick is marked at once, and the model's reading of the reason arrives after.
          await ask.getByText("Only nearby keys").click();
          await ask.getByRole("textbox", { name: "Your reason" }).fill(REASON);
          await ask.getByRole("button", { name: "Submit answer" }).click();
          await expect(ask.getByText("Right", { exact: true })).toBeVisible();
          const reason = ask.getByTestId("reason-feedback");
          await expect(reason).toContainText(REASON);
          await expect(reason.getByTestId("feedback-summary")).toHaveText("You said which keys move.");
          await expect(reason.getByTestId("reason-note").first()).toContainText("It does not say who owns a key.");
        } else if (kind === "code") {
          // The code is written, read by the model at once (no marking of the learner's), and shown beside the
          // reference.
          await ask.getByRole("textbox", { name: "Your code" }).click();
          const [comment, def, body] = CODE.split("\n") as [string, string, string];
          await win.keyboard.type(comment);
          await win.keyboard.press("Enter");
          await win.keyboard.type(def);
          await win.keyboard.press("Enter");
          await win.keyboard.type(body.trim());
          await win.keyboard.press("ControlOrMeta+Enter");
          const feedback = win.getByTestId("typed-feedback");
          await expect(feedback.getByTestId("feedback-summary")).toHaveText("You said which keys move.");
          const compare = feedback.getByTestId("code-compare");
          await expect(compare).toContainText("def owner(ring, key):");
          await expect(compare).toContainText("A reference solution");
        } else if (kind === "flaw") {
          await ask.getByRole("checkbox", { name: /Adding a node moves every key/ }).check({ force: true });
          await ask.getByRole("button", { name: "Submit answer" }).click();
          await expect(ask.getByText("Right", { exact: true })).toBeVisible();
        } else {
          // A typed question framed this way says how to answer it, and why it is asked so.
          await expect(ask.getByText(HOW[kind])).toBeVisible();
          await ask.getByRole("button", { name: /Why this/ }).click();
          await expect(win.getByTestId("activity-why")).toBeVisible();
          await win.keyboard.press("Escape");
          await expect(win.getByTestId("activity-why")).toHaveCount(0);
          await ask.getByRole("textbox", { name: "Your answer" }).fill(`${SAID}.`);
          await ask.getByRole("button", { name: "Submit answer" }).click();
          await expect(win.getByTestId("typed-feedback").getByTestId("feedback-summary")).toHaveText(
            "You said which keys move.",
          );
        }
      }
    } finally {
      await done();
    }
  },
);
