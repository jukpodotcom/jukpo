/**
 * Splits: an idea of five key points is offered a split and, on yes, becomes two ideas whose levels show at once. An area
 * and a Space are never offered a split for their size; the learner splits one from its menu, and on yes an area becomes two
 * areas and a Space becomes two Spaces in a folder named for it. Nothing happens without the yes.
 * A fake `claude` answers the plans (canned/splits.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { expectRows, shot, windowUp } from "../support/ui";

async function withModel(before: (home: string) => Promise<void>, run: (win: Page) => Promise<void>) {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-splits-"));
  const model = await fakeSpacesModel(scratch, 10);
  const { app, close } = await launch({ env: model.env, before: async (h) => (await model.choose(h), await before(h)) });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await run(win);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

test("an idea with five key points is offered a split: the plan is shown first, and yes makes two ideas with their levels", async () => {
  await withModel(
    (home) =>
      seed(home, async (s) => {
        const id = await s.space("Chemistry", { Bonds: ["Bonding"] });
        const handle = s.record.space(id as never);
        const idea = (await handle.state()).areas[0]!.ideas[0]!;
        for (const text of ["Point two", "Point three", "Point four", "Point five"]) await handle.addKeyPoint(idea.id, text);
        await handle.set(idea.id, { opened: true });
      }),
    async (win) => {
      await win.locator('[data-recent="Chemistry"]').click();
      const offer = win.getByTestId("offer");
      await expect(offer).toHaveCount(1);
      await expect(offer).toContainText("“Bonding” has many key points");
      await shot(win, "splits-offer");

      await offer.getByRole("button", { name: "Look at it" }).click();
      const proposal = win.getByTestId("proposal");
      await expect(proposal.getByTestId("proposal-part")).toHaveCount(2);
      await expect(proposal.getByTestId("proposal-part").first()).toContainText("Bonding"); // the idea was made by the learner: its title stays on the first part
      await expect(proposal.getByTestId("proposal-part").nth(1)).toContainText("Covalent bonds");
      await expect(proposal.getByTestId("proposal-level").first()).toHaveText("Learning");
      await shot(win, "splits-proposal");

      // Closing it writes nothing: the idea is still one.
      await proposal.getByRole("button", { name: "Cancel" }).click();
      await expect(proposal).toHaveCount(0);
      await expect(win.getByText("Covalent bonds")).toHaveCount(0);

      await offer.getByRole("button", { name: "Look at it" }).click();
      await win.getByRole("button", { name: "Yes, do it" }).click();
      await expect(win.getByTestId("splits-notice")).toBeVisible();
      await expect(win.getByTestId("offer")).toHaveCount(0);
      await win.getByRole("button", { name: "Show the ideas of Bonds" }).click();
      const chip = (title: string) => win.locator(`[data-idea-chip][aria-label="${title}"]`);
      await expect(chip("Bonding")).toHaveAttribute("aria-description", /Learning/);
      await expect(chip("Covalent bonds")).toHaveAttribute("aria-description", /Learning/);
    },
  );
});

test("an area of ten ideas is not offered a split; \"Split this area…\" in its menu shows the plan, and yes makes two areas", async () => {
  await withModel(
    (home) =>
      seed(home, async (s) => {
        await s.space("Chemistry", { Bonds: Array.from({ length: 10 }, (_, n) => `Idea ${n + 1}`) });
      }),
    async (win) => {
      await win.locator('[data-recent="Chemistry"]').click();
      await expect(win.getByTestId("offer")).toHaveCount(0);
      await win.getByRole("button", { name: "Actions for Bonds" }).click();
      await win.getByRole("menuitem", { name: "Split this area…" }).click();
      const parts = win.getByTestId("proposal-part");
      await expect(parts).toHaveCount(2);
      await expect(parts.first()).toContainText("Bonds"); // the learner made the area: its title stays on the first part
      await win.getByRole("button", { name: "Yes, do it" }).click();
      await expect(win.locator("[data-area] h3")).toHaveText(["Bonds", "Second half"]);
    },
  );
});

test("a Space split from its menu: yes makes two Spaces in a folder named for the old one; no size ever offers it", async () => {
  await withModel(
    (home) =>
      seed(home, async (s) => {
        await s.space("Chemistry", Object.fromEntries(Array.from({ length: 16 }, (_, n) => [`Area ${n + 1}`, [`Idea ${n + 1}`]])));
      }),
    async (win) => {
      await win.locator('[data-recent="Chemistry"]').click();
      await expect(win.getByTestId("offer")).toHaveCount(0); // sixteen areas: nothing is offered for size
      await win.getByRole("button", { name: "Space actions" }).click();
      await win.getByRole("menuitem", { name: "Split this Space…" }).click();
      const parts = win.getByTestId("proposal-part");
      await expect(parts).toHaveCount(2);
      await expect(parts.first()).toContainText("Organic");
      await win.getByRole("button", { name: "Yes, do it" }).click();
      await expectRows(win, ["[Chemistry]", "  Inorganic", "  Organic"]);
    },
  );
});

test("Not now hides the offer", async () => {
  await withModel(
    (home) =>
      seed(home, async (s) => {
        const id = await s.space("Chemistry", { Bonds: ["Bonding"] });
        const handle = s.record.space(id as never);
        const idea = (await handle.state()).areas[0]!.ideas[0]!;
        for (const text of ["b", "c", "d", "e"]) await handle.addKeyPoint(idea.id, text);
      }),
    async (win) => {
      await win.locator('[data-recent="Chemistry"]').click();
      await win.getByTestId("offer").getByRole("button", { name: "Not now" }).click();
      await expect(win.getByTestId("offer")).toHaveCount(0);
    },
  );
});
