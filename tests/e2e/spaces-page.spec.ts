/**
 * New space, a Space's page, its graph and History, bridges, Home and Icon and colour, against a fake `claude` on a
 * PATH of its own that answers the drafting module's requests with canned JSON (fakes.ts). No real model, and nothing
 * outside the throwaway folders is read or written.
 */
import { expect, test, type Page } from "@playwright/test";
import { rm, writeFile } from "node:fs/promises";
import type { Port } from "../../src/core/port";
import { join } from "node:path";
import { BANK_MARKER, CHECK_MARKER, LESSON_MARKER, REFILL_MARKER, WHOLE_MARKER } from "../../src/core/teaching";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed, spacesEvents, type Written } from "../support/seed";
import { focusedName, shot, tabTo, windowUp } from "../support/ui";
import { scratchDir } from "../support/scratch";

declare global {
  interface Window {
    jukpo: Port;
  }
}

/**
 * Every event in the record's Spaces, Space by Space, each in the order of events, except those of the seeded "Cell
 * energy" (the other Space a test studies alongside).
 */
async function events(home: string): Promise<Written[]> {
  // The big picture is written a moment after the Space; a test that counts what one append wrote would race it, so it
  // is left out here (its own test reads it).
  return (await spacesEvents(home))
    .filter((mine) => !mine.some((e) => e.kind === "space.create" && e.title === "Cell energy"))
    .flat()
    .filter((e) => e.kind !== "overview.set");
}

/**
 * `delay`: milliseconds between the pieces of each reply, for a test that watches one stream in (none: each comes at
 * once). `before`: as launch's.
 */
