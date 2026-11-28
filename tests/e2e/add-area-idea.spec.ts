/**
 * Adding the learner's own area or idea to a Space, against the fake `claude` (fakes.ts, canned/drafting.ts): an added area is
 * opened at once and its ideas drafted; an added idea's key points are drafted and it lands as a New idea; Stop, a failure and
 * Try again; and all of it by keyboard alone, with where the focus lands.
 */
import { expect, test, type Page } from "@playwright/test";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { IDEA_MARKER } from "../../src/core/drafting";
import { ADDED_IDEA, LEAF_AREA, TYPO_AREA, TYPO_IDEA } from "../support/canned/drafting";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";
import { focusedName, patiently, shot, tabTo, windowUp } from "../support/ui";

type Event = { kind: string; [k: string]: unknown };

/** Every event of the Space called `title`, in the order of its files. */
async function events(home: string, title: string): Promise<Event[]> {
  const spaces = join(home, "record", "spaces");
  for (const space of await readdir(spaces)) {
    const logs = join(spaces, space, "log");
    const mine: Event[] = [];
    // The big picture is written a moment after the page opens; a count of what was written would race it, so it is left out.
    for (const dev of await readdir(logs)) for (const file of await readdir(join(logs, dev))) for (const line of (await readFile(join(logs, dev, file), "utf8")).trim().split("\n")) if (line !== "" && !line.includes('"kind":"overview.set"')) mine.push(JSON.parse(line));
    if (mine.some((e) => e.kind === "space.create" && e.title === title)) return mine;
  }
  return [];
}

type Model = Awaited<ReturnType<typeof fakeSpacesModel>>;

/** A test that looks at a draft under way holds its reply open (`holdUntil`) and lets it go (`release`): no timing is relied on. */
async function withSpace(run: (ctx: { win: Page; home: string; model: Model }) => Promise<void>) {
  const scratch = await scratchDir("jukpo-e2e-add-");
  const model = await fakeSpacesModel(scratch, 40);
  const { app, home, close } = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(h, async (sd) => void (await sd.space("Photosynthesis", { "Light reactions": ["Photosystem II"] })));
    },
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await win.locator('aside [data-space="Photosynthesis"] button').first().click();
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
    await run({ win, home, model });
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

const area = (win: Page, title: string) => win.locator(`[data-area]:has(h3:text-is("${title}"))`);
const addDialog = (win: Page, title: string) => win.getByRole("dialog", { name: title });
const focused = (win: Page, name: string) => expect.poll(() => focusedName(win), { timeout: patiently(10_000) }).toBe(name);

test.setTimeout(60_000);

test("Add an area: the learner's name and what it should cover are written, the area opens at once and its ideas are drafted and shown; History says so", async () => {
  await withSpace(async ({ win, home, model }) => {
    await win.getByRole("button", { name: "Add an area" }).click();
    const dialog = addDialog(win, "Add an area");
    await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Add area" })).toBeDisabled();
    // A name the Space has is refused under the field, and the dialog stays.
    await dialog.getByRole("textbox", { name: "Name" }).fill("light reactions");
    await dialog.getByRole("button", { name: "Add area" }).click();
    await expect(dialog.getByTestId("add-problem")).toHaveText("This Space already has an area called “Light reactions”.");
    await dialog.getByRole("textbox", { name: "Name" }).fill("Leaf structure");
    await dialog.getByRole("textbox", { name: "What it should cover (optional)" }).fill("Where in the leaf it all happens.");
    await shot(win, "add-area-dialog");
    await dialog.getByRole("button", { name: "Add area" }).click();
    await expect(dialog).toHaveCount(0);

    // Opened as Open would: drafting, the ideas arriving, then the ideas.
    const leaf = area(win, "Leaf structure");
    await expect(leaf.getByTestId("area-status")).toHaveText("2 ideas", { timeout: patiently(15_000) });
    await expect(leaf.locator("[data-idea-chip]")).toHaveText([/Leaf layers/, /Stomata/]);
    // The reply gave the name back as it was typed: nothing to say about it.
    await expect(leaf.getByTestId("tidied-note")).toHaveCount(0);
    const log = await events(home, "Photosynthesis");
    expect(log.filter((e) => e.kind === "area.create" && e.title === "Leaf structure")).toEqual([expect.objectContaining({ by: "learner", afterThis: "Where in the leaf it all happens." })]);
    expect(log.filter((e) => e.kind === "idea.create" && e.by === "model").map((e) => e.title)).toEqual(["Leaf layers", "Stomata"]);
    // The learner's words reached the model as data in the open-area request.
    const asked = (await model.claude.calls()).map((c) => c.input ?? "").find((i) => i.includes('Area to open: "Leaf structure"'));
    expect(asked).toContain('What it covers: "Where in the leaf it all happens."');

    await win.getByRole("button", { name: "Show all history" }).click();
    const history = win.getByTestId("history");
    await expect(history.getByText("Added the area “Leaf structure”")).toBeVisible();
    await expect(history.getByText("Opened “Leaf structure”: 2 ideas drafted")).toBeVisible();
  });
});

