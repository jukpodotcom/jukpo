/** Support for the rich-text tests and screens: a lesson written by the fake model with a table, maths, code, HTML and a diagram in its first card, opened in both themes. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { lessonReply, sentenceOf } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "./fakes";
import { launch } from "./launch";
import { bare, open } from "./ring";
import { seed } from "./seed";

export const card = (diagram: string) =>
  [
    `Card 1 begins. ${sentenceOf(1)} It ends.`,
    "| Light | Absorbed |\n| --- | --- |\n| Red | **yes** |\n| Green | `no` |",
    "The energy of a photon is $E = h\\nu$, and across a membrane:\n\n$$\\Delta G = -nF\\Delta\\psi$$",
    "```mermaid\n" + diagram + "\n```",
    "```python\nprint(\"light\")\n```",
    "<script>window.hacked = 1</script> <img src=x onerror=\"window.hacked = 2\"> [a link](https://example.com) ![remote](https://example.com/x.png)",
  ].join("\n\n");

export const FLOW = "flowchart LR\n  A[Light] --> B[Chlorophyll]\n  B --> C{Enough?}\n  C -->|yes| D[ATP]\n  C -->|no| A";

const OPENERS = { fact: { kind: "hook", text: "A fact to wonder at." }, concept: { kind: "problem", text: "Suppose this happens. What would you do?" }, procedure: { kind: "worked", text: "Step one, step two." }, viewpoint: { kind: "take", text: "What is your take?" } } as const;

/** The fake model, writing a lesson whose first card is `card(diagram)`, whatever the idea's kind. */
async function lesson(scratch: string, diagram: string) {
  const model = await fakeSpacesModel(scratch, 10);
  const config = await model.claude.config();
  const cards = [1, 2, 3].map((n) => ({ text: n === 1 ? card(diagram) : `Card ${n} begins. ${sentenceOf(n)} It ends.`, points: [`P${n}`], check: { shape: "choose", type: "recall", prompt: `Which is true of key point ${n}?`, options: [{ text: `Right answer ${n}`, right: true }, { text: `Wrong one ${n}a`, wrong: `P${n}.W1` }, { text: `Wrong one ${n}b`, wrong: `P${n}.W2` }], taughtBy: sentenceOf(n) } }));
  const replies = (Object.keys(OPENERS) as (keyof typeof OPENERS)[]).map((kind) => ({ when: `Kind: ${kind}`, reply: [lessonReply({ opener: OPENERS[kind], cards, extra: kind === "procedure" ? { checklist: ["Do it once"] } : undefined })] }));
  await model.claude.configure({ ...config, replies: [...replies, ...(config.replies ?? [])] });
  return model;
}

async function toCard(win: Page) {
  await open(win, "Vnodes");
  const start = win.getByRole("button", { name: "Start the lesson" });
  await start.click();
  // Written while the learner waits: the opening comes up, or first a screen saying the lesson is ready.
  const ready = win.getByText("Your lesson is ready.");
  const skip = win.getByRole("button", { name: "Skip", exact: true });
  await expect(async () => {
    if (await ready.isVisible()) await start.click();
    await expect(skip).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await skip.click();
  await expect(win.getByTestId("lesson-card")).toBeVisible();
}

/** Runs `check` on the lesson card in Graphite, then (the theme changed under the open card) in Paper. */
export async function run(diagram: string, check: (win: Page, theme: string) => Promise<void>) {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-rich-"));
  const model = await lesson(scratch, diagram);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await seed(h, bare)) });
  try {
    for (const [scheme, theme] of [["dark", "graphite"], ["light", "paper"]] as const) {
      const win = await app.firstWindow();
      await win.emulateMedia({ colorScheme: scheme });
      if (theme === "graphite") await toCard(win);
      await check(win, theme);
    }
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

