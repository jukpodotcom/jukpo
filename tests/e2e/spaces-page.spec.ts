/**
 * New space, a Space's page, its graph and History, bridges, Home and Icon and colour, against a fake `claude` on a PATH of its
 * own that answers the drafting module's requests with canned JSON (fakes.ts). No real model, and nothing outside the throwaway
 * folders is read or written.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { Port } from "../../src/core/port";
import { join } from "node:path";
import { fakeSpacesModel } from "./fakes";
import { launch } from "./launch";
import { seed } from "./seed";
import { focusedName, shot, tabTo, windowUp } from "./ui";

declare global {
  interface Window {
    jukpo: Port;
  }
}

/** Every event in the record's Space logs, in the order of the files, except those of the seeded "Cell energy" (the other Space a test studies alongside). */
async function events(home: string): Promise<{ kind: string; [k: string]: unknown }[]> {
  const spaces = join(home, "record", "spaces");
  const out: { kind: string }[] = [];
  for (const space of await readdir(spaces).catch(() => [])) {
    const logs = join(spaces, space, "log");
    const mine: { kind: string; title?: string }[] = [];
    for (const dev of await readdir(logs)) for (const file of await readdir(join(logs, dev))) for (const line of (await readFile(join(logs, dev, file), "utf8")).trim().split("\n")) mine.push(JSON.parse(line));
    if (!mine.some((e) => e.kind === "space.create" && e.title === "Cell energy")) out.push(...mine);
  }
  return out;
}

async function withModel(run: (ctx: { win: Page; home: string; claude: Awaited<ReturnType<typeof fakeSpacesModel>>["claude"]; model: Awaited<ReturnType<typeof fakeSpacesModel>> }) => Promise<void>, delay = 70, before?: (home: string) => Promise<void>) {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-spaces-"));
  const model = await fakeSpacesModel(scratch, delay);
  const { app, home, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await before?.(h)) });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await run({ win, home, claude: model.claude, model });
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

const dialog = (win: Page) => win.getByRole("dialog", { name: "New space" });

/** Opens the New space dialog from Home's button and drafts Photosynthesis in it; resolves once the draft has finished. */
async function draftPhotosynthesis(win: Page) {
  await win.getByRole("button", { name: "New space", exact: true }).click();
  await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("the basics of photosynthesis");
  await win.getByRole("button", { name: "Draft the areas" }).click();
  await expect(dialog(win).getByRole("textbox", { name: "Space title" })).toHaveValue("Photosynthesis", { timeout: 10_000 });
  await expect(dialog(win).locator("[data-area-row]")).toHaveCount(4);
  await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
}

test.setTimeout(60_000);