test("Add an idea from an area's menu: its key points are drafted as they stream, and it lands last in the area as a New idea", async () => {
  await withSpace(async ({ win, home, model }) => {
    // The reply streams its first key point, then is held until the test has seen the draft under way.
    const config = await model.claude.config();
    const half = ADDED_IDEA.indexOf("Green light");
    await model.claude.configure({ ...config, replies: [{ when: IDEA_MARKER, reply: [ADDED_IDEA.slice(0, half), ADDED_IDEA.slice(half)], holdUntil: "idea" }, ...(config.replies ?? [])] });
    const light = area(win, "Light reactions");
    await light.getByRole("button", { name: "Actions for Light reactions" }).click();
    await win.getByRole("menuitem", { name: "Add an idea…" }).click();
    const dialog = addDialog(win, "Add an idea");
    await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
    await dialog.getByRole("textbox", { name: "Name" }).fill("Photosystem ii");
    await dialog.getByRole("button", { name: "Add idea" }).click();
    await expect(dialog.getByTestId("add-problem")).toHaveText("This Space already has an idea called “Photosystem II”.");
    await dialog.getByRole("textbox", { name: "Name" }).fill("Why leaves are green");
    await dialog.getByRole("textbox", { name: "What it is (optional)" }).fill("The colour of chlorophyll.");
    await shot(win, "add-idea-dialog");
    await dialog.getByRole("button", { name: "Add idea" }).click();

    await expect(light.getByTestId("adding-status")).toHaveText("Drafting the key points of “Why leaves are green”…");
    await expect(light.locator("[data-arriving-point]").first()).toBeVisible({ timeout: patiently(10_000) });
    await shot(win, "add-idea-drafting");
    await model.claude.release("idea");
    await expect(light.locator("[data-idea-chip]")).toHaveText([/Photosystem II/, /Why leaves are green/], { timeout: patiently(10_000) });
    await expect(light.getByRole("button", { name: "Why leaves are green", exact: true })).toHaveAttribute("aria-description", /^New/);
    await expect(light.locator("[data-adding-idea]")).toHaveCount(0);
    await expect(light.getByTestId("area-status")).toHaveText("2 ideas");

    const log = await events(home, "Photosynthesis");
    const created = log.find((e) => e.kind === "idea.create" && e.title === "Why leaves are green")!;
    expect(created).toMatchObject({ by: "learner", afterThis: "Explain why most leaves look green." });
    expect(log.filter((e) => e.kind === "keyPoint.create" && e.idea === created.idea).map((e) => [e.text, e.by])).toEqual([
      ["Chlorophyll absorbs red and blue light", "model"],
      ["Green light is reflected, so we see it", "model"],
    ]);

    // Its page shows the key points.
    await light.getByRole("button", { name: "Why leaves are green", exact: true }).click();
    await expect(win.getByText("Chlorophyll absorbs red and blue light").first()).toBeVisible();
  });
});

