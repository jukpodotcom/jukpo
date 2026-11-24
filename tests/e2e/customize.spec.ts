/**
 * Settings › Model › Customize by task, against a fake `claude`: a task moved to a model of its own and given instructions of
 * the learner's sends exactly that (the chosen model, their instructions, then the fixed contract); Reset puts each back, and
 * Reset all puts every task back. What is kept is the device folder's tasks.json, never the record.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assemble, taskInfo } from "../../src/core/tasks";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";
import { launch } from "./launch";
import { shot } from "./ui";

test.setTimeout(90_000);

const SPACE = JSON.stringify({ title: "Knots", contexts: ["a boat", "a climbing wall", "a camp", "a garden", "a warehouse", "a kitchen"], areas: [{ title: "Basic knots", afterThis: "Tie the basic knots." }] });
const MINE = "You start a learner's Space, and you name it like a sailor would.";

async function setUp() {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-tasks-"));
  const bin = join(scratch, "fakebin");
  // Told apart by the user message, so it answers whatever the learner's instructions say.
  const claude = await installFakeClaude(bin, { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, replies: [{ when: "What I want to learn", reply: [SPACE] }] });
  const home = join(scratch, "fakehome");
  await mkdir(home, { recursive: true });
  const launched = await launch({
    env: { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home },
    before: async (h) => {
      await mkdir(h, { recursive: true });
      await writeFile(join(h, "settings.json"), `${JSON.stringify({ models: { tiers: { standard: { provider: "claude", model: "sonnet" }, fast: { provider: "claude", model: "haiku" } } } })}\n`);
    },
  });
  return { ...launched, claude, done: async () => (await launched.close(), await rm(scratch, { recursive: true, force: true })) };
}

const row = (win: Page, task: string) => win.locator(`[data-task="${task}"]`);
const tasksFile = async (home: string) => JSON.parse(await readFile(join(home, "tasks.json"), "utf8").catch(() => '{"tasks":{}}')).tasks as Record<string, unknown>;

async function openCustomize(win: Page) {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
  // The providers have answered once Claude's models are offered.
  await expect(win.getByTestId("status-claude")).not.toContainText("Checking", { timeout: 20_000 });
  const toggle = win.locator('[data-setting="customize-by-task"]').getByRole("button", { name: /Customize|Done/ });
  if ((await toggle.textContent()) === "Customize") await toggle.click();
  await expect(win.getByTestId("task-list")).toBeVisible();
}

/** Makes a Space, which runs the "Start a Space" task, and returns what the fake claude was asked for it. */
async function startSpace(win: Page, claude: Awaited<ReturnType<typeof installFakeClaude>>, goal: string) {
  const before = (await claude.calls()).length;
  await win.getByRole("button", { name: "Home", exact: true }).click();
  await win.getByRole("button", { name: "New space", exact: true }).click();
  await win.getByRole("textbox", { name: "What do you want to learn?" }).fill(goal);
  await win.getByRole("button", { name: "Create space" }).click();
  await expect(win.getByTestId("space-title")).toHaveText("Knots", { timeout: 20_000 });
  const call = (await claude.calls()).slice(before).find((c) => c.input?.includes(goal));
  expect(call).toBeDefined();
  return { model: call!.args[call!.args.indexOf("--model") + 1], system: call!.system ?? "" };
}