async function withModel(
  run: (ctx: {
    win: Page;
    home: string;
    claude: Awaited<ReturnType<typeof fakeSpacesModel>>["claude"];
    model: Awaited<ReturnType<typeof fakeSpacesModel>>;
  }) => Promise<void>,
  { delay, before }: { delay?: number; before?: (home: string) => Promise<void> } = {},
) {
  const scratch = await scratchDir("jukpo-e2e-spaces-");
  const model = await fakeSpacesModel(scratch, delay);
  const { app, home, close } = await launch({
    env: model.env,
    before: async (h) => (await model.choose(h), await before?.(h)),
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await run({ win, home, claude: model.claude, model });
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

const dialog = (win: Page) => win.getByRole("region", { name: "New space" });

/**
 * Opens the New space page from Home's button and has Photosynthesis sketched; resolves once the Space has been saved
 * and its page is shown.
 */
async function draftPhotosynthesis(win: Page, goal = "the basics of photosynthesis") {
  await win.getByRole("button", { name: "New space", exact: true }).click();
  await win.getByRole("textbox", { name: "What do you want to learn?" }).fill(goal);
  await win.getByRole("button", { name: "Create space" }).click();
  await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis", { timeout: 20_000 });
}

/** The graph at full size, from the banner on a Space's page; and back, by the breadcrumb. */
const openGraph = (win: Page) => win.getByRole("button", { name: "Open the graph" }).click();
const backToSpace = (win: Page) => win.getByTestId("space-title").getByRole("button").click();

test.setTimeout(60_000);

test(
  "New space drafts the areas as they " +
    "stream, sketches and saves the Space " +
    "itself; opening an area streams its " +
    "ideas into the graph, " +
    "and bridges follow",
  async () => {
    await withModel(
      async ({ win, home, claude }) => {
        // Another Space the learner studies is already there (seeded); a fresh Home would be empty, so this one shows
        // it.
        await expect(win.locator('[data-recent="Cell energy"]')).toBeVisible();
        // The page sketches the Space and saves it itself: "You wrote …", the steps, the areas as they arrive, Cancel;
        // nothing is in the record until all of it is in.
        await win.getByRole("button", { name: "New space", exact: true }).click();
        await expect(win.getByRole("textbox", { name: "What do you want to learn?" })).toBeFocused();
        await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("the basics of photosynthesis");
        await win.getByRole("button", { name: "Create space" }).click();
        await expect(dialog(win).getByText("You wrote “the basics of photosynthesis”")).toBeVisible();
        await expect(dialog(win).getByRole("button", { name: "Cancel" })).toBeVisible();
        // The list is still streaming: an exact count can be missed between two polls, so wait for at least two.
        await expect
          .poll(() => dialog(win).getByTestId("sketched-areas").locator("li").count(), { timeout: 10_000 })
          .toBeGreaterThanOrEqual(2);
        expect(await events(home)).toEqual([]);
        await shot(win, "spaces-new-sketching");

        // When the whole reply is in, the Space is saved (the model's areas, as the model's) and its page is shown.
        await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis", { timeout: 15_000 });
        await expect(dialog(win)).toHaveCount(0);
        const written = await events(home);
        // One write: the Space, its settings (the contexts) and its areas.
        expect(written.map((e) => e.kind)).toEqual([
          "space.create",
          "space.set",
          "area.create",
          "area.create",
          "area.create",
          "area.create",
        ]);
        expect(written[1]).toMatchObject({ set: { contexts: expect.arrayContaining(["a greenhouse"]) } });
        expect(written.slice(2).map((e) => [e["title"], e["by"]])).toEqual([
          ["Light reactions", "model"],
          ["Calvin cycle", "model"],
          ["Chloroplast structure", "model"],
          ["Limiting factors", "model"],
        ]);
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
        expect(ideas.map((e) => [e["title"], e["by"], e["ideaKind"]])).toEqual([
          ["Photosystem II", "model", "concept"],
          ["Electron transport", "model", "procedure"],
          ["Proton gradient", "model", "concept"],
          ["ATP synthase", "model", "fact"],
        ]);
        expect((await events(home)).filter((e) => e.kind === "keyPoint.create")).toHaveLength(8);
        expect((await events(home)).filter((e) => e.kind === "buildsOn.set")).toHaveLength(3);

        // The Space graph, opened from the banner: the four ideas as nodes in the area's cluster, with their builds-on
        // links.
        await openGraph(win);
        await expect(win.locator("[data-idea]")).toHaveCount(4);
        await expect(win.locator('[data-link="builds"]')).toHaveCount(3);
        // An area not opened yet has no ideas, and nothing is drawn for it.
        await expect(
          win.getByRole("group", { name: "Graph of Photosynthesis" }).locator("text", { hasText: "Calvin cycle" }),
        ).toHaveCount(0);
        await shot(win, "spaces-graph");

        // Select an idea: the inspector says what it is.
        await win.getByRole("button", { name: "Proton gradient" }).click();
        await expect(win.getByTestId("inspector-title")).toHaveText("Proton gradient");
        await expect(win.getByTestId("inspector-area")).toHaveText("Light reactions");
        await expect(win.getByRole("region", { name: "Key points" })).toContainText("The gradient drives ATP synthase");
        await expect(win.getByRole("region", { name: "Builds on" })).toContainText("Electron transport");
        await shot(win, "spaces-inspector");

        // The Space "Cell energy" (seeded) has an idea alike, so the Fast tier was asked: a bridge leaves the cluster
        // as a stub labelled with the other Space.
        await expect(win.locator("[data-stub]")).toHaveCount(1, { timeout: 10_000 });
        await expect(win.locator("[data-stub]")).toHaveAttribute("data-to", "Cell energy");
        // Lessons written ahead for the area's first ideas are model calls too, in the background: these are the
        // drafting module's.
        const teaching = [LESSON_MARKER, BANK_MARKER, REFILL_MARKER, WHOLE_MARKER, CHECK_MARKER];
        const models = () =>
          claude
            .calls()
            .then((calls) =>
              calls
                .filter((c) => c.input && !teaching.some((m) => (c.system ?? "").includes(m)))
                .map((c) => c.args[c.args.indexOf("--model") + 1]),
            );
        // The Space, its big picture (started as soon as it was made), the area, then the bridges.
        expect(await models()).toEqual(["sonnet", "sonnet", "sonnet", "haiku"]);

        // Open the second area, from the page (back by the breadcrumb); its bridge is proposed too.
        await backToSpace(win);
        await win
          .locator('[data-area]:has(h3:text-is("Calvin cycle"))')
          .getByRole("button", { name: "Open area" })
          .click();
        await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText(
          "3 ideas",
          { timeout: 10_000 },
        );
        // The preview graph is a picture, not a row of unnamed buttons: its one action is the banner's Open the graph.
        await expect(
          win.getByRole("group", { name: "Graph of Photosynthesis" }).locator('[role="button"], [tabindex]'),
        ).toHaveCount(0);
        // Back from the graph finds the page where it was scrolled.
        const pageBody = win.getByTestId("page-body");
        // Scrolled, and the scroll event delivered (it comes with the next frame), as a learner's scrolling is before a
        // click.
        await pageBody.evaluate(
          (b) =>
            new Promise((done) => {
              b.addEventListener("scroll", done, { once: true });
              b.scrollTop = 240;
            }),
        );
        await openGraph(win);
        await backToSpace(win);
        await expect(win.getByTestId("page-body")).toBeVisible();
        await expect.poll(() => win.getByTestId("page-body").evaluate((b) => b.scrollTop)).toBe(240);
        await openGraph(win);
        await expect(win.locator("[data-stub]")).toHaveCount(2, { timeout: 10_000 });
        expect(await models()).toEqual(["sonnet", "sonnet", "sonnet", "haiku", "sonnet", "haiku"]);

        // A stub's idea shows the bridge in the inspector, naming the other Space.
        const first = win.locator("[data-stub]").first();
        const stubbed = await first.getAttribute("data-of");
        await win.locator(`[data-idea="${stubbed}"]`).click();
        await expect(win.getByRole("region", { name: "Bridges" })).toContainText("Both depend on the ATP and NADPH");
        await expect(win.getByRole("region", { name: "Bridges" })).toContainText("in Cell energy");
        await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "suggested");
        await shot(win, "spaces-bridges");

        // The camera is kept when the Space is read again: zoom out, keep the bridge (which reads it again), and the
        // zoom is the same.
        const zoom = () => win.locator("svg[data-graph]").getAttribute("data-zoom");
        const fitted = await zoom();
        // Zoom out, not in: on a big window the fitted camera is already at the largest zoom, which Zoom in cannot
        // pass.
        await win.getByRole("button", { name: "Zoom out" }).click();
        // The camera takes a frame or more to move: wait for it to be past the fitted one, then for it to rest.
        await expect.poll(async () => Number(await zoom())).toBeLessThan(Number(fitted));
        let zoomed = await zoom();
        await expect
          .poll(async () => {
            const now = await zoom();
            const rested = now === zoomed;
            zoomed = now;
            return rested;
          })
          .toBe(true);
        await win.locator("[data-bridge]").getByRole("button", { name: "Keep" }).click();
        await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "kept");
        expect(await zoom()).toBe(zoomed);
        // ...and so it is when the window gains the focus again: a key point another device added meanwhile to the idea
        // chosen shows the graph's Space was read again (the graph's own read, not only the sidebar's).
        await seed(
          home,
          async (s) => {
            const photo = (await s.record.read()).spaces.find((e) => e.title === "Photosynthesis")!;
            await s.record.space(photo.id).outline.addKeyPoint(stubbed as never, "Written on another device");
          },
          { ids: 777 },
        );
        await win.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(win.getByRole("region", { name: "Key points" })).toContainText("Written on another device");
        expect(await zoom()).toBe(zoomed);

        // The inspector follows the bridge to the other Space, with its idea selected there.
        await win
          .locator("[data-bridge]")
          .getByRole("button", { name: /Proton gradient pump|ATP and NADPH carriers/ })
          .click();
        await expect(win.getByTestId("space-title")).toHaveText("Cell energy");
        await expect(win.getByTestId("inspector-title")).toHaveText(/Proton gradient pump|ATP and NADPH carriers/);
        await win.locator('aside [data-space="Photosynthesis"] button').first().click();
        // The Space is found as it was left: the graph open.
        await expect(win.getByRole("textbox", { name: "Search the graph" })).toBeVisible();

        // Search and filter: matching ideas are marked and the others fade; an area chip leaves the rest faint.
        await win.getByRole("textbox", { name: "Search the graph" }).fill("proton");
        await expect(win.getByTestId("search-count")).toHaveText("1 idea matches");
        await expect(win.locator("[data-idea][data-match]")).toHaveCount(1);
        await win.getByRole("textbox", { name: "Search the graph" }).fill("");
        await win.getByRole("button", { name: /^Areas/ }).click();
        await win.locator('[data-filter]:has-text("Calvin cycle")').click();
        await expect(win.locator('[data-idea][opacity="0.14"]')).toHaveCount(4);
        // A filtered idea is out of reach by its bridge stub too: a click there does not choose it.
        const kept = win.locator('[data-idea]:not([opacity="0.14"])').first();
        await kept.focus();
        await win.keyboard.press("Enter");
        await expect(kept).toHaveAttribute("data-selected", "true");
        const fadedStub = win.locator(`[data-stub][data-of="${stubbed}"] circle`);
        await expect(win.locator(`[data-idea="${stubbed}"]`)).toHaveAttribute("opacity", "0.14");
        const at = (await fadedStub.boundingBox())!;
        await win.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
        // Nothing to wait for when nothing happens: a moment for a wrong choice to show, had the click made one.
        await win.waitForTimeout(300);
        await expect(win.locator(`[data-idea="${stubbed}"]`)).not.toHaveAttribute("data-selected", "true");
        await win.getByRole("button", { name: /^Areas/ }).click();
        await win.getByRole("button", { name: "All areas" }).click();
        await win.keyboard.press("Escape");
        await expect(win.locator('[data-idea][opacity="0.14"]')).toHaveCount(0);

        // Fit brings the camera back (what it fits depends on the width the picture has: with the details beside it, or
        // without).
        await win.getByRole("button", { name: "Fit to the window" }).click();
        const refit = await zoom();
        await win.getByRole("button", { name: "Zoom in" }).click();
        expect(Number(await zoom())).toBeGreaterThan(Number(refit));
        await win.getByRole("button", { name: "Fit to the window" }).click();
        expect(await zoom()).toBe(refit);

        // "Open in its area" goes to the page with the idea in a strip on top and its area unfolded.
        await win.locator('[data-idea][aria-label="Proton gradient"]').click();
        const areaOfIdea = await win.getByTestId("inspector-area").textContent();
        await win.getByRole("button", { name: "Open in its area" }).click();
        await expect(win.getByTestId("selected-idea")).toContainText("Proton gradient");
        await expect(win.locator("[data-area][data-focused] h3")).toHaveText(areaOfIdea!);

        // History is a page: the Space's events as lines, today at the top.
        await win.getByRole("button", { name: "Show all history" }).click();
        const lines = win.getByTestId("history").locator("li");
        await expect(lines.first()).toContainText("Opened “Calvin cycle”: 3 ideas drafted");
        await expect(win.getByTestId("history")).toContainText("Space created: “Photosynthesis”");
        await expect(win.getByTestId("history")).toContainText(
          "Added 4 areas: “Light reactions”, “Calvin cycle”, “Chloroplast structure”, “Limiting factors”",
        );
        await expect(win.getByTestId("history")).toContainText("Opened “Light reactions”: 4 ideas drafted");
        await expect(win.getByTestId("history").locator("section[data-day]")).toHaveCount(1);
        await shot(win, "spaces-history");
      },
      {
        delay: 70,
        before: async (home) => {
          await seed(home, async (sd) => {
            await sd.space(
              "Cell energy",
              { Transport: ["Proton gradient pump", "ATP and NADPH carriers"] },
              Date.now() - 7200_000,
            );
          });
        },
      },
    );
  },
);

test(
  "leaving a sketch " +
    "and choosing " +
    "New space again shows " +
    "the sketch under way; the " +
    "Space is still made, once",
  async () => {
    await withModel(
      async ({ win, home }) => {
        await win.getByRole("button", { name: "New space", exact: true }).click();
        await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("the basics of photosynthesis");
        await win.getByRole("button", { name: "Create space" }).click();
        await expect(dialog(win).getByText("You wrote “the basics of photosynthesis”")).toBeVisible();
        // Leave for Home, then ask for a new space from the sidebar's + menu.
        await win.getByRole("button", { name: "Home", exact: true }).click();
        await expect(dialog(win)).toHaveCount(0);
        await win.getByRole("button", { name: "New space or folder" }).click();
        await win.getByRole("menuitem", { name: "New space" }).click();
        await expect(dialog(win).getByText("You wrote “the basics of photosynthesis”")).toBeVisible();
        await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis", { timeout: 20_000 });
        expect((await events(home)).filter((e) => e.kind === "space.create")).toHaveLength(1);
      },
      { delay: 700 },
    );
  },
);

test("a fresh record's Home says so and offers New space", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await expect(win.getByTestId("home-empty")).toBeVisible();
    await shot(win, "spaces-home-empty");
    await win.getByTestId("home-empty").getByRole("button", { name: "New space" }).click();
    await expect(dialog(win)).toBeVisible();
    await expect(win.getByRole("textbox", { name: "What do you want to learn?" })).toBeFocused();
  } finally {
    await close();
  }
});