test("New space drafts the areas as they stream, lets them be edited, and Create writes the Space; opening an area streams its ideas into the graph, and bridges follow", async () => {
  await withModel(async ({ win, home, claude }) => {
    // Another Space the learner studies is already there (seeded); a fresh Home would be empty, so this one shows it.
    await expect(win.locator('[data-recent="Cell energy"]')).toBeVisible();
    // The draft streams in: the Stop button is there while it comes, areas appear one after another, and nothing is in the record yet.
    await win.getByRole("button", { name: "New space", exact: true }).click();
    await expect(win.getByRole("textbox", { name: "What do you want to learn?" })).toBeFocused();
    await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("the basics of photosynthesis");
    await win.getByRole("button", { name: "Draft the areas" }).click();
    await expect(win.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(dialog(win).locator("[data-area-row]")).toHaveCount(2, { timeout: 10_000 });
    expect(await events(home)).toEqual([]);
    await shot(win, "spaces-new-dialog-streaming");
    await expect(dialog(win).locator("[data-area-row]")).toHaveCount(4, { timeout: 10_000 });
    await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
    await expect(dialog(win).getByRole("textbox", { name: "Space title" })).toHaveValue("Photosynthesis");
    expect(await events(home)).toEqual([]);

    // The learner edits: the title, an area, one removed, one added.
    await dialog(win).getByRole("textbox", { name: "Space title" }).fill("Photosynthesis, simply");
    await dialog(win).getByRole("textbox", { name: "Area 4" }).fill("What limits the rate");
    await dialog(win).getByRole("button", { name: "Remove area Chloroplast structure" }).click();
    await dialog(win).getByRole("button", { name: "Add an area" }).click();
    await win.keyboard.type("Stomata");
    await expect(dialog(win).locator("[data-area-row]")).toHaveCount(4);
    await shot(win, "spaces-new-dialog-edited");
    await dialog(win).getByRole("button", { name: "Create" }).click();

    // Create wrote the Space, then its areas: the model's as the model's, the learner's own as theirs.
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis, simply");
    await expect(dialog(win)).toHaveCount(0);
    const written = await events(home);
    expect(written.map((e) => e.kind)).toEqual(["space.create", "area.create", "area.create", "area.create", "area.create"]);
    expect(written.slice(1).map((e) => [e["title"], e["by"]])).toEqual([["Light reactions", "model"], ["Calvin cycle", "model"], ["What limits the rate", "learner"], ["Stomata", "learner"]]);
    const areas = win.getByRole("list", { name: "Areas" }).locator("> li");
    await expect(areas).toHaveCount(4);
    await expect(areas.first().getByTestId("area-status")).toHaveText("Not opened");
    await shot(win, "spaces-space-areas");

    // Open an area from the keyboard: the ideas arrive one by one, with Stop, and are written as events.
    const light = win.locator('[data-area]:has(h3:text-is("Light reactions"))');
    await light.getByRole("button", { name: "Open area" }).focus();
    await win.keyboard.press("Enter");
    await expect(light.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(light.locator("[data-arriving-idea]").first()).toBeVisible({ timeout: 10_000 });
    await shot(win, "spaces-area-opening");
    await expect(light.getByTestId("area-status")).toHaveText("4 ideas", { timeout: 10_000 });
    await expect(win.getByTestId("areas-summary")).toHaveText("4 areas · 1 opened");
    const ideas = (await events(home)).filter((e) => e.kind === "idea.create");
    expect(ideas.map((e) => [e["title"], e["by"], e["ideaKind"]])).toEqual([["Photosystem II", "model", "concept"], ["Electron transport", "model", "procedure"], ["Proton gradient", "model", "concept"], ["ATP synthase", "model", "fact"]]);
    expect((await events(home)).filter((e) => e.kind === "keyPoint.create")).toHaveLength(8);
    expect((await events(home)).filter((e) => e.kind === "buildsOn.set")).toHaveLength(3);

    // The Space graph: the four ideas as nodes in the area's cluster, with their builds-on links as arrows.
    await win.getByRole("tab", { name: "Graph" }).click();
    await expect(win.locator("[data-idea]")).toHaveCount(4);
    await expect(win.locator('[data-link="builds"]')).toHaveCount(3);
    await expect(win.locator("[data-ghost]")).toHaveCount(3); // the areas not opened yet are labelled outlines
    await expect(win.locator('[data-ghost] ~ text, text:has-text("Calvin cycle")').first()).toBeVisible();
    await shot(win, "spaces-graph");

    // Select an idea: the inspector says what it is.
    await win.getByRole("button", { name: "Proton gradient" }).click();
    await expect(win.getByTestId("inspector-title")).toHaveText("Proton gradient");
    await expect(win.getByTestId("inspector-area")).toHaveText("Light reactions");
    await expect(win.getByRole("region", { name: "Key points" })).toContainText("The gradient drives ATP synthase");
    await expect(win.getByRole("region", { name: "Builds on" })).toContainText("Electron transport");
    await shot(win, "spaces-inspector");

    // The Space "Cell energy" (seeded) has an idea alike, so the Fast tier was asked: a bridge leaves the cluster as a stub labelled with the other Space.
    await expect(win.locator("[data-stub]")).toHaveCount(1, { timeout: 10_000 });
    await expect(win.locator("[data-stub]")).toHaveAttribute("data-to", "Cell energy");
    const models = () => claude.calls().then((calls) => calls.filter((c) => c.input).map((c) => c.args[c.args.indexOf("--model") + 1]));
    expect(await models()).toEqual(["sonnet", "sonnet", "haiku"]);

    // Open the second area, from the Areas tab; its bridge is proposed too.
    await win.getByRole("tab", { name: "Areas" }).click();
    await win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByRole("button", { name: "Open area" }).click();
    await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText("3 ideas", { timeout: 10_000 });
    await win.getByRole("tab", { name: "Graph" }).click();
    await expect(win.locator("[data-stub]")).toHaveCount(2, { timeout: 10_000 });
    expect(await models()).toEqual(["sonnet", "sonnet", "haiku", "sonnet", "haiku"]);

    // A stub's idea shows the bridge in the inspector, naming the other Space.
    const first = win.locator("[data-stub]").first();
    const stubbed = await first.getAttribute("data-of");
    await win.locator(`[data-idea="${stubbed}"]`).click();
    await expect(win.getByRole("region", { name: "Bridges" })).toContainText("Both depend on the ATP and NADPH");
    await expect(win.getByRole("region", { name: "Bridges" })).toContainText("in Cell energy");
    await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "suggested");
    await shot(win, "spaces-bridges");

    // The camera is kept when the Space is read again: zoom in, keep the bridge (which reads it again), and the zoom is the same.
    const zoom = () => win.locator("svg[data-graph]").getAttribute("data-zoom");
    const fitted = await zoom();
    await win.getByRole("button", { name: "Zoom in" }).click();
    const zoomed = await zoom();
    expect(Number(zoomed)).toBeGreaterThan(Number(fitted));
    await win.locator("[data-bridge]").getByRole("button", { name: "Keep" }).click();
    await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "kept");
    expect(await zoom()).toBe(zoomed);
    // ...and so it is when the window gains the focus again.
    await win.evaluate(() => window.dispatchEvent(new Event("focus")));
    await win.waitForTimeout(200);
    expect(await zoom()).toBe(zoomed);

    // The inspector follows the bridge to the other Space, with its idea selected there.
    await win.locator("[data-bridge]").getByRole("button", { name: /Proton gradient pump|ATP and NADPH carriers/ }).click();
    await expect(win.getByTestId("space-title")).toHaveText("Cell energy");
    await expect(win.getByTestId("inspector-title")).toHaveText(/Proton gradient pump|ATP and NADPH carriers/);
    await win.locator('aside [data-space="Photosynthesis, simply"] button').first().click();
    await win.getByRole("tab", { name: "Graph" }).click();

    // Search and filter: matching ideas are marked and the others fade; an area chip leaves the rest faint.
    await win.getByRole("textbox", { name: "Search the graph" }).fill("proton");
    await expect(win.getByTestId("search-count")).toHaveText("1 idea matches");
    await expect(win.locator("[data-idea][data-match]")).toHaveCount(1);
    await win.getByRole("textbox", { name: "Search the graph" }).fill("");
    await win.locator('[data-filter]:has-text("Calvin cycle")').click();
    await expect(win.locator('[data-idea][opacity="0.14"]')).toHaveCount(4);
    await win.getByRole("button", { name: "All areas" }).click();
    await expect(win.locator('[data-idea][opacity="0.14"]')).toHaveCount(0);

    // Fit brings the camera back.
    await win.getByRole("button", { name: "Fit to the window" }).click();
    expect(await zoom()).toBe(fitted);

    // "Open in its area" goes to the area on the Areas tab.
    await win.getByRole("button", { name: "Proton gradient", exact: true }).click();
    const areaOfIdea = await win.getByTestId("inspector-area").textContent();
    await win.getByRole("button", { name: "Open in its area" }).click();
    await expect(win.getByRole("tab", { name: "Areas" })).toHaveAttribute("aria-selected", "true");
    await expect(win.locator('[data-area].border-sage h3')).toHaveText(areaOfIdea!);

    // History: the Space's events as lines, today at the top.
    await win.getByRole("tab", { name: "History" }).click();
    const lines = win.getByTestId("history").locator("li");
    await expect(lines.first()).toContainText("Opened “Calvin cycle”: 3 ideas drafted");
    await expect(win.getByTestId("history")).toContainText("Space created: “Photosynthesis, simply”");
    // The model's two areas and the learner's two are separate lines: who wrote them is part of what happened.
    await expect(win.getByTestId("history")).toContainText("Added 2 areas: “Light reactions”, “Calvin cycle”");
    await expect(win.getByTestId("history")).toContainText("Added 2 areas: “What limits the rate”, “Stomata”");
    await expect(win.getByTestId("history")).toContainText("Opened “Light reactions”: 4 ideas drafted");
    await expect(win.getByTestId("history").locator("section")).toHaveCount(1);
    await shot(win, "spaces-history");
  }, 70, async (home) => {
    await seed(home, async (sd) => {
      await sd.space("Cell energy", { Transport: ["Proton gradient pump", "ATP and NADPH carriers"] }, Date.now() - 7200_000);
    });
  });
});