test("an added idea: Stop writes nothing; a draft the size test refuses says why; Try again sends the learner's words again", async () => {
  await withSpace(async ({ win, home, model }) => {
    const light = area(win, "Light reactions");
    const before = (await events(home, "Photosynthesis")).length;
    const config = await model.claude.config();
    const add = async (name: string) => {
      await light.getByRole("button", { name: "Actions for Light reactions" }).click();
      await win.getByRole("menuitem", { name: "Add an idea…" }).click();
      await addDialog(win, "Add an idea").getByRole("textbox", { name: "Name" }).fill(name);
      await addDialog(win, "Add an idea").getByRole("button", { name: "Add idea" }).click();
    };

    // A reply that never ends: Cancel is the way out, and nothing is written.
    await model.claude.configure({ ...config, replies: [{ when: "The learner's name for the idea", reply: ['{"idea": {"kind": "concept", "keyPoints": ["Chlorophyll'], pieceDelayMs: 20, hang: true }, ...(config.replies ?? [])] });
    await add("Why leaves are green");
    await expect(light.locator("[data-arriving-point]").first()).toBeVisible({ timeout: patiently(10_000) });
    await light.getByRole("button", { name: "Stop drafting Why leaves are green" }).click();
    await expect(light.locator("[data-adding-idea]")).toHaveCount(0);
    expect((await events(home, "Photosynthesis")).length).toBe(before);

    // Refused by the size test twice: the reason, Try again and Cancel; nothing written.
    await model.claude.configure(config);
    await add("Everything about leaves");
    await expect(light.getByTestId("adding-error")).toHaveText(/could not draft “Everything about leaves” as one small idea/, { timeout: patiently(10_000) });
    await shot(win, "add-idea-failed");
    expect((await events(home, "Photosynthesis")).length).toBe(before);

    // The model failing is a failure too.
    await model.claude.configure({ ...config, replies: [{ when: "The learner's name for the idea", reply: [], error: "the service is busy" }, ...(config.replies ?? [])] });
    await light.getByRole("button", { name: "Retry Everything about leaves" }).click();
    await expect(light.getByTestId("adding-error")).toContainText("the service is busy", { timeout: patiently(10_000) });

    // Try again, once the model answers, adds it with the learner's name as it was.
    await model.claude.configure({ ...config, replies: [{ when: "The learner's name for the idea", reply: [JSON.stringify({ idea: { kind: "concept", afterThis: "Describe a leaf.", sampleQuestion: "What is in a leaf?", keyPoints: ["Cells", "Veins"], buildsOn: [] } })] }, ...(config.replies ?? [])] });
    await light.getByRole("button", { name: "Retry Everything about leaves" }).click();
    await expect(light.locator("[data-idea-chip]")).toHaveText([/Photosystem II/, /Everything about leaves/], { timeout: patiently(10_000) });
    // The record holds both ideas (the order of events across the record's files is not the area's order: the chips above say that).
    expect((await events(home, "Photosynthesis")).filter((e) => e.kind === "idea.create").map((e) => e.title).sort()).toEqual(["Everything about leaves", "Photosystem II"]);

    // Cancel puts a failure away.
    await model.claude.configure({ ...config, replies: [{ when: "The learner's name for the idea", reply: ["no"] }, ...(config.replies ?? [])] });
    await add("Chlorophyll");
    await expect(light.getByTestId("adding-error")).toBeVisible({ timeout: patiently(10_000) });
    await light.locator("[data-adding-idea]").getByRole("button", { name: "Cancel" }).click();
    await expect(light.locator("[data-adding-idea]")).toHaveCount(0);
  });
});

test("keyboard only: Add an area and Add an idea, Enter to add, Escape to cancel, and the focus on what was added", async () => {
  await withSpace(async ({ win, home, model }) => {
    const key = (k: string) => win.keyboard.press(k);
    // Both drafts are held open until the test has seen the focus on their Stop, then let go.
    const config = await model.claude.config();
    await model.claude.configure({ ...config, replies: [{ when: 'Area to open: "Leaf structure"', reply: [LEAF_AREA], holdUntil: "area" }, { when: IDEA_MARKER, reply: [ADDED_IDEA], holdUntil: "idea" }, ...(config.replies ?? [])] });

    // Escape closes the dialog, writes nothing, and the focus is back on the button.
    await tabTo(win, "Add an area");
    await key("Enter");
    await focused(win, "Name");
    await win.keyboard.type("Never added");
    await key("Escape");
    await focused(win, "Add an area");
    expect((await events(home, "Photosynthesis")).some((e) => e.title === "Never added")).toBe(false);

    // Enter in the name field adds the area; the focus follows its draft (Stop), then lands on its first idea.
    await key("Enter");
    await focused(win, "Name");
    await win.keyboard.type("Leaf structure");
    await key("Tab");
    await win.keyboard.type("Where it happens.");
    await key("Enter");
    await focused(win, "Stop drafting Leaf structure");
    await model.claude.release("area");
    await expect(area(win, "Leaf structure").getByTestId("area-status")).toHaveText("2 ideas", { timeout: patiently(15_000) });
    await focused(win, "Leaf layers");

    // The area's menu by keyboard: Add an idea…, a name, Enter; the focus is on its Stop, then on the new idea.
    await tabTo(win, "Actions for Light reactions");
    await key("Enter");
    await expect(win.getByRole("menuitem", { name: "Add an idea…" })).toBeFocused();
    // The focus goes to the name field and stays: a closing menu that took it back to its button for a moment would lose a key typed then.
    await win.evaluate(() => {
      const left: string[] = ((window as unknown as { leftName: string[] }).leftName = []);
      document.addEventListener("focusout", (e) => (e.target as HTMLElement).getAttribute("aria-label") === "Name" && left.push((e.relatedTarget as HTMLElement | null)?.getAttribute("aria-label") ?? "nothing"), true);
    });
    await key("Enter");
    await focused(win, "Name");
    await win.keyboard.type("Why leaves are green");
    expect(await win.evaluate(() => (window as unknown as { leftName: string[] }).leftName)).toEqual([]);
    await key("Enter");
    await focused(win, "Stop drafting Why leaves are green");
    await model.claude.release("idea");
    await focused(win, "Why leaves are green");
    await expect(area(win, "Light reactions").locator("[data-idea-chip]")).toHaveText([/Photosystem II/, /Why leaves are green/]);
  });
});