test("Icon and colour: searched, chosen, and applied to the sidebar row, the page's tile and Home", async () => {
  await withModel(async ({ win, home }) => {
    await draftPhotosynthesis(win);
    const row = win.locator('aside [data-space="Photosynthesis"] [data-tile]');
    await expect(row).toHaveAttribute("data-icon", "none"); // a Space nobody gave an icon has none: a dot

    // From the Space's "…" menu.
    await win.getByRole("button", { name: "Space actions" }).click();
    await win.getByRole("menuitem", { name: "Icon and colour" }).click();
    const style = win.getByRole("dialog", { name: "Icon and colour" });
    await expect(style.getByRole("textbox", { name: "Search icons" })).toBeFocused();
    // Nothing is chosen while the Space has no icon; the whole of Lucide is searched by name and tags.
    await expect(style.locator('[role="radio"][aria-checked="true"][data-icon-choice]')).toHaveCount(0);
    await style.getByRole("textbox", { name: "Search icons" }).fill("sustainability");
    await expect(style.locator('[data-icon-choice="leaf"]')).toBeVisible();
    await style.getByRole("radio", { name: "Leaf", exact: true }).click();
    await style.getByRole("radio", { name: "Hue 180°" }).click();
    await expect(row).toHaveAttribute("data-icon", "leaf");
    await expect(row).toHaveAttribute("data-colour", "hue:180");
    await expect(win.locator("header [data-tile]")).toHaveAttribute("data-icon", "leaf");
    await shot(win, "spaces-style-dialog");
    // The keyboard: the ring is one group; the arrows move round it.
    await style.getByRole("radio", { name: "Hue 180°" }).focus();
    await win.keyboard.press("ArrowLeft");
    await expect(style.getByRole("radio", { name: "Hue 170°" })).toBeFocused();
    await win.keyboard.press("Escape");
    await expect(style).toHaveCount(0);

    // The sidebar's own menu reaches the same dialog.
    await win.getByRole("button", { name: "More for Photosynthesis" }).click();
    await win.getByRole("menuitem", { name: "Icon and colour" }).click();
    await expect(win.getByRole("radio", { name: "Leaf", exact: true })).toHaveAttribute("aria-checked", "true");
    await win.getByRole("button", { name: "Done" }).click();

    // It is in the record, and Home's tile has it.
    expect((await events(home)).filter((e) => e.kind === "space.set")).toMatchObject([
      { set: { colour: "hue:150", contexts: expect.any(Array) } },
      { set: { icon: "leaf" } },
      { set: { colour: "hue:180" } },
    ]);
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await expect(win.locator('[data-recent="Photosynthesis"] [data-tile]')).toHaveAttribute("data-icon", "leaf");
    await expect(win.locator('[data-recent="Photosynthesis"] [data-tile]')).toHaveAttribute("data-colour", "hue:180");
  });
});