test("a fresh record's Home says so and offers New space", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await expect(win.getByTestId("home-empty")).toBeVisible();
    await shot(win, "spaces-home-empty");
    await win.getByTestId("home-empty").getByRole("button", { name: "New space" }).click();
    await expect(dialog(win)).toBeVisible();
  } finally {
    await close();
  }
});

test("Icon and colour: searched, chosen, and applied to the sidebar row, the page's tile and Home", async () => {
  await withModel(async ({ win, home }) => {
    await draftPhotosynthesis(win);
    await dialog(win).getByRole("button", { name: "Create" }).click();
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
    const row = win.locator('aside [data-space="Photosynthesis"] [data-tile]');
    await expect(row).toHaveAttribute("data-icon", "layers");

    // From the Space's "…" menu.
    await win.getByRole("button", { name: "Space actions" }).click();
    await win.getByRole("menuitem", { name: "Icon and colour" }).click();
    const style = win.getByRole("dialog", { name: "Icon and colour" });
    await expect(style.getByRole("textbox", { name: "Search icons" })).toBeFocused();
    await style.getByRole("textbox", { name: "Search icons" }).fill("plants");
    await expect(style.locator("[data-icon-choice]")).toHaveCount(1);
    await expect(style.locator('[data-icon-choice="leaf"]')).toBeVisible();
    await style.getByRole("radio", { name: "Leaf" }).click();
    await style.getByRole("radio", { name: "Teal" }).click();
    await expect(row).toHaveAttribute("data-icon", "leaf");
    await expect(row).toHaveAttribute("data-colour", "teal");
    await expect(win.locator("header [data-tile]")).toHaveAttribute("data-icon", "leaf");
    await shot(win, "spaces-style-dialog");
    // The keyboard: the palette is one group; the arrows move through it.
    await style.getByRole("radio", { name: "Teal" }).focus();
    await win.keyboard.press("ArrowLeft");
    await expect(style.getByRole("radio", { name: "Amber" })).toBeFocused();
    await win.keyboard.press("Escape");
    await expect(style).toHaveCount(0);

    // The sidebar's own menu reaches the same dialog.
    await win.getByRole("button", { name: "More for Photosynthesis" }).click();
    await win.getByRole("menuitem", { name: "Icon and colour" }).click();
    await expect(win.getByRole("radio", { name: "Leaf" })).toHaveAttribute("aria-checked", "true");
    await win.getByRole("button", { name: "Done" }).click();

    // It is in the record, and Home's tile has it.
    expect((await events(home)).filter((e) => e.kind === "space.set")).toMatchObject([{ set: { icon: "leaf" } }, { set: { colour: "teal" } }]);
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await expect(win.locator('[data-recent="Photosynthesis"] [data-tile]')).toHaveAttribute("data-icon", "leaf");
    await expect(win.locator('[data-recent="Photosynthesis"] [data-tile]')).toHaveAttribute("data-colour", "teal");
  });
});