test("a name typed with typos is saved tidied and says so; Keep puts the learner's own back, for an area and for an idea", async () => {
  await withSpace(async ({ win, home }) => {
    await win.getByRole("button", { name: "Add an area" }).click();
    await addDialog(win, "Add an area").getByRole("textbox", { name: "Name" }).fill(TYPO_AREA.typed);
    await addDialog(win, "Add an area").getByRole("button", { name: "Add area" }).click();
    const leaf = area(win, TYPO_AREA.tidied);
    await expect(leaf.getByTestId("area-status")).toHaveText("2 ideas", { timeout: patiently(15_000) });
    await expect(leaf.getByTestId("tidied-note")).toContainText(`Saved as “${TYPO_AREA.tidied}”`);
    await shot(win, "add-area-tidied");
    let log = await events(home, "Photosynthesis");
    // The seeded Space and the app write to two devices' logs, read in no fixed order: what was created is compared as a set.
    expect(log.filter((e) => e.kind === "area.create").map((e) => e.title).sort()).toEqual(["Light reactions", TYPO_AREA.typed].sort());
    expect(log.filter((e) => e.kind === "area.set").map((e) => (e.set as { title: string }).title)).toEqual([TYPO_AREA.tidied]);

    await leaf.getByRole("button", { name: `Keep “${TYPO_AREA.typed}”` }).click();
    await expect(area(win, TYPO_AREA.typed).locator("[data-idea-chip]")).toHaveCount(2);
    await expect(win.getByTestId("tidied-note")).toHaveCount(0);
    log = await events(home, "Photosynthesis");
    expect(log.filter((e) => e.kind === "area.set").map((e) => (e.set as { title: string }).title)).toEqual([TYPO_AREA.tidied, TYPO_AREA.typed]);

    const light = area(win, "Light reactions");
    await light.getByRole("button", { name: "Actions for Light reactions" }).click();
    await win.getByRole("menuitem", { name: "Add an idea…" }).click();
    await addDialog(win, "Add an idea").getByRole("textbox", { name: "Name" }).fill(TYPO_IDEA.typed);
    await addDialog(win, "Add an idea").getByRole("button", { name: "Add idea" }).click();
    await expect(light.locator("[data-idea-chip]")).toHaveText([/Photosystem II/, new RegExp(TYPO_IDEA.tidied)], { timeout: patiently(10_000) });
    await expect(light.getByTestId("tidied-note")).toContainText(`Saved as “${TYPO_IDEA.tidied}”`);
    await shot(win, "add-idea-tidied");
    log = await events(home, "Photosynthesis");
    expect(log.filter((e) => e.kind === "idea.create").map((e) => e.title)).toContain(TYPO_IDEA.tidied);
    expect(log.filter((e) => e.kind === "idea.create").map((e) => e.title)).not.toContain(TYPO_IDEA.typed);

    await light.getByRole("button", { name: `Keep “${TYPO_IDEA.typed}”` }).click();
    await expect(light.locator("[data-idea-chip]")).toHaveText([/Photosystem II/, new RegExp(TYPO_IDEA.typed)]);
    await expect(light.getByTestId("tidied-note")).toHaveCount(0);
    log = await events(home, "Photosynthesis");
    expect(log.filter((e) => e.kind === "idea.set").map((e) => (e.set as { title: string }).title)).toEqual([TYPO_IDEA.typed]);
  });
});