test("Stop ends an area's draft and writes nothing; a failure says why and Retry draws it again", async () => {
  await withModel(async ({ win, home, claude, model }) => {
    await draftPhotosynthesis(win);
    const light = win.locator('[data-area]:has(h3:text-is("Light reactions"))');
    const before = (await events(home)).length;

    // A reply that starts and never ends: Stop is the only way out.
    const config = await claude.config();
    await claude.configure({
      ...config,
      replies: [
        { when: 'Area to open: "Light reactions"', reply: [CANNED_START], pieceDelayMs: 30, hang: true },
        ...(config.replies ?? []),
      ],
    });
    await light.getByRole("button", { name: "Open area" }).click();
    await expect(light.locator("[data-arriving-idea]").first()).toBeVisible({ timeout: 10_000 });
    await light.getByRole("button", { name: "Stop" }).click();
    await expect(light.getByTestId("area-status")).toHaveText("Not opened");
    await expect(light.getByRole("button", { name: "Open area" })).toBeVisible();
    await expect(light.getByTestId("area-error")).toHaveCount(0);
    expect((await events(home)).length).toBe(before);

    // A reply that is not what was asked for: nothing is written, the reason is shown, Retry is offered.
    await claude.configure({
      ...config,
      replies: [
        { when: 'Area to open: "Light reactions"', reply: ["I cannot do that, sorry."] },
        ...(config.replies ?? []),
      ],
    });
    await light.getByRole("button", { name: "Open area" }).click();
    await expect(light.getByTestId("area-error")).toContainText("did not answer with the ideas", { timeout: 10_000 });
    await expect(light.getByTestId("area-status")).toHaveText("Could not be opened");
    expect((await events(home)).length).toBe(before);
    await shot(win, "spaces-opening-failed");

    // The model failing is a failure too, and a signed-out one links to Settings › Model.
    await claude.configure({
      ...config,
      replies: [
        { when: 'Area to open: "Light reactions"', reply: [], error: "the service is busy" },
        ...(config.replies ?? []),
      ],
    });
    await light.getByRole("button", { name: "Retry" }).click();
    await expect(light.getByTestId("area-error")).toContainText("the service is busy", { timeout: 10_000 });
    await claude.configure({ ...config });
    await win.evaluate(() => window.jukpo.models.setTier("standard", null));
    await light.getByRole("button", { name: "Retry" }).click();
    await expect(light.getByTestId("area-error")).toContainText("No model is chosen", { timeout: 10_000 });
    await expect(light.getByRole("button", { name: "Open Settings › Model" })).toBeVisible();
    await win.evaluate(() => window.jukpo.models.setTier("standard", { provider: "claude", model: "sonnet" }));

    // Retry, once the model answers, opens it.
    await claude.configure({ ...config, replies: model.replies() });
    await light.getByRole("button", { name: "Retry" }).click();
    await expect(light.getByTestId("area-status")).toHaveText("4 ideas", { timeout: 10_000 });
    expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(4);
  });
});

const CANNED_START =
  '{"ideas":[{"title":"Photosystem ' +
  'II","kind":"concept","afterThis":"Say ' +
  "how light starts " +
  'the electron flow.","keyPoints":["Chlorophyll ' +
  'absorbs light"],"buildsOn":[]},{"title":"Elec';