test("a task moved to its own model with the learner's instructions sends exactly that, with the fixed contract last; Reset puts each back, and Reset all every task", async () => {
  const { app, home, claude, done } = await setUp();
  try {
    const win = await app.firstWindow();
    await win.setViewportSize({ width: 1440, height: 900 });
    const space = taskInfo("space.create");
    await openCustomize(win);

    // Every task is listed, by group, on its tier and the model the tier resolves to.
    for (const group of ["Planning a Space", "Teaching", "Questions", "Grading", "Tutor"]) await expect(win.getByRole("region", { name: group })).toBeVisible();
    await expect(row(win, "space.create").getByTestId("runs-on")).toHaveText("Standard · Sonnet · Claude");
    await expect(row(win, "bridge.suggest").getByTestId("runs-on")).toHaveText("Fast · Haiku · Claude");
    await expect(row(win, "space.create").getByText("Changed", { exact: true })).toHaveCount(0);

    // The model: Claude › Opus for this one task.
    await row(win, "space.create").getByRole("button", { name: "Start a Space: model" }).click();
    await win.getByRole("menuitem", { name: "Claude" }).click();
    await win.getByRole("menuitemradio", { name: "Opus" }).click();
    await expect(row(win, "space.create").getByTestId("runs-on")).toHaveText("Its own model · Opus · Claude");
    await expect(row(win, "space.create").getByText("Changed", { exact: true })).toBeVisible();

    // The instructions: the default to edit, the contract read-only below, a count against the cap.
    await row(win, "space.create").getByRole("button", { name: "Start a Space: instructions" }).click();
    const editor = win.getByRole("dialog", { name: "Start a Space" });
    await expect(editor.getByRole("textbox", { name: "Instructions" })).toHaveValue(space.prompt.instructions);
    await expect(editor.getByText("Fixed: the app relies on this")).toBeVisible();
    await expect(editor.getByTestId("fixed-contract")).toHaveText(space.prompt.contract);
    await expect(editor.getByTestId("instructions-count")).toHaveText(`${space.prompt.instructions.length.toLocaleString("en-GB")} / 8,000`);
    await editor.getByRole("textbox", { name: "Instructions" }).fill(MINE);
    await expect(editor.getByTestId("instructions-count")).toHaveText(`${MINE.length} / 8,000`);
    await editor.getByRole("button", { name: "Show the default" }).click();
    await expect(editor.getByTestId("default-instructions")).toHaveText(space.prompt.instructions);
    await editor.getByRole("button", { name: "Save" }).click();
    await expect(editor).toHaveCount(0);
    await expect(row(win, "space.create").getByTestId("runs-on")).toContainText("your instructions");
    expect(await tasksFile(home)).toEqual({ "space.create": { model: { provider: "claude", model: "opus" }, instructions: MINE } });
    await shot(win, "customize-by-task-changed");

    // What the model is sent: the chosen model, the learner's instructions, then the whole contract.
    const custom = await startSpace(win, claude, "tying knots");
    expect(custom.model).toBe("opus");
    // (The provider adds its own line after it, asking for JSON alone.)
    expect(custom.system.startsWith(`${MINE}\n\n${space.prompt.contract}`)).toBe(true);

    // Reset, the model and the instructions each on its own.
    await openCustomize(win);
    await row(win, "space.create").getByRole("button", { name: "Start a Space: model" }).click();
    await win.getByRole("menuitemradio", { name: "Default (Standard)" }).click();
    await expect(row(win, "space.create").getByTestId("runs-on")).toHaveText("Standard · Sonnet · Claude · your instructions");
    expect(await tasksFile(home)).toEqual({ "space.create": { instructions: MINE } });
    await row(win, "space.create").getByRole("button", { name: "Start a Space: instructions" }).click();
    await editor.getByRole("button", { name: "Reset to default" }).click();
    await expect(editor.getByRole("textbox", { name: "Instructions" })).toHaveValue(space.prompt.instructions);
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(row(win, "space.create").getByText("Changed", { exact: true })).toHaveCount(0);
    expect(await tasksFile(home)).toEqual({});
    const reset = await startSpace(win, claude, "more knots");
    expect(reset.model).toBe("sonnet");
    expect(reset.system.startsWith(assemble(space.prompt))).toBe(true);

    // Reset all, after asking.
    await openCustomize(win);
    await row(win, "idea.lesson").getByRole("button", { name: "Write a lesson: model" }).click();
    await win.getByRole("menuitemradio", { name: "Deep" }).click();
    await row(win, "answer.grade").getByRole("button", { name: "Grade typed answers: model" }).click();
    await win.getByRole("menuitemradio", { name: "Fast" }).click();
    await expect(row(win, "idea.lesson").getByTestId("runs-on")).toHaveText("Moved to Deep · Sonnet · Claude");
    expect(Object.keys(await tasksFile(home))).toEqual(["idea.lesson", "answer.grade"]);
    await win.locator('[data-setting="customize-by-task"]').getByRole("button", { name: "Reset all" }).click();
    const confirm = win.getByRole("dialog", { name: "Reset every task?" });
    await confirm.getByRole("button", { name: "Reset all" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(win.getByTestId("task-list").getByText("Changed", { exact: true })).toHaveCount(0);
    expect(await tasksFile(home)).toEqual({});
    // Nothing of it is in the record.
    expect(await readFile(join(home, "record", "tasks.json"), "utf8").catch(() => null)).toBeNull();
  } finally {
    await done();
  }
});
