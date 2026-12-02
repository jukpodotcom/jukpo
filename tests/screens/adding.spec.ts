/**
 * Adding the learner's own area or idea, both themes, into test-results/screens/add-<nn>-<name>-<graphite|paper>.png:
 * the Add an area dialog, the added area opening, the Add an idea dialog (with a name the Space has refused under the
 * field), the added idea's key points arriving, a failure with Try again, and a name typed with typos saved tidied with
 * Keep (an area, then an idea). Against the fake model and a seeded Space; like the other screens it asserts only that
 * each state was reached.
 */
import { rm } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { LEAF_AREA, TYPO_IDEA } from "../support/canned/drafting";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";
import { THEMES, scaled } from "../support/screens";

/** The window in Graphite then in Paper, with the state on screen kept as it is. */
async function both(win: Page, name: string) {
  for (const [scheme, theme] of THEMES) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.mouse.move(1400, 880);
    // The theme's colours ease in: wait them out.
    await win.waitForTimeout(400);
    await win.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await win.screenshot({ path: `test-results/screens/add-${name}-${theme}.png` });
  }
}

const area = (win: Page, title: string) => win.locator(`[data-area]:has(h3:text-is("${title}"))`);

test("adding an area and an idea", async () => {
  const scratch = await scratchDir("jukpo-screens-add-");
  const model = await fakeSpacesModel(scratch, 40);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(
        h,
        async (sd) =>
          void (await sd.space("Photosynthesis", {
            "Light reactions": ["Photosystem II", "Electron transport"],
            "Calvin cycle": [],
          })),
      );
    },
  });
  try {
    const win = await app.firstWindow();
    await scaled(app, win);
    await win.locator('aside [data-space="Photosynthesis"] button').first().click();
    await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis");
    const config = await model.claude.config();

    // The dialog, filled.
    await win.getByRole("button", { name: "Add an area" }).click();
    const areaDialog = win.getByRole("dialog", { name: "Add an area" });
    await areaDialog.getByRole("textbox", { name: "Name" }).fill("Leaf structure");
    await areaDialog
      .getByRole("textbox", { name: "What it should cover (optional)" })
      .fill("Where in the leaf each stage happens.");
    await both(win, "01-area-dialog");

    // The added area opening: held mid-draft so its ideas can be seen arriving.
    await model.claude.configure({
      ...config,
      replies: [
        {
          when: 'Area to open: "Leaf structure"',
          reply: [
            '{"ideas":[{"title":"Leaf ' +
              'layers","kind":"concept","afterThis":"Describe' +
              ' the layers of a leaf.","keyPoints":["The ' +
              'epidermis"]},{"title":"Stomata' +
              '","kind":"concept","afterThis":"Explain ' +
              'what stomata do.","keyPoints":[',
          ],
          pieceDelayMs: 20,
          hang: true,
        },
        ...(config.replies ?? []),
      ],
    });
    await areaDialog.getByRole("button", { name: "Add area" }).click();
    await expect(area(win, "Leaf structure").locator("[data-arriving-idea]")).toHaveCount(2);
    await both(win, "02-area-opening");
    await area(win, "Leaf structure").getByRole("button", { name: "Stop drafting Leaf structure" }).click();

    // The idea dialog, with a name the Space has refused under the field.
    await model.claude.configure({
      ...config,
      replies: [
        {
          when: "The learner's name for the idea",
          reply: [
            '{"idea":{"kind":"concept","afterThis":"Explain ' +
              "why leaves look " +
              'green.","keyPoints":["Chlorophyll absorbs ' +
              'red and blue light","Green light is reflected',
          ],
          pieceDelayMs: 20,
          hang: true,
        },
        ...(config.replies ?? []),
      ],
    });
    const light = area(win, "Light reactions");
    await light.getByRole("button", { name: "Actions for Light reactions" }).click();
    await win.getByRole("menuitem", { name: "Add an idea…" }).click();
    const ideaDialog = win.getByRole("dialog", { name: "Add an idea" });
    await ideaDialog.getByRole("textbox", { name: "Name" }).fill("Photosystem II");
    await ideaDialog.getByRole("textbox", { name: "What it is (optional)" }).fill("Why most leaves look green.");
    await ideaDialog.getByRole("button", { name: "Add idea" }).click();
    await expect(ideaDialog.getByTestId("add-problem")).toBeVisible();
    await both(win, "03-idea-dialog-name-taken");
    await ideaDialog.getByRole("textbox", { name: "Name" }).fill("Why leaves are green");
    await both(win, "04-idea-dialog");

    // Its key points arriving.
    await ideaDialog.getByRole("button", { name: "Add idea" }).click();
    await expect(light.locator("[data-arriving-point]")).toHaveCount(2);
    await both(win, "05-idea-drafting");
    await light.getByRole("button", { name: "Stop drafting Why leaves are green" }).click();

    // A failure, with Try again.
    await model.claude.configure(config);
    await light.getByRole("button", { name: "Actions for Light reactions" }).click();
    await win.getByRole("menuitem", { name: "Add an idea…" }).click();
    await ideaDialog.getByRole("textbox", { name: "Name" }).fill("Everything about leaves");
    await ideaDialog.getByRole("button", { name: "Add idea" }).click();
    await expect(light.getByTestId("adding-error")).toBeVisible();
    await both(win, "06-idea-failed");
    await light.getByRole("button", { name: "Cancel" }).click();

    // A name typed with typos, saved tidied: the area's line, then an idea's.
    await model.claude.configure({
      ...config,
      replies: [
        {
          when: 'Area to open: "chlorophyl pigmnets"',
          reply: [JSON.stringify({ ...JSON.parse(LEAF_AREA), name: "Chlorophyll pigments" })],
        },
        ...(config.replies ?? []),
      ],
    });
    await win.getByRole("button", { name: "Add an area" }).click();
    await areaDialog.getByRole("textbox", { name: "Name" }).fill("chlorophyl pigmnets");
    await areaDialog.getByRole("button", { name: "Add area" }).click();
    await expect(area(win, "Chlorophyll pigments").getByTestId("tidied-note")).toBeVisible();
    await both(win, "07-area-tidied");
    await light.getByRole("button", { name: "Actions for Light reactions" }).click();
    await win.getByRole("menuitem", { name: "Add an idea…" }).click();
    await ideaDialog.getByRole("textbox", { name: "Name" }).fill(TYPO_IDEA.typed);
    await ideaDialog.getByRole("button", { name: "Add idea" }).click();
    await expect(light.getByTestId("tidied-note")).toBeVisible();
    await both(win, "08-idea-tidied");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});