test(
  "with no model chosen the New " +
    "space page says " +
    "so and links to " +
    "Settings › Model; opening an " +
    "area fails with the same link",
  async () => {
    const { app, close } = await launch({
      noModel: true,
      before: (h) => seed(h, async (sd) => void (await sd.space("Chess", { Openings: [] }))),
    });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await win.getByRole("button", { name: "New space", exact: true }).first().click();
      await expect(win.getByTestId("no-model")).toContainText("Connect a model first");
      await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("anything");
      await expect(win.getByRole("button", { name: "Create space" })).toBeDisabled();
      await shot(win, "spaces-no-model");
      await win.getByTestId("no-model").getByRole("button", { name: "Open settings" }).click();
      await expect(win.getByRole("heading", { name: "Settings" })).toBeVisible();

      // Opening an area with no model fails with the same link.
      await win.locator('aside [data-space="Chess"] button').first().click();
      await win.getByRole("button", { name: "Open area" }).click();
      await expect(win.getByTestId("area-error")).toContainText("No model is chosen yet");
      await win.getByRole("button", { name: "Open Settings › Model" }).click();
      await expect(win.getByRole("heading", { name: "Settings" })).toBeVisible();
      await expect(win.getByRole("heading", { name: "Model", exact: true })).toBeVisible();
    } finally {
      await close();
    }
  },
);

test(
  "keyboard only (no click, no " +
    "focus call): New space, draft, " +
    "Create, Open area, " +
    "the graph; and " +
    "where the focus lands each time",
  async () => {
    await withModel(async ({ win, home, claude }) => {
      const key = (k: string) => win.keyboard.press(k);
      const focused = (name: string | RegExp) =>
        expect
          .poll(() => focusedName(win))
          .toMatch(typeof name === "string" ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) : name);

      // New space: Tab to the + menu, Enter, Enter on the first item; the words, Enter: the page sketches and saves the
      // Space, and lands on it.
      await tabTo(win, "New space or folder");
      await key("Enter");
      await key("Enter");
      await focused("What do you want to learn?");
      await win.keyboard.type("the basics of photosynthesis");
      await key("Enter");
      await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis", { timeout: 20_000 });
      // The page opened by the keyboard has the focus on its title.
      await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
      await expect
        .poll(() => win.evaluate(() => document.activeElement?.getAttribute("data-testid")))
        .toBe("space-title");
      // Each area's draft is held open until the test has seen the focus on its Stop (Light reactions' is stopped,
      // never let go).
      const config = await claude.config();
      const held: Record<string, string> = {
        'Area to open: "Calvin cycle"': "calvin",
        'Area to open: "Light reactions"': "light",
      };
      await claude.configure({
        ...config,
        replies: (config.replies ?? []).map((r) => (held[r.when] ? { ...r, holdUntil: held[r.when] } : r)),
      });

      // Open the Calvin cycle: Tab to its button; Enter moves the focus to its Stop; when the ideas are in, it is on
      // the first idea.
      await tabTo(win, "Open area Calvin cycle");
      await key("Enter");
      await focused("Stop drafting Calvin cycle");
      await claude.release("calvin");
      await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText(
        "3 ideas",
        { timeout: 10_000 },
      );
      await focused("Carbon fixation");
      expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(3);

      // Stop with the keyboard: the focus returns to the area's Open button, and nothing is written.
      await tabTo(win, "Open area Light reactions");
      await key("Enter");
      await focused("Stop drafting Light reactions");
      await key("Enter");
      await focused("Open area Light reactions");
      expect((await events(home)).filter((e) => e.kind === "idea.create")).toHaveLength(3);

      // The graph, from the banner's button with the keyboard: the finder and the area filter come first, then the
      // ideas as one stop (the arrows walk them in order, Enter chooses).
      await tabTo(win, "Open the graph");
      await key("Enter");
      await expect(win.getByTestId("space-title").getByRole("button")).toBeVisible();
      await tabTo(win, "Search the graph");
      await key("Tab"); // the area filter
      await tabTo(win, "Carbon fixation");
      await key("ArrowRight");
      await focused("Reduction phase");
      await key("ArrowLeft");
      await focused("Carbon fixation");
      await key("End");
      await focused("Regeneration of RuBP");
      await key("Enter");
      await expect(win.getByTestId("inspector-title")).toHaveText("Regeneration of RuBP");
      // One tab stop: the next Tab leaves the graph (its camera buttons are in the title bar, before it).
      await key("Tab");
      await focused("Legend ▸");
    });
  },
);

