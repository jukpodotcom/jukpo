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
import { shot, windowUp } from "./ui";

declare global {
  interface Window {
    jukpo: Port;
  }
}

/** Every event in the record's Space logs, in the order of the files. */
async function events(home: string): Promise<{ kind: string; [k: string]: unknown }[]> {
  const spaces = join(home, "record", "spaces");
  const out: { kind: string }[] = [];
  for (const space of await readdir(spaces).catch(() => [])) {
    const logs = join(spaces, space, "log");
    for (const dev of await readdir(logs)) for (const file of await readdir(join(logs, dev))) for (const line of (await readFile(join(logs, dev, file), "utf8")).trim().split("\n")) out.push(JSON.parse(line));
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
    // A fresh record: Home says so, with a New space button.
    await expect(win.getByTestId("home-empty")).toBeVisible();
    await shot(win, "spaces-home-empty");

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

    // The Standard tier drafted it, with Sonnet; nothing yet asked the Fast tier, because there was nothing alike to put to it.
    const models = (await claude.calls()).filter((c) => c.input).map((c) => c.args[c.args.indexOf("--model") + 1]);
    expect(models).toEqual(["sonnet", "sonnet"]);

    // The Space graph: the four ideas as nodes in the area's cluster, with their builds-on links.
    await win.getByRole("tab", { name: "Graph" }).click();
    await expect(win.locator("[data-idea]")).toHaveCount(4);
    await expect(win.locator('[data-link="builds"]')).toHaveCount(3);
    await expect(win.locator("[data-ghost]")).toHaveCount(3); // the areas not opened yet hold a place
    await shot(win, "spaces-graph");

    // Select an idea: the inspector says what it is.
    await win.getByRole("button", { name: "Proton gradient" }).click();
    await expect(win.getByTestId("inspector-title")).toHaveText("Proton gradient");
    await expect(win.getByTestId("inspector-area")).toHaveText("Light reactions");
    await expect(win.getByRole("region", { name: "Key points" })).toContainText("The gradient drives ATP synthase");
    await expect(win.getByRole("region", { name: "Builds on" })).toContainText("Electron transport");
    await shot(win, "spaces-inspector");

    // Open the second area: the Fast tier is asked for bridges from the shortlist, and the chosen one is drawn and in the inspector.
    await win.getByRole("tab", { name: "Areas" }).click();
    await win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByRole("button", { name: "Open area" }).click();
    await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText("3 ideas", { timeout: 10_000 });
    await win.getByRole("tab", { name: "Graph" }).click();
    await expect(win.locator('[data-link="bridge"]')).toHaveCount(1, { timeout: 10_000 });
    // Which pair the shortlist put first depends on the ideas' ids; either end shows the bridge.
    const [end] = ((await win.locator('[data-link="bridge"]').getAttribute("data-ends")) ?? "").split(" ");
    await win.locator(`[data-idea="${end}"]`).click();
    await expect(win.getByRole("region", { name: "Bridges" })).toContainText("Both depend on the ATP and NADPH");
    await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "suggested");
    expect((await claude.calls()).filter((c) => c.input).map((c) => c.args[c.args.indexOf("--model") + 1])).toEqual(["sonnet", "sonnet", "sonnet", "haiku"]);
    await shot(win, "spaces-bridges");
    // The learner keeps it.
    await win.locator("[data-bridge]").getByRole("button", { name: "Keep" }).click();
    await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "kept");

    // Search and filter: matching ideas are marked and the others fade; an area chip leaves the rest faint.
    await win.getByRole("textbox", { name: "Search the graph" }).fill("proton");
    await expect(win.getByTestId("search-count")).toHaveText("1 idea matches");
    await expect(win.locator("[data-idea][data-match]")).toHaveCount(1);
    await win.getByRole("textbox", { name: "Search the graph" }).fill("");
    await win.locator('[data-filter]:has-text("Calvin cycle")').click();
    await expect(win.locator('[data-idea][opacity="0.14"]')).toHaveCount(4);
    await win.getByRole("button", { name: "All areas" }).click();
    await expect(win.locator('[data-idea][opacity="0.14"]')).toHaveCount(0);

    // Zoom and pan change the camera, and Fit brings it back.
    const zoom = () => win.locator("svg[data-graph]").getAttribute("data-zoom");
    const fitted = await zoom();
    await win.getByRole("button", { name: "Zoom in" }).click();
    expect(Number(await zoom())).toBeGreaterThan(Number(fitted));
    await win.getByRole("button", { name: "Fit to the window" }).click();
    expect(await zoom()).toBe(fitted);

    // "Open in its area" goes to the area on the Areas tab.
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
  });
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

test("keyboard only: New space, draft, Create, then Open area", async () => {
  await withModel(async ({ win, home }) => {
    const key = (k: string) => win.keyboard.press(k);
    await win.getByRole("button", { name: "New space or folder" }).focus();
    await key("Enter");
    await expect(win.getByRole("menuitem", { name: "New space" })).toBeFocused();
    await key("Enter");
    await expect(win.getByRole("textbox", { name: "What do you want to learn?" })).toBeFocused();
    await win.keyboard.type("the basics of photosynthesis");
    await key("Enter"); // drafts
    await expect(dialog(win).getByRole("textbox", { name: "Space title" })).toHaveValue("Photosynthesis", { timeout: 10_000 });
    await expect(dialog(win).locator("[data-area-row]")).toHaveCount(4);
    await dialog(win).getByRole("textbox", { name: "Space title" }).focus();
    await key("Control+Enter"); // creates
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");

    // The tabs are one stop with arrows; Open area is a button.
    await win.getByRole("tab", { name: "Areas" }).focus();
    await key("ArrowRight");
    await expect(win.getByRole("tab", { name: "Graph" })).toBeFocused();
    await key("ArrowLeft");
    await expect(win.getByRole("tab", { name: "Areas" })).toBeFocused();
    await win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByRole("button", { name: "Open area" }).focus();
    await key("Enter");
    await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText("3 ideas", { timeout: 10_000 });
    expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(3);

    // The graph is reachable too: an idea is a button, chosen with Enter.
    await win.getByRole("tab", { name: "Graph" }).click();
    await win.getByRole("button", { name: "Carbon fixation" }).focus();
    await key("Enter");
    await expect(win.getByTestId("inspector-title")).toHaveText("Carbon fixation");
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
