/**
 * Splits, the window's part: an idea of five key points shows its offer and, on "Look at it" and yes, becomes two ideas
 * whose levels show at once; an area and a Space are split from their menus, and a Space's new Spaces go in a folder
 * named for it. What is offered, the plans, Cancel, "Not now" and what a split writes are the core's
 * (src/core/spaces/splits.test.ts, src/core/learning/size.test.ts). A fake `claude` answers the plans
 * (canned/splits.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { rm } from "node:fs/promises";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { expectRows, shot, space, windowUp } from "../support/ui";
import { scratchDir } from "../support/scratch";

async function withModel(before: (home: string) => Promise<void>, run: (win: Page) => Promise<void>) {
  const scratch = await scratchDir("jukpo-e2e-splits-");
  const model = await fakeSpacesModel(scratch);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => (await model.choose(h), await before(h)),
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await run(win);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

test(
  "an area split from its " +
    "menu, an idea split from its " +
    "offer, and a Space split " +
    "into a folder named for it",
  async () => {
    await withModel(
      (home) =>
        seed(home, async (s) => {
          const id = await s.space("Chemistry", {
            Bonds: ["Bonding", ...Array.from({ length: 9 }, (_, n) => `Idea ${n + 2}`)],
          });
          const handle = s.record.space(id as never);
          const idea = (await handle.state()).areas[0]!.ideas[0]!;
          for (const text of ["Point two", "Point three", "Point four", "Point five"])
            await handle.outline.addKeyPoint(idea.id, text);
          await handle.outline.set(idea.id, { opened: true });
          await s.space(
            "Physics",
            Object.fromEntries(Array.from({ length: 16 }, (_, n) => [`Area ${n + 1}`, [`Idea ${n + 1}`]])),
          );
        }),
      async (win) => {
        await win.locator('[data-recent="Chemistry"]').click();
        const offer = win.getByTestId("offer");
        await expect(offer).toHaveCount(1);
        await expect(offer).toContainText("“Bonding” has many key points");
        await shot(win, "splits-offer");

        await win.getByRole("button", { name: "Actions for Bonds" }).click();
        await win.getByRole("menuitem", { name: "Split this area…" }).click();
        await expect(win.getByTestId("proposal-part")).toHaveCount(2);
        await win.getByRole("button", { name: "Yes, do it" }).click();
        await expect(win.locator("[data-area] h3")).toHaveText(["Bonds", "Second half"]);

        await offer.getByRole("button", { name: "Look at it" }).click();
        const proposal = win.getByTestId("proposal");
        await expect(proposal.getByTestId("proposal-part").nth(1)).toContainText("Covalent bonds");
        await expect(proposal.getByTestId("proposal-level").first()).toHaveText("Learning");
        await shot(win, "splits-proposal");
        await win.getByRole("button", { name: "Yes, do it" }).click();
        await expect(win.getByTestId("splits-notice")).toBeVisible();
        await expect(offer).toHaveCount(0);
        // Bonds holds the next idea, so it is unfolded.
        const chip = (title: string) => win.locator(`[data-idea-chip][aria-label="${title}"]`);
        await expect(chip("Bonding")).toHaveAttribute("aria-description", /Learning/);
        await expect(chip("Covalent bonds")).toHaveAttribute("aria-description", /Learning/);

        await space(win, "Physics").click();
        await win.getByRole("button", { name: "Space actions" }).click();
        await win.getByRole("menuitem", { name: "Split this Space…" }).click();
        await expect(win.getByTestId("proposal-part").first()).toContainText("Organic");
        await win.getByRole("button", { name: "Yes, do it" }).click();
        await expectRows(win, ["[Physics]", "  Inorganic", "  Organic", "Chemistry"]);
      },
    );
  },
);