test(
  "Home shows the " +
    "Space, the day's " +
    "activity and every Space as " +
    "a cluster; search opens an " +
    "area and an idea in their Space",
  async () => {
    await withModel(
      async ({ win }) => {
        await expect(win.locator('[data-recent="Astronomy"]')).toBeVisible();
        await expect(win.locator('[data-recent="Biology"]')).toBeVisible();
        await expect(win.locator('[data-recent="Astronomy"]')).toContainText("2 areas · 3 ideas");
        await expect(win.locator("[data-group]")).toHaveCount(2);
        // The grid is 52 weeks of days, and today (when the seed wrote) is one of those with events.
        await expect(win.locator("[data-testid=activity] [data-day]")).toHaveCount(52 * 7);
        const today = await win.evaluate(() => new Date().toLocaleDateString("en-CA"));
        await expect(win.locator(`[data-testid=activity] [data-day="${today}"]`)).not.toHaveAttribute(
          "data-count",
          "0",
        );
        await expect(win.locator("[data-testid=activity] [data-day][data-count='0']").first()).toBeVisible();
        await shot(win, "spaces-home");

        // Search: an idea opens its Space's page with the idea in a strip and its area unfolded; an area opens its
        // Space's page with the area unfolded.
        await win.keyboard.press("ControlOrMeta+k");
        await win.getByRole("combobox", { name: "Search Spaces, areas and ideas" }).fill("nebula");
        await win.keyboard.press("Enter");
        await expect(win.getByTestId("space-title")).toHaveText("Astronomy");
        await expect(win.getByTestId("selected-idea")).toContainText("Nebula");
        await win.keyboard.press("ControlOrMeta+k");
        await win.getByRole("combobox", { name: "Search Spaces, areas and ideas" }).fill("cells");
        await win.keyboard.press("Enter");
        await expect(win.getByTestId("space-title")).toHaveText("Biology");
        await expect(win.locator("[data-area][data-focused] h3")).toHaveText("Cells");
        // A new query and Enter at once: Enter opens a result of the query as typed, never of the one before it.
        await win.keyboard.press("ControlOrMeta+k");
        const box = win.getByRole("combobox", { name: "Search Spaces, areas and ideas" });
        await box.fill("nebula");
        await box.fill("cells");
        await win.keyboard.press("Enter");
        await expect(win.getByTestId("space-title")).toHaveText("Biology");
        await expect(win.locator("[data-area][data-focused] h3")).toHaveText("Cells");
      },
      {
        before: async (home) => {
          await seed(home, async (s) => {
            await s.space("Biology", { Cells: ["Mitochondria"], Genetics: [] }, Date.now() - 3600_000);
            await s.space("Astronomy", { Stars: ["Fusion", "Nebula"], Planets: ["Orbits"] }, Date.now());
          });
        },
      },
    );
  },
);

test(
  "Home's full graph has Find, a Spaces " +
    "filter, the camera in the title bar, " +
    "and the inspector " +
    "for the idea chosen; " +
    "a Space with no ideas draws nothing",
  async () => {
    await withModel(
      async ({ win }) => {
        await win.getByRole("button", { name: "Expand the graph" }).click();
        // Four ideas are drawn; "Genetics" has none, and a group with no ideas is not drawn.
        await expect(win.locator("[data-idea]")).toHaveCount(4);
        await win.getByRole("textbox", { name: "Search the graph" }).fill("neb");
        await expect(win.getByTestId("search-count")).toHaveText("1 idea matches");
        await win.getByRole("textbox", { name: "Search the graph" }).press("Enter");
        await expect(win.getByTestId("inspector-title")).toHaveText("Nebula");
        await expect(win.getByTestId("inspector-area")).toHaveText("Stars");
        await win.getByRole("button", { name: "Close the details" }).click();
        await expect(win.getByTestId("inspector")).toHaveCount(0);
        await win.getByRole("textbox", { name: "Search the graph" }).fill("");
        // The Spaces filter fades the ideas of the Spaces not chosen.
        await win.getByRole("button", { name: /^Spaces/ }).click();
        await win.getByRole("group", { name: "Filter by Space" }).getByRole("button", { name: "Biology" }).click();
        await expect(win.locator('[data-idea][opacity="1"]')).toHaveCount(1);
        await win.keyboard.press("Escape");
        await win.getByRole("button", { name: "Zoom in" }).click();
        await win.getByRole("button", { name: "Fit to the window" }).click();
      },
      {
        before: async (home) => {
          await seed(home, async (s) => {
            await s.space("Biology", { Cells: ["Mitochondria"], Genetics: [] }, Date.now() - 3600_000);
            await s.space("Astronomy", { Stars: ["Fusion", "Nebula"], Planets: ["Orbits"] }, Date.now());
          });
        },
      },
    );
  },
);

test(
  "an idea clicked at the right " +
    "edge of Home's full graph is " +
    "still in view, not under the " +
    "inspector, when " +
    "the inspector opens",
  async () => {
    await withModel(
      async ({ win }) => {
        await win.getByRole("button", { name: "Expand the graph" }).click();
        const nodes = win.locator("[data-idea]");
        await expect(nodes).toHaveCount(4);
        // The idea farthest to the right.
        const boxes = await nodes.evaluateAll((els) =>
          els.map((e) => ({ id: e.getAttribute("data-idea"), x: e.getBoundingClientRect().right })),
        );
        const right = boxes.sort((a, b) => b.x - a.x)[0]!;
        await win.locator(`[data-idea="${right.id}"]`).click();
        const panel = win.getByTestId("inspector");
        await expect(panel).toBeVisible();
        await expect
          .poll(async () => {
            const n = await win.locator(`[data-idea="${right.id}"]`).boundingBox();
            const p = await panel.boundingBox();
            return n !== null && p !== null && n.x + n.width <= p.x;
          })
          .toBe(true);
      },
      {
        before: async (home) => {
          await seed(home, async (s) => {
            await s.space("Biology", { Cells: ["Mitochondria"], Genetics: [] }, Date.now() - 3600_000);
            await s.space("Astronomy", { Stars: ["Fusion", "Nebula"], Planets: ["Orbits"] }, Date.now());
          });
        },
      },
    );
  },
);

test("in Graphite the colours, the graph and the inspector read as well as in Paper", async () => {
  await withModel(
    async ({ win }) => {
      await expect(win.locator("html")).toHaveAttribute("data-theme", "dark");
      await win.locator('aside [data-space="Astronomy"] button').first().click();
      await win.getByRole("button", { name: "More for Astronomy" }).click();
      await win.getByRole("menuitem", { name: "Icon and colour" }).click();
      await win.getByRole("radio", { name: "Hue 210°" }).click();
      await win.getByRole("textbox", { name: "Search icons" }).fill("telescope");
      await win.getByRole("radio", { name: "Telescope", exact: true }).click();
      // The preview in the dialog's own head follows the choice before the picture is taken.
      const preview = win.getByRole("dialog", { name: "Icon and colour" }).locator("[data-tile]");
      await expect(preview).toHaveAttribute("data-icon", "telescope");
      await expect(preview).toHaveAttribute("data-colour", "hue:210");
      await shot(win, "spaces-style-dialog-dark");
      await win.getByRole("button", { name: "Done" }).click();
      await openGraph(win);
      await win.getByRole("button", { name: "Nebula" }).click();
      await expect(win.getByTestId("inspector-title")).toHaveText("Nebula");
      await shot(win, "spaces-graph-dark");
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await expect(win.locator('[data-recent="Astronomy"] [data-tile]')).toHaveAttribute("data-colour", "hue:210");
      await shot(win, "spaces-home-dark");
    },
    {
      before: async (home) => {
        await writeFile(join(home, "appearance.json"), '{"theme":"dark"}');
        await seed(home, async (s) => {
          await s.space("Biology", { Cells: ["Mitochondria"] }, Date.now() - 3600_000);
          await s.space("Astronomy", { Stars: ["Fusion", "Nebula"], Planets: ["Orbits"] }, Date.now());
        });
      },
    },
  );
});

