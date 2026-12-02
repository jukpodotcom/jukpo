/**
 * Adding the learner's own area or idea to a Space, the window's part, against the fake `claude` (fakes.ts,
 * canned/drafting.ts): an added area is opened at once and a tidied name can be kept as typed; an added idea's key
 * points stream and it lands as a New idea; and all of it by keyboard alone, with where the focus lands. What is
 * written, Stop, failures and Try again are the core's (src/core/spaces/adding.test.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { rm } from "node:fs/promises";
import { IDEA_MARKER } from "../../src/core/drafting";
import { ADDED_IDEA, LEAF_AREA, TYPO_AREA } from "../support/canned/drafting";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed, spacesEvents, type Written } from "../support/seed";
import { scratchDir } from "../support/scratch";
import { focusedName, patiently, shot, tabTo, windowUp } from "../support/ui";

/** Every event of the Space called `title`, in the order of events. */
async function events(home: string, title: string): Promise<Written[]> {
  const mine =
    (await spacesEvents(home)).find((space) => space.some((e) => e.kind === "space.create" && e.title === title)) ?? [];
  // The big picture is written a moment after the page opens; a count of what was written would race it, so it is left
  // out.
  return mine.filter((e) => e.kind !== "overview.set");
}

type Model = Awaited<ReturnType<typeof fakeSpacesModel>>;

/**
 * A test that looks at a draft under way holds its reply open (`holdUntil`) and lets it go (`release`): no timing is
 * relied on.
 */