test("Stop ends an area's draft and writes nothing; a failure says why and Retry draws it again", async () => {
  await withModel(async ({ win, home, claude, model }) => {
    await draftPhotosynthesis(win);
    await dialog(win).getByRole("button", { name: "Create" }).click();
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
    const light = win.locator('[data-area]:has(h3:text-is("Light reactions"))');
    const before = (await events(home)).length;

    // A reply that starts and never ends: Stop is the only way out.
    const config = await claude.config();
    await claude.configure({ ...config, replies: [{ when: 'Area to open: "Light reactions"', reply: [CANNED_START], pieceDelayMs: 30, hang: true }, ...(config.replies ?? [])] });
    await light.getByRole("button", { name: "Open area" }).click();
    await expect(light.locator("[data-arriving-idea]").first()).toBeVisible({ timeout: 10_000 });
    await light.getByRole("button", { name: "Stop" }).click();
    await expect(light.getByTestId("area-status")).toHaveText("Not opened");
    await expect(light.getByRole("button", { name: "Open area" })).toBeVisible();
    await expect(light.getByTestId("area-error")).toHaveCount(0);
    expect((await events(home)).length).toBe(before);

    // A reply that is not what was asked for: nothing is written, the reason is shown, Retry is offered.
    await claude.configure({ ...config, replies: [{ when: 'Area to open: "Light reactions"', reply: ["I cannot do that, sorry."] }, ...(config.replies ?? [])] });
    await light.getByRole("button", { name: "Open area" }).click();
    await expect(light.getByTestId("area-error")).toContainText("did not answer with the ideas", { timeout: 10_000 });
    await expect(light.getByTestId("area-status")).toHaveText("Could not be opened");
    expect((await events(home)).length).toBe(before);
    await shot(win, "spaces-opening-failed");

    // The model failing is a failure too, and a signed-out one links to Settings › Model.
    await claude.configure({ ...config, replies: [{ when: 'Area to open: "Light reactions"', reply: [], error: "the service is busy" }, ...(config.replies ?? [])] });
    await light.getByRole("button", { name: "Retry" }).click();
    await expect(light.getByTestId("area-error")).toContainText("the service is busy", { timeout: 10_000 });
    await claude.configure({ ...config });
    await win.evaluate(() => window.jukpo.models.setTier("standard", null));
    await light.getByRole("button", { name: "Retry" }).click();
    await expect(light.getByTestId("area-error")).toContainText("No model is chosen", { timeout: 10_000 });
    await expect(light.getByRole("button", { name: "Open Settings › Model" })).toBeVisible();
    await win.evaluate(() => window.jukpo.models.setTier("standard", { provider: "claude", model: "sonnet" }));

    // Retry, once the model answers, opens it.
    await claude.configure({ ...config, replies: model.replies(20) });
    await light.getByRole("button", { name: "Retry" }).click();
    await expect(light.getByTestId("area-status")).toHaveText("4 ideas", { timeout: 10_000 });
    expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(4);
  });
});