test(
  "the model's icon for the topic " +
    "is saved with the Space in the " +
    "same append, and only if the " +
    "learner's words " +
    "made it a candidate",
  async () => {
    await withModel(async ({ win, home }) => {
      // Words that make "leaf" a candidate: the fake model's reply names it, and it is kept.
      await draftPhotosynthesis(win, "how a leaf makes food from light");
      await expect(win.locator("header [data-tile]")).toHaveAttribute("data-icon", "leaf");
      await expect(win.locator('aside [data-space="Photosynthesis"] [data-tile]')).toHaveAttribute("data-icon", "leaf");
      const written = await events(home);
      // One append: the Space, its icon, its areas (no second write for the icon), and the colour the model chose.
      expect(written.map((e) => e.kind)).toEqual([
        "space.create",
        "space.set",
        "area.create",
        "area.create",
        "area.create",
        "area.create",
      ]);
      expect(written[1]).toMatchObject({ set: { icon: "leaf" } });
      // the colour the model chose, written with the Space
      expect(written[1]!["set"]).toMatchObject({ colour: "hue:150" });

      // Words that did not offer it: the model's choice is dropped and the Space has no icon.
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await win.getByRole("button", { name: "New space", exact: true }).click();
      await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("the basics of photosynthesis");
      await win.getByRole("button", { name: "Create space" }).click();
      await expect(win.locator("aside [data-space]")).toHaveCount(2, { timeout: 20_000 });
      await expect(win.locator("header [data-tile]")).toHaveAttribute("data-icon", "none");
    });
  },
);

test(
  "a Space with no areas offers " +
    "Draft its areas: steps " +
    "while it works, the areas " +
    "written, and a " +
    "failure says why",
  async () => {
    await withModel(
      async ({ win, home, claude }) => {
        await win.locator('aside [data-space="Photosynthesis"] button').first().click();
        await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
        await expect(win.getByText("Jukpo can sketch them from what you wrote. Nothing is tested.")).toBeVisible();
        // A failing reply first: the reason, and Try again.
        const config = await claude.config();
        await claude.configure({
          ...config,
          replies: [
            { when: "You start a learner's Space", reply: ["I cannot do that, sorry."] },
            ...(config.replies ?? []),
          ],
        });
        await win.getByRole("button", { name: "Draft its areas" }).click();
        await expect(win.getByTestId("areas-error")).toContainText("did not answer", { timeout: 10_000 });
        expect((await events(home)).filter((e) => e.kind === "area.create")).toHaveLength(0);
        await shot(win, "spaces-draft-areas-failed");
        await claude.configure({ ...config });
        await win.getByRole("button", { name: "Try again" }).click();
        // The Space's own list, shown once the areas are in the record: "Areas so far" (the drafting panel's) has them
        // before they are written.
        await expect(win.getByRole("list", { name: "Areas", exact: true }).locator("> li")).toHaveCount(4, {
          timeout: 15_000,
        });
        expect((await events(home)).filter((e) => e.kind === "area.create").map((e) => e["by"])).toEqual([
          "model",
          "model",
          "model",
          "model",
        ]);
      },
      {
        before: async (home) => {
          await seed(home, async (s) => void (await s.space("Photosynthesis", {})));
        },
      },
    );
  },
);

test("Remove icon gives the Space no icon again, and the dialog shows nothing chosen then", async () => {
  await withModel(
    async ({ win, home }) => {
      await win.getByRole("button", { name: "More for Astronomy" }).click();
      await win.getByRole("menuitem", { name: "Icon and colour" }).click();
      const style = win.getByRole("dialog", { name: "Icon and colour" });
      await expect(style.getByRole("button", { name: "Remove icon" })).toBeDisabled();
      await style.getByRole("textbox", { name: "Search icons" }).fill("telescope");
      await style.getByRole("radio", { name: "Telescope", exact: true }).click();
      await expect(win.locator('aside [data-space="Astronomy"] [data-tile]')).toHaveAttribute("data-icon", "telescope");
      await style.getByRole("button", { name: "Remove icon" }).click();
      await expect(win.locator('aside [data-space="Astronomy"] [data-tile]')).toHaveAttribute("data-icon", "none");
      await expect(style.locator('[role="radio"][aria-checked="true"][data-icon-choice]')).toHaveCount(0);
      expect(
        (await events(home)).filter((e) => e.kind === "space.set").map((e) => (e["set"] as { icon?: string }).icon),
      ).toEqual(["telescope", "none"]);
    },
    {
      before: async (home) => {
        await seed(home, async (s) => void (await s.space("Astronomy", { Stars: ["Fusion"] })));
      },
    },
  );
});

