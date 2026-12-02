/**
 * Settings › Model › Customize by task, against a fake `claude`: a task moved to a model of its own and given
 * instructions of the learner's is kept in the device folder's tasks.json, never the record; a save that fails keeps
 * the editor open; Reset puts each back, and Reset all puts every task back. That a request then carries the chosen
 * model, the learner's instructions and the fixed contract last is the core's (src/core/models/models.test.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fixedPart } from "../../src/core/models/tasks";
import { TASKS } from "../../src/core/tasks";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";
import { launch } from "../support/launch";
import { shot } from "../support/ui";
import { scratchDir } from "../support/scratch";

test.setTimeout(90_000);

const MINE = "You start a learner's Space, and you name it like a sailor would.";

async function setUp() {
  const scratch = await scratchDir("jukpo-e2e-tasks-");
  const bin = join(scratch, "fakebin");
  // Asked nothing: it only has to be there, logged in, for Claude's models to be offered.
  await installFakeClaude(bin, { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, replies: [] });
  const home = join(scratch, "fakehome");
  await mkdir(home, { recursive: true });
  const launched = await launch({
    env: { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home },
    before: async (h) => {
      await mkdir(h, { recursive: true });
      await writeFile(
        join(h, "settings.json"),
        `${JSON.stringify({
          models: {
            tiers: { standard: { provider: "claude", model: "sonnet" }, fast: { provider: "claude", model: "haiku" } },
          },
        })}\n`,
      );
    },
  });
  return {
    ...launched,
    done: async () => (await launched.close(), await rm(scratch, { recursive: true, force: true })),
  };
}

const row = (win: Page, task: string) => win.locator(`[data-task="${task}"]`);
const tasksFile = async (home: string) =>
  JSON.parse(await readFile(join(home, "tasks.json"), "utf8").catch(() => '{"tasks":{}}')).tasks as Record<
    string,
    unknown
  >;

async function openCustomize(win: Page) {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
  // The providers have answered once Claude's models are offered.
  await expect(win.getByTestId("status-claude")).not.toContainText("Checking", { timeout: 20_000 });
  const toggle = win.locator('[data-setting="customize-by-task"]').getByRole("button", { name: /Customize|Done/ });
  if ((await toggle.textContent()) === "Customize") await toggle.click();
  await expect(win.getByTestId("task-list")).toBeVisible();
}

test(
  "a task given the learner's instructions " +
    "and its own model keeps " +
    "them in tasks.json; " +
    "a failed save keeps the editor open; Reset " +
    "puts each back, and Reset all every task",
  async () => {
    const { app, home, done } = await setUp();
    try {
      const win = await app.firstWindow();
      await win.setViewportSize({ width: 1440, height: 900 });
      const space = TASKS.info("space.create");
      await openCustomize(win);

      // Every task is listed, by group, on its tier and the model the tier resolves to.
      for (const group of ["Planning a Space", "Teaching", "Questions", "Grading", "Tutor"])
        await expect(win.getByRole("region", { name: group })).toBeVisible();
      await expect(row(win, "space.create").getByTestId("runs-on")).toHaveText("Standard · Sonnet · Claude");
      await expect(row(win, "bridge.suggest").getByTestId("runs-on")).toHaveText("Fast · Haiku · Claude");
      await expect(row(win, "space.create").getByText("Changed", { exact: true })).toHaveCount(0);

      // The instructions: the default to edit, the contract read-only below, a count against the cap.
      await row(win, "space.create").getByRole("button", { name: "Start a Space: instructions" }).click();
      const editor = win.getByRole("dialog", { name: "Start a Space" });
      await expect(editor.getByRole("textbox", { name: "Instructions" })).toHaveValue(space.prompt.instructions);
      await expect(editor.getByText("Fixed: the app relies on this")).toBeVisible();
      await expect(editor.getByTestId("fixed-contract")).toHaveText(fixedPart(space.prompt));
      await expect(editor.getByTestId("instructions-count")).toHaveText(
        `${space.prompt.instructions.length.toLocaleString("en-GB")} / 8,000`,
      );
      await editor.getByRole("textbox", { name: "Instructions" }).fill(MINE);
      await expect(editor.getByTestId("instructions-count")).toHaveText(`${MINE.length} / 8,000`);
      await editor.getByRole("button", { name: "Show the default" }).click();
      await expect(editor.getByTestId("default-instructions")).toHaveText(space.prompt.instructions);

      // The device folder cannot be written to: the save fails, and the editor stays open with the text and says why.
      await chmod(home, 0o500);
      try {
        await editor.getByRole("button", { name: "Save" }).click();
        await expect(editor.getByRole("alert")).toBeVisible();
        await expect(editor.getByRole("textbox", { name: "Instructions" })).toHaveValue(MINE);
        await shot(win, "customize-save-failed");
      } finally {
        await chmod(home, 0o700);
      }
      expect(await tasksFile(home)).toEqual({});
      // Once it can be written, the same draft saves and the editor closes.
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor).toHaveCount(0);
      await expect(row(win, "space.create").getByTestId("runs-on")).toContainText("your instructions");
      await expect.poll(() => tasksFile(home)).toEqual({ "space.create": { instructions: MINE } });

      // The model: Claude › Opus for this one task.
      await row(win, "space.create").getByRole("button", { name: "Start a Space: model" }).click();
      // The submenu opens by the keyboard: hovering is not a click, and a display with no pointer (a virtual one) never
      // hovers.
      await win.getByRole("menuitem", { name: "Claude" }).focus();
      await win.keyboard.press("ArrowRight");
      await win.getByRole("menuitemradio", { name: "Opus" }).click();
      await expect(row(win, "space.create").getByTestId("runs-on")).toHaveText(
        "Its own model · Opus · Claude · your instructions",
      );
      await expect(row(win, "space.create").getByText("Changed", { exact: true })).toBeVisible();
      await expect
        .poll(() => tasksFile(home))
        .toEqual({ "space.create": { model: { provider: "claude", model: "opus" }, instructions: MINE } });
      await shot(win, "customize-by-task-changed");

      // Reset, the model and the instructions each on its own.
      await row(win, "space.create").getByRole("button", { name: "Start a Space: model" }).click();
      await win.getByRole("menuitemradio", { name: "Default (Standard)" }).click();
      await expect(row(win, "space.create").getByTestId("runs-on")).toHaveText(
        "Standard · Sonnet · Claude · your instructions",
      );
      await expect.poll(() => tasksFile(home)).toEqual({ "space.create": { instructions: MINE } });
      await row(win, "space.create").getByRole("button", { name: "Start a Space: instructions" }).click();
      // Reset to default puts the default text back; nothing is lost until Save.
      await editor.getByRole("button", { name: "Reset to default" }).click();
      await expect(editor.getByRole("textbox", { name: "Instructions" })).toHaveValue(space.prompt.instructions);
      await expect.poll(() => tasksFile(home)).toEqual({ "space.create": { instructions: MINE } });
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor).toHaveCount(0);
      await expect(row(win, "space.create").getByText("Changed", { exact: true })).toHaveCount(0);
      await expect.poll(() => tasksFile(home)).toEqual({});

      // Closing with unsaved text asks first.
      await row(win, "idea.ask").getByRole("button", { name: "Answer your question: instructions" }).click();
      const ask = win.getByRole("dialog", { name: "Answer your question" });
      await ask.getByRole("textbox", { name: "Instructions" }).fill("Answer in one sentence.");
      await ask.getByRole("button", { name: "Cancel" }).click();
      await expect(ask.getByText("Discard them?")).toBeVisible();
      await ask.getByRole("button", { name: "Keep editing" }).click();
      await expect(ask.getByRole("textbox", { name: "Instructions" })).toHaveValue("Answer in one sentence.");
      await ask.getByRole("button", { name: "Save" }).click();
      // A changed row's own Reset puts back its model and its instructions together.
      await row(win, "idea.ask").getByRole("button", { name: "Answer your question: model" }).click();
      await win.getByRole("menuitemradio", { name: "Fast" }).click();
      await expect
        .poll(() => tasksFile(home))
        .toEqual({ "idea.ask": { instructions: "Answer in one sentence.", model: "fast" } });
      await row(win, "idea.ask").getByRole("button", { name: "Answer your question: reset" }).click();
      await expect(row(win, "idea.ask").getByText("Changed", { exact: true })).toHaveCount(0);
      await expect.poll(() => tasksFile(home)).toEqual({});
      // The redraft follows the area draft's instructions: it has no editor of its own.
      await expect(
        row(win, "area.redraft").getByText("Follows the instructions of “Draft an area's ideas”."),
      ).toBeVisible();
      await expect(row(win, "area.redraft").getByRole("button", { name: /instructions/ })).toHaveCount(0);

      // Reset all, after asking.
      await row(win, "idea.lesson").getByRole("button", { name: "Write a lesson: model" }).click();
      await win.getByRole("menuitemradio", { name: "Deep" }).click();
      await row(win, "answer.grade").getByRole("button", { name: "Grade typed answers: model" }).click();
      await win.getByRole("menuitemradio", { name: "Fast" }).click();
      await expect(row(win, "idea.lesson").getByTestId("runs-on")).toHaveText("Moved to Deep · Sonnet · Claude");
      await expect.poll(async () => Object.keys(await tasksFile(home))).toEqual(["idea.lesson", "answer.grade"]);
      await win.locator('[data-setting="customize-by-task"]').getByRole("button", { name: "Reset all" }).click();
      const confirm = win.getByRole("dialog", { name: "Reset every task?" });
      await confirm.getByRole("button", { name: "Reset all" }).click();
      await expect(confirm).toHaveCount(0);
      await expect(win.getByTestId("task-list").getByText("Changed", { exact: true })).toHaveCount(0);
      await expect.poll(() => tasksFile(home)).toEqual({});
      // Nothing of it is in the record.
      expect(await readFile(join(home, "record", "tasks.json"), "utf8").catch(() => null)).toBeNull();
    } finally {
      await done();
    }
  },
);

test(
  "instructions typed while a " +
    "save is under way are not " +
    "lost: the editor stays open " +
    "with them, not saved yet",
  async () => {
    const { app, home, done } = await setUp();
    try {
      const win = await app.firstWindow();
      await openCustomize(win);
      await row(win, "space.create").getByRole("button", { name: "Start a Space: instructions" }).click();
      const editor = win.getByRole("dialog", { name: "Start a Space" });
      const box = editor.getByRole("textbox", { name: "Instructions" });
      await box.fill(MINE);
      // Save, then type more in the same moment, before the write can have finished.
      await win.evaluate((more) => {
        const area = document.getElementById("task-instructions") as HTMLTextAreaElement;
        [...document.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, area.value + more);
        area.dispatchEvent(new Event("input", { bubbles: true }));
      }, " And kindly.");
      await expect.poll(() => tasksFile(home)).toEqual({ "space.create": { instructions: MINE } });
      await expect(row(win, "space.create").getByTestId("runs-on")).toContainText("your instructions");
      await expect(editor).toBeVisible();
      await expect(box).toHaveValue(`${MINE} And kindly.`);
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor).toHaveCount(0);
      await expect.poll(() => tasksFile(home)).toEqual({ "space.create": { instructions: `${MINE} And kindly.` } });
    } finally {
      await done();
    }
  },
);