const CANNED_START = '{"ideas":[{"title":"Photosystem II","kind":"concept","afterThis":"Say how light starts the electron flow.","keyPoints":["Chlorophyll absorbs light"],"buildsOn":[]},{"title":"Elec';

test("with no model chosen the New space dialog says so, links to Settings › Model, and still makes a Space by hand", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await win.getByRole("button", { name: "New space", exact: true }).click();
    await expect(win.getByTestId("no-model")).toContainText("No model is chosen yet");
    await expect(win.getByRole("button", { name: "Draft the areas" })).toBeDisabled();
    await shot(win, "spaces-no-model");
    await win.getByRole("textbox", { name: "Area 1" }).fill("Basics");
    await win.getByRole("textbox", { name: "Space title" }).fill("Chess");
    await win.getByRole("button", { name: "Create" }).click();
    await expect(win.getByTestId("space-title")).toHaveText("Chess");
    await expect(win.getByTestId("areas-summary")).toHaveText("1 area · 0 opened");

    // Opening an area with no model fails with the same link.
    await win.getByRole("button", { name: "Open area" }).click();
    await expect(win.getByTestId("area-error")).toContainText("No model is chosen yet");
    await win.getByRole("button", { name: "Open Settings › Model" }).click();
    await expect(win.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(win.getByRole("heading", { name: "Model" })).toBeVisible();
  } finally {
    await close();
  }
});