test(
  "an area opened later can make an " +
    "idea of one opened earlier build " +
    "on its new idea " +
    "(a backlink), and " +
    "the graph links across the areas",
  async () => {
    await withModel(async ({ win, home, claude }) => {
      await draftPhotosynthesis(win);
      // The Calvin cycle is opened first.
      await win
        .locator('[data-area]:has(h3:text-is("Calvin cycle"))')
        .getByRole("button", { name: "Open area" })
        .click();
      await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText(
        "3 ideas",
        { timeout: 15_000 },
      );

      // Then Light reactions, whose reply says that "Reduction phase" cannot be learned without "ATP synthase" (and
      // adds a bad one, which is left out).
      const idea = (title: string, buildsOn: string[]) => ({
        title,
        kind: "concept",
        afterThis: "Say it.",
        sampleQuestion: "Why?",
        keyPoints: ["a point", "another point"],
        buildsOn,
      });
      const light = JSON.stringify({
        ideas: [
          idea("Photosystem II", []),
          idea("Electron transport", ["Photosystem II"]),
          idea("Proton gradient", ["Electron transport"]),
          idea("ATP synthase", ["Proton gradient"]),
        ],
        backlinks: [
          { from: "Reduction phase", to: "ATP synthase" },
          { from: "Reduction phase", to: "Carbon fixation" },
          { from: "Nobody", to: "ATP synthase" },
        ],
      });
      const config = await claude.config();
      await claude.configure({
        ...config,
        replies: [{ when: 'Area to open: "Light reactions"', reply: [light] }, ...(config.replies ?? [])],
      });
      const before = (await events(home)).filter((e) => e.kind === "buildsOn.set").length;
      await win
        .locator('[data-area]:has(h3:text-is("Light reactions"))')
        .getByRole("button", { name: "Open area" })
        .click();
      await expect(win.locator('[data-area]:has(h3:text-is("Light reactions"))').getByTestId("area-status")).toHaveText(
        "4 ideas",
        { timeout: 15_000 },
      );
      // Three links inside Light reactions and one across: the backlink, and only it.
      expect((await events(home)).filter((e) => e.kind === "buildsOn.set").length - before).toBe(4);

      await openGraph(win);
      await expect(win.locator('[data-link="builds"]')).toHaveCount(2 + 3 + 1);
      await win.getByRole("button", { name: "Reduction phase" }).click();
      await expect(win.getByRole("region", { name: "Builds on" })).toContainText("ATP synthase");
      await expect(win.getByRole("region", { name: "Builds on" })).toContainText("Carbon fixation");
      await expect(win.getByTestId("inspector-area")).toHaveText("Calvin cycle");
    });
  },
);

test("an area of ten ideas opens as one area with all ten, while an ordinary area opens as before", async () => {
  await withModel(async ({ win, home }) => {
    await draftPhotosynthesis(win);
    const titles = (...expected: string[]) => expect(win.locator("[data-area] h3")).toHaveText(expected);
    await titles(...["Light reactions", "Calvin cycle", "Chloroplast structure", "Limiting factors"]);

    // An ordinary area still opens as itself.
    await win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByRole("button", { name: "Open area" }).click();
    await expect(win.locator('[data-area]:has(h3:text-is("Calvin cycle"))').getByTestId("area-status")).toHaveText(
      "3 ideas",
      { timeout: 15_000 },
    );

    // The one whose reply holds ten ideas keeps all ten and stays one area.
    await win
      .locator('[data-area]:has(h3:text-is("Chloroplast structure"))')
      .getByRole("button", { name: "Open area" })
      .click();
    await expect(
      win.locator('[data-area]:has(h3:text-is("Chloroplast structure"))').getByTestId("area-status"),
    ).toHaveText("10 ideas", { timeout: 15_000 });
    await titles(...["Light reactions", "Calvin cycle", "Chloroplast structure", "Limiting factors"]);

    const written = await events(home);
    expect(written.some((e) => e.kind === "area.split")).toBe(false);
    const created = written.filter((e) => e.kind === "idea.create").slice(-10);
    expect(created).toHaveLength(10);
    expect(created.every((e) => typeof e["sampleQuestion"] === "string" && e["sampleQuestion"] !== "")).toBe(true);
  });
});

test(
  "the big picture is written " +
    "once, as part of making a " +
    "Space, and read again from " +
    "the Space's page by keyboard",
  async () => {
    await withModel(async ({ win, home }) => {
      await draftPhotosynthesis(win);
      const overview = async () => (await spacesEvents(home)).flat().filter((e) => e.kind === "overview.set");
      await expect.poll(async () => (await overview()).length, { timeout: 15_000 }).toBe(1);
      const [written] = await overview();
      expect(written?.by).toEqual({ provider: "claude-code", model: "sonnet" });
      expect(await win.getByRole("alert").count()).toBe(0);

      // Once written, the page offers it beside its subtitle; it opens in a dialog drawn like the sitting's card, and
      // Escape closes it.
      const link = win.getByTestId("big-picture-link");
      await expect(link).toBeVisible({ timeout: 10_000 });
      await link.focus();
      await win.keyboard.press("Enter");
      const read = win.getByRole("dialog", { name: "The big picture" });
      await expect(read).toBeVisible();
      await expect(read.getByTestId("big-picture")).toContainText("Plants turn light into food, and part 1 of the map");
      await shot(win, "space-big-picture");
      await win.keyboard.press("Escape");
      await expect(read).toBeHidden();
      await expect(link).toBeFocused();
    });
  },
);

test(
  "an idea the size " +
    "test refuses " +
    "is redrafted once before " +
    "anything is written: the area " +
    "opens with the corrected idea",
  async () => {
    await withModel(async ({ win, home }) => {
      await draftPhotosynthesis(win);
      await win
        .locator('[data-area]:has(h3:text-is("Limiting factors"))')
        .getByRole("button", { name: "Open area" })
        .click();
      await expect(
        win.locator('[data-area]:has(h3:text-is("Limiting factors"))').getByTestId("area-status"),
      ).toHaveText("3 ideas", { timeout: 15_000 });
      expect((await events(home)).filter((e) => e.kind === "idea.create").map((e) => e["title"])).toEqual([
        "Light intensity",
        "Carbon dioxide level",
        "Temperature",
      ]);
    });
  },
);
