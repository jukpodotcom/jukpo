/** The model's thinking: hidden behind a quiet button by a wait, shown as plain text when asked, never for the question tasks, and off when the setting says so. */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeSpacesModel } from "./fakes";
import { launch } from "./launch";
import { bare, open } from "./ring";
import { seed } from "./seed";

const THOUGHT = "Weighing the opener against the <b>cards</b> before I write.";

async function startLesson(options: { showThinking?: boolean } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-thinking-"));
  const model = await fakeSpacesModel(scratch, 10, 3500, THOUGHT);
  const launched = await launch({ env: model.env, before: async (h) => (await model.choose(h, options), await seed(h, bare)) });
  const win = await launched.app.firstWindow();
  await open(win, "Vnodes");
  await win.getByRole("button", { name: "Start the lesson" }).click();
  return { win, writing: win.getByTestId("lesson-writing"), ...launched, close: async () => (await launched.close(), await rm(scratch, { recursive: true, force: true })) };
}

test("the lesson wait has a quiet button; pressing it shows the thinking as plain text, and the choice is kept; the questions' wait never has one", async () => {
  const { writing, home, close } = await startLesson();
  try {
    const toggle = writing.getByTestId("thinking-toggle");
    await expect(toggle).toHaveText("Show thinking");
    // Nothing of the thought is on the page until it is asked for.
    await expect(writing).not.toContainText("Weighing the opener");
    await toggle.click();
    const panel = writing.getByTestId("thinking-panel");
    // Plain text: the tags a model wrote are letters on the screen, not markup.
    await expect(panel).toContainText(THOUGHT);
    expect(await panel.locator("b").count()).toBe(0);
    await expect(toggle).toHaveText("Hide thinking");
    // Kept per device, in the device folder.
    await expect.poll(async () => JSON.parse(await readFile(join(home, "appearance.json"), "utf8").catch(() => "{}")).thinkingOpen).toBe(true);
    // Then the questions are written from the lesson: the model thinks again, and none of that may be shown.
    await expect(writing).toContainText(/The questions are written from this lesson/, { timeout: 30_000 });
    await expect(writing).toContainText("The model is thinking");
    await expect(writing.getByTestId("thinking-toggle")).toHaveCount(0);
    await expect(writing.getByTestId("thinking-panel")).toHaveCount(0);
    await expect(writing).not.toContainText("Weighing the opener");
  } finally {
    await close();
  }
});

test("with Show the model's thinking off there is no button, and the setting is in Settings › Model", async () => {
  const { win, writing, home, close } = await startLesson({ showThinking: false });
  try {
    await expect(writing).toContainText("The model is thinking");
    await expect(writing.getByTestId("thinking-toggle")).toHaveCount(0);
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
    const on = win.getByRole("switch", { name: "Show the model’s thinking" });
    await expect(on).not.toBeChecked();
    await on.click();
    await expect(on).toBeChecked();
    await expect.poll(async () => JSON.parse(await readFile(join(home, "settings.json"), "utf8")).models.showThinking).toBe(true);
  } finally {
    await close();
  }
});