test("keyboard only (no click, no focus call): New space, draft, Create, Open area, the graph; and where the focus lands each time", async () => {
  await withModel(async ({ win, home }) => {
    const key = (k: string) => win.keyboard.press(k);
    const focused = (name: string | RegExp) => expect.poll(() => focusedName(win)).toMatch(typeof name === "string" ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) : name);

    // New space: Tab to the + menu, Enter, Enter on the first item.
    await tabTo(win, "New space or folder");
    await key("Enter");
    await key("Enter");
    await focused("What do you want to learn?");
    await win.keyboard.type("the basics of photosynthesis");
    await key("Enter"); // drafts
    await expect(dialog(win).getByRole("textbox", { name: "Space title" })).toHaveValue("Photosynthesis", { timeout: 10_000 });
    await expect(dialog(win).locator("[data-area-row]")).toHaveCount(4);
    // To Create, and press it.
    await tabTo(win, "Create");
    await key("Enter");
    // The page opened by the keyboard has the focus on its title.
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
    await expect.poll(() => win.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("space-title");

    // Open the Calvin cycle: Tab to its button; Enter moves the focus to its Stop; when the ideas are in, it is on the first idea.
    await tabTo(win, "Open area Calvin cycle");
    await key("Enter");
    await focused("Stop drafting Calvin cycle");
    await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText("3 ideas", { timeout: 10_000 });
    await focused("Carbon fixation");
    expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(3);

    // Stop with the keyboard: the focus returns to the area's Open button, and nothing is written.
    await tabTo(win, "Open area Light reactions");
    await key("Enter");
    await focused("Stop drafting Light reactions");
    await key("Enter");
    await focused("Open area Light reactions");
    expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(3);

    // The tabs: one stop with arrows. Then the graph: its ideas are one stop, the arrows walk them in order, Enter chooses.
    await tabTo(win, "Areas");
    await key("ArrowRight");
    await focused("Graph");
    await expect(win.getByRole("tab", { name: "Graph" })).toHaveAttribute("aria-selected", "true");
    await tabTo(win, "Search the graph");
    await key("Tab"); // the area filters
    await tabTo(win, "Carbon fixation");
    await key("ArrowRight");
    await focused("Reduction phase");
    await key("ArrowLeft");
    await focused("Carbon fixation");
    await key("End");
    await focused("Regeneration of RuBP");
    await key("Enter");
    await expect(win.getByTestId("inspector-title")).toHaveText("Regeneration of RuBP");
    // One tab stop: the next Tab leaves the graph for its controls.
    await key("Tab");
    await focused("Zoom in");
  });
});

