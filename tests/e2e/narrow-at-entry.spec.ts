/**
 * Narrowing at entry, against the fake model: a line that names a whole discipline ("Chemistry") comes back as a
 * question; a pick, Keep, words of their own and the keys 1 to 4 and Esc each lead on without asking again, and a
 * focused line is mapped with no question.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { openPlus, patiently, spaceRows, windowUp } from "../support/ui";

async function withModel(run: (win: Page) => Promise<void>) {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-narrow-"));
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: (h) => model.choose(h) });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await run(win);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

const page = (win: Page) => win.getByRole("region", { name: "New space" });

/** Opens the page, writes the line and asks for the Space. */
async function write(win: Page, line: string) {
  await openPlus(win, "New space");
  await page(win).getByRole("textbox", { name: "What do you want to learn?" }).fill(line);
  await page(win).getByRole("button", { name: "Create space" }).click();
}

const question = (win: Page) => win.getByTestId("space-question");

test("a whole discipline asks which part first, and picking one makes that Space", async () => {
  await withModel(async (win) => {
    await write(win, "Chemistry");
    await expect(question(win)).toHaveText("Which part of chemistry do you want to start with?");
    const choices = page(win).getByRole("group", { name: "Choices" }).getByRole("button");
    await expect(choices).toHaveText(["1General chemistry", "2Organic chemistry", "3Physical chemistry", "4Biochemistry"]);
    await choices.nth(1).click();
    await expect(page(win)).toHaveCount(0, { timeout: patiently(15_000) });
    await expect.poll(() => spaceRows(win)).toEqual(["Organic chemistry"]);
  });
});

test("Keep maps the broad line as it is, without a second question", async () => {
  await withModel(async (win) => {
    await write(win, "Chemistry");
    await expect(question(win)).toBeVisible();
    await page(win).getByRole("button", { name: "Keep “Chemistry”" }).click();
    await expect(page(win)).toHaveCount(0, { timeout: patiently(15_000) });
    await expect.poll(() => spaceRows(win)).toEqual(["Chemistry"]);
  });
});

test("Say it another way sends their words with Enter and makes that Space", async () => {
  await withModel(async (win) => {
    await write(win, "Chemistry");
    const box = page(win).getByRole("textbox", { name: "Say it another way" });
    await box.fill("the periodic table");
    // Digits typed in the box are words, not picks.
    await box.pressSequentially(" 2");
    await expect(box).toHaveValue("the periodic table 2");
    await box.fill("the periodic table");
    await box.press("Enter");
    await expect(page(win)).toHaveCount(0, { timeout: patiently(15_000) });
    await expect.poll(() => spaceRows(win)).toEqual(["The periodic table"]);
  });
});

test("Esc goes back to the words, which are kept, and the line is not asked about again", async () => {
  await withModel(async (win) => {
    await write(win, "Chemistry");
    await expect(question(win)).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(page(win).getByRole("textbox", { name: "What do you want to learn?" })).toHaveValue("Chemistry");
    // The same line is not asked about again: it is mapped.
    await page(win).getByRole("button", { name: "Create space" }).click();
    await expect(page(win)).toHaveCount(0, { timeout: patiently(15_000) });
    await expect.poll(() => spaceRows(win)).toEqual(["Chemistry"]);
  });
});

test("the key 2 picks the second choice", async () => {
  await withModel(async (win) => {
    await write(win, "Chemistry");
    await expect(question(win)).toBeVisible();
    await expect(page(win).getByRole("group", { name: "Choices" }).getByRole("button").first()).toBeFocused();
    await win.keyboard.press("2");
    await expect(page(win)).toHaveCount(0, { timeout: patiently(15_000) });
    await expect.poll(() => spaceRows(win)).toEqual(["Organic chemistry"]);
  });
});

test("a focused subject is mapped with no question", async () => {
  await withModel(async (win) => {
    await write(win, "Organic chemistry for the MCAT");
    await expect(page(win)).toHaveCount(0, { timeout: patiently(15_000) });
    await expect.poll(() => spaceRows(win)).toEqual(["Photosynthesis"]);
  });
});
