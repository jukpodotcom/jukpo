/**
 * What the objections show, both themes, into test-results/screens/obj-<nn>-<name>-<graphite|paper>.png: the inline
 * form of "Report an error" and of "This wasn't taught" on a question, the split and the join previews that Too big and
 * Too small open, and the reason shown in place when there is nothing to split or join. Like the other screens it
 * asserts only that each state was reached.
 */
import { expect, test, type Page } from "@playwright/test";
import { ring3, withModel } from "../support/objections";
import { THEMES } from "../support/screens";

/** The window in Graphite then in Paper, with the state on screen kept as it is. */
async function both(win: Page, name: string, of?: (win: Page) => ReturnType<Page["locator"]>) {
  for (const [scheme, theme] of THEMES) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.mouse.move(1, 1);
    await win.waitForTimeout(400);
    await win.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await (of
      ? of(win).screenshot({ path: `test-results/screens/obj-${name}-${theme}.png` })
      : win.screenshot({ path: `test-results/screens/obj-${name}-${theme}.png` }));
  }
}

const answered = async (win: Page) => {
  await win.getByRole("button", { name: "Practice" }).first().click();
  await win.getByText(/^Right \d$/).click();
  await expect(win.getByRole("button", { name: "Report an error" })).toBeVisible();
};

test("the report form and the not-taught form, on an answered question", async () => {
  await withModel(
    (s) => ring3(s),
    async (win) => {
      await answered(win);
      await win.getByRole("button", { name: "Report an error" }).click();
      await win.getByTestId("objection-note").fill("The key is wrong: two of the options are right.");
      await both(win, "01-report", (w) => w.getByTestId("ask"));
      await win.getByTestId("objection-cancel").click();
      await win.getByRole("button", { name: "This wasn't taught" }).click();
      await both(win, "02-not-taught", (w) => w.getByTestId("ask"));
    },
  );
});

test("Too big: the split preview", async () => {
  await withModel(
    (s) => ring3(s, { five: true }),
    async (win) => {
      await win.getByRole("button", { name: "More for this idea" }).click();
      await win.getByRole("menuitem", { name: "Too big…" }).click();
      await expect(win.getByTestId("proposal-part")).toHaveCount(2);
      await both(win, "03-too-big", (w) => w.getByRole("dialog"));
    },
  );
});

test("Too small: the join preview, and the reason when there is no neighbour", async () => {
  await withModel(
    (s) => ring3(s, { neighbour: true }),
    async (win) => {
      await win.getByRole("button", { name: "More for this idea" }).click();
      await win.getByRole("menuitem", { name: "Too small…" }).click();
      await expect(win.getByTestId("proposal-part")).toHaveCount(1);
      await both(win, "04-too-small", (w) => w.getByRole("dialog"));
    },
  );
  await withModel(
    (s) => ring3(s),
    async (win) => {
      await win.getByRole("button", { name: "More for this idea" }).click();
      await win.getByRole("menuitem", { name: "Too small…" }).click();
      await expect(win.getByTestId("idea-notice")).toBeVisible();
      await both(win, "05-no-neighbour");
    },
  );
});