test("Home shows the Space, the day's activity and every Space as a cluster; search opens an area and an idea in their Space", async () => {
  await withModel(
    async ({ win }) => {
      await expect(win.locator('[data-recent="Astronomy"]')).toBeVisible();
      await expect(win.locator('[data-recent="Biology"]')).toBeVisible();
      await expect(win.locator('[data-recent="Astronomy"]')).toContainText("2 areas · 3 ideas");
      await expect(win.locator("[data-group]")).toHaveCount(2);
      // The grid is 17 weeks of days, and today (when the seed wrote) is one of those with events.
      await expect(win.locator("[data-testid=activity] [data-day]")).toHaveCount(17 * 7);
      const today = await win.evaluate(() => new Date().toLocaleDateString("en-CA"));
      await expect(win.locator(`[data-testid=activity] [data-day="${today}"]`)).not.toHaveAttribute("data-count", "0");
      await expect(win.locator("[data-testid=activity] [data-day][data-count='0']").first()).toBeVisible();
      await shot(win, "spaces-home");

      // Search: an idea opens its Space's graph with it selected; an area opens its Space on the Areas tab.
      await win.keyboard.press("Control+k");
      await win.getByRole("textbox", { name: "Search Spaces, areas and ideas" }).fill("nebula");
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("space-title")).toHaveText("Astronomy");
      await expect(win.getByRole("tab", { name: "Graph" })).toHaveAttribute("aria-selected", "true");
      await expect(win.getByTestId("inspector-title")).toHaveText("Nebula");
      await win.keyboard.press("Control+k");
      await win.getByRole("textbox", { name: "Search Spaces, areas and ideas" }).fill("cells");
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("space-title")).toHaveText("Biology");
      await expect(win.getByRole("tab", { name: "Areas" })).toHaveAttribute("aria-selected", "true");
      await expect(win.locator("[data-area].border-sage h3")).toHaveText("Cells");
    },
    70,
    async (home) => {
      await seed(home, async (s) => {
        await s.space("Biology", { Cells: ["Mitochondria"], Genetics: [] }, Date.now() - 3600_000);
        await s.space("Astronomy", { Stars: ["Fusion", "Nebula"], Planets: ["Orbits"] }, Date.now());
      });
    },
  );
});

test("in Graphite the colours, the graph and the inspector read as well as in Paper", async () => {
  await withModel(
    async ({ win }) => {
      await expect(win.locator("html")).toHaveAttribute("data-theme", "dark");
      await win.locator('aside [data-space="Astronomy"] button').first().click();
      await win.getByRole("button", { name: "More for Astronomy" }).click();
      await win.getByRole("menuitem", { name: "Icon and colour" }).click();
      await win.getByRole("radio", { name: "Sky" }).click();
      await win.getByRole("radio", { name: "Telescope" }).click();
      // The preview in the dialog's own head follows the choice before the picture is taken.
      const preview = win.getByRole("dialog", { name: "Icon and colour" }).locator("[data-tile]");
      await expect(preview).toHaveAttribute("data-icon", "telescope");
      await expect(preview).toHaveAttribute("data-colour", "sky");
      await shot(win, "spaces-style-dialog-dark");
      await win.getByRole("button", { name: "Done" }).click();
      await win.getByRole("tab", { name: "Graph" }).click();
      await win.getByRole("button", { name: "Nebula" }).click();
      await expect(win.getByTestId("inspector-title")).toHaveText("Nebula");
      await shot(win, "spaces-graph-dark");
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await expect(win.locator('[data-recent="Astronomy"] [data-tile]')).toHaveAttribute("data-colour", "sky");
      await shot(win, "spaces-home-dark");
    },
    70,
    async (home) => {
      await writeFile(join(home, "appearance.json"), '{"theme":"dark"}');
      await seed(home, async (s) => {
        await s.space("Biology", { Cells: ["Mitochondria"] }, Date.now() - 3600_000);
        await s.space("Astronomy", { Stars: ["Fusion", "Nebula"], Planets: ["Orbits"] }, Date.now());
      });
    },
  );
});