async function withSpace(run: (ctx: { win: Page; home: string; model: Model }) => Promise<void>) {
  const scratch = await scratchDir("jukpo-e2e-add-");
  const model = await fakeSpacesModel(scratch);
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
const focused = (win: Page, name: string) =>
  expect.poll(() => focusedName(win), { timeout: patiently(10_000) }).toBe(name);

test.setTimeout(60_000);

test(
  "Add an area and Add an idea: the area opens " +
    "at once under its tidied name and Keep " +
    "puts the learner's back; the idea's key " +
    "points stream and it " +
    "lands last as a New idea",
  async () => {
    await withSpace(async ({ win, model }) => {
      await win.getByRole("button", { name: "Add an area" }).click();
      const dialog = addDialog(win, "Add an area");
      await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
      await expect(dialog.getByRole("button", { name: "Add area" })).toBeDisabled();
      // A name the Space has is refused under the field, and the dialog stays.
      await dialog.getByRole("textbox", { name: "Name" }).fill("light reactions");
      await dialog.getByRole("button", { name: "Add area" }).click();
      await expect(dialog.getByTestId("add-problem")).toHaveText(
        "This Space already has an area called “Light reactions”.",
      );
      await dialog.getByRole("textbox", { name: "Name" }).fill(TYPO_AREA.typed);
      await dialog
        .getByRole("textbox", { name: "What it should cover (optional)" })
        .fill("Where in the leaf it all happens.");
      await shot(win, "add-area-dialog");
      await dialog.getByRole("button", { name: "Add area" }).click();
      await expect(dialog).toHaveCount(0);

      // Opened as Open would, under the tidied name, which says so.
      const leaf = area(win, TYPO_AREA.tidied);
      await expect(leaf.getByTestId("area-status")).toHaveText("2 ideas", { timeout: patiently(15_000) });
      await expect(leaf.locator("[data-idea-chip]")).toHaveText([/Leaf layers/, /Stomata/]);
      await expect(leaf.getByTestId("tidied-note")).toContainText(`Saved as “${TYPO_AREA.tidied}”`);
      await shot(win, "add-area-tidied");
      await leaf.getByRole("button", { name: `Keep “${TYPO_AREA.typed}”` }).click();
      await expect(area(win, TYPO_AREA.typed).locator("[data-idea-chip]")).toHaveCount(2);
      await expect(win.getByTestId("tidied-note")).toHaveCount(0);

      // The idea's reply streams its first key point, then is held until the test has seen the draft under way.
      const config = await model.claude.config();
      const half = ADDED_IDEA.indexOf("Green light");
      await model.claude.configure({
        ...config,
        replies: [
          { when: IDEA_MARKER, reply: [ADDED_IDEA.slice(0, half), ADDED_IDEA.slice(half)], holdUntil: "idea" },
          ...(config.replies ?? []),
        ],
      });
      const light = area(win, "Light reactions");
      await light.getByRole("button", { name: "Actions for Light reactions" }).click();
      await win.getByRole("menuitem", { name: "Add an idea…" }).click();
      const ideaDialog = addDialog(win, "Add an idea");
      await expect(ideaDialog.getByRole("textbox", { name: "Name" })).toBeFocused();
      await ideaDialog.getByRole("textbox", { name: "Name" }).fill("Why leaves are green");
      await ideaDialog.getByRole("textbox", { name: "What it is (optional)" }).fill("The colour of chlorophyll.");
      await shot(win, "add-idea-dialog");
      await ideaDialog.getByRole("button", { name: "Add idea" }).click();

      await expect(light.getByTestId("adding-status")).toHaveText("Drafting the key points of “Why leaves are green”…");
      await expect(light.locator("[data-arriving-point]").first()).toBeVisible({ timeout: patiently(10_000) });
      await shot(win, "add-idea-drafting");
      await model.claude.release("idea");
      await expect(light.locator("[data-idea-chip]")).toHaveText([/Photosystem II/, /Why leaves are green/], {
        timeout: patiently(10_000),
      });
      await expect(light.getByRole("button", { name: "Why leaves are green", exact: true })).toHaveAttribute(
        "aria-description",
        /^New/,
      );
      await expect(light.locator("[data-adding-idea]")).toHaveCount(0);
    });
  },
);

test(
  "keyboard only: Add an area " +
    "and Add an idea, Enter to " +
    "add, Escape to cancel, and " +
    "the focus on what was added",
  async () => {
    await withSpace(async ({ win, home, model }) => {
      const key = (k: string) => win.keyboard.press(k);
      // Both drafts are held open until the test has seen the focus on their Stop, then let go.
      const config = await model.claude.config();
      await model.claude.configure({
        ...config,
        replies: [
          { when: 'Area to open: "Leaf structure"', reply: [LEAF_AREA], holdUntil: "area" },
          { when: IDEA_MARKER, reply: [ADDED_IDEA], holdUntil: "idea" },
          ...(config.replies ?? []),
        ],
      });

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
      await expect(area(win, "Leaf structure").getByTestId("area-status")).toHaveText("2 ideas", {
        timeout: patiently(15_000),
      });
      await focused(win, "Leaf layers");

      // The area's menu by keyboard: Add an idea…, a name, Enter; the focus is on its Stop, then on the new idea.
      await tabTo(win, "Actions for Light reactions");
      await key("Enter");
      await expect(win.getByRole("menuitem", { name: "Add an idea…" })).toBeFocused();
      // The focus goes to the name field and stays: a closing menu that took it back to its button for a moment would
      // lose a key typed then.
      await win.evaluate(() => {
        const left: string[] = ((window as unknown as { leftName: string[] }).leftName = []);
        document.addEventListener(
          "focusout",
          (e) =>
            (e.target as HTMLElement).getAttribute("aria-label") === "Name" &&
            left.push((e.relatedTarget as HTMLElement | null)?.getAttribute("aria-label") ?? "nothing"),
          true,
        );
      });
      await key("Enter");
      await focused(win, "Name");
      await win.keyboard.type("Why leaves are green");
      expect(await win.evaluate(() => (window as unknown as { leftName: string[] }).leftName)).toEqual([]);
      await key("Enter");
      await focused(win, "Stop drafting Why leaves are green");
      await model.claude.release("idea");
      await focused(win, "Why leaves are green");
      await expect(area(win, "Light reactions").locator("[data-idea-chip]")).toHaveText([
        /Photosystem II/,
        /Why leaves are green/,
      ]);
    });
  },
);
