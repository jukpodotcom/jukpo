/**
 * Archiving a Space, the window's part: the Undo toast and its time, the sidebar's Archived entry and the Archive page,
 * Unarchive, and Delete forever erasing it on disk. What archiving and erasing write, across restarts and devices, is
 * the core's (src/core/workspace/workspace.test.ts, src/core/record/erase.test.ts).
 */
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { newSpace, space, spaceRows, windowUp } from "../support/ui";

const spacesOnDisk = async (home: string) =>
  (await readdir(join(home, "record", "spaces")).catch(() => [] as string[])).sort();
const erasedOnDisk = async (home: string) =>
  (await readdir(join(home, "record", "erased")).catch(() => [] as string[])).sort();
/** The foot's Archive button, named with its count: "Archived (2)". */
const archivedEntry = (win: Page) => win.locator("aside").getByRole("button", { name: /^Archived \(\d+\)$/ });
const archivedCount = (win: Page, n: number) => expect(archivedEntry(win)).toHaveAccessibleName(`Archived (${n})`);
const openArchive = async (win: Page) => {
  await archivedEntry(win).click();
  await expect(win.getByTestId("archive-page")).toBeVisible();
};
const archiveFromSidebar = async (win: Page, name: string) => {
  await space(win, name).click({ button: "right" });
  await win.getByRole("menuitem", { name: "Archive" }).click();
};

test(
  "archive then Undo (the button, " +
    "then Ctrl+Z) gives " +
    "the Space back " +
    "as it was, with nothing written; " +
    "the foot counts nothing archived",
  async () => {
    const { app, close, home } = await launch();
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await newSpace(win, "Chemistry");
      await archivedCount(win, 0);
      await archiveFromSidebar(win, "Chemistry");
      const toast = win.getByTestId("undo-toast");
      await expect(toast).toContainText("“Chemistry” archived");
      await expect(toast).toContainText("under Archived at the foot of the sidebar");
      await expect(space(win, "Chemistry")).toHaveCount(0);
      await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
      await toast.getByRole("button", { name: /Undo/ }).click();
      await expect(toast).toHaveCount(0);
      await expect(space(win, "Chemistry")).toBeVisible();

      await archiveFromSidebar(win, "Chemistry");
      await expect(toast).toBeVisible();
      await win.keyboard.press("ControlOrMeta+z");
      await expect(toast).toHaveCount(0);
      await expect(space(win, "Chemistry")).toBeVisible();
      await archivedCount(win, 0);
      expect(await erasedOnDisk(home)).toEqual([]);
    } finally {
      await close();
    }
  },
);

test(
  "the toast's time runs out, the foot counts " +
    "it, the Archive lists it and Unarchive brings " +
    "it back; Delete forever " +
    "warns what it reaches, " +
    "then the Space's folder is gone on disk",
  async () => {
    const { app, close, home } = await launch({
      before: (home) => writeFile(join(home, "rules.json"), '{"undoSeconds": 1}\n'),
    });
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      await newSpace(win, "Chemistry");
      await newSpace(win, "Biology");
      const before = await spacesOnDisk(home);
      expect(before).toHaveLength(2);
      await archiveFromSidebar(win, "Chemistry");
      await expect(win.getByTestId("undo-toast")).toBeVisible();
      await expect(win.getByTestId("undo-toast")).toHaveCount(0, { timeout: 5_000 });
      await archivedCount(win, 1);
      await expect(win.locator("aside").getByTestId("archived-count")).toHaveText("1");
      // Out of Home too.
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await expect(win.getByRole("main").getByText("Chemistry")).toHaveCount(0);
      await openArchive(win);
      const row = win.locator('[data-archived="Chemistry"]');
      await expect(row).toContainText("Archived today");
      await row.getByRole("button", { name: "Unarchive" }).click();
      await expect(row).toHaveCount(0);
      await expect(space(win, "Chemistry")).toBeVisible();
      await archivedCount(win, 0);
      await expect(win.getByText("Nothing is archived")).toBeVisible();

      await archiveFromSidebar(win, "Chemistry");
      await win.getByTestId("undo-toast").getByRole("button", { name: "Close" }).click();
      await openArchive(win);
      await expect(win.getByText(/outside Jukpo's reach/).first()).toBeVisible();
      await row.getByRole("button", { name: "Delete forever" }).click();
      const dialog = win.getByRole("dialog", { name: "Delete this Space forever?" });
      await expect(dialog).toContainText("Chemistry");
      await expect(dialog).toContainText(
        "erased from this device now, and from your other devices when they next sync",
      );
      await expect(dialog).toContainText("This also removes its activity from your history.");
      await expect(dialog).toContainText("outside Jukpo's reach");
      await dialog.getByRole("button", { name: "Delete forever" }).click();
      await expect(row).toHaveCount(0);
      await expect(win.getByText("Nothing is archived")).toBeVisible();
      await archivedCount(win, 0);
      await expect.poll(() => spaceRows(win)).toEqual(["Biology"]);
      const after = await spacesOnDisk(home);
      expect(after).toHaveLength(1);
      const gone = before.find((id) => !after.includes(id))!;
      expect(await erasedOnDisk(home)).toEqual([`${gone}.json`]);
    } finally {
      await close();
    }
  },
);

test(
  "the foot: Archive, " +
    "Usage and Settings " +
    "as icon buttons under a hairline, " +
    "current while their page is open, " +
    "and stacked on the folded rail",
  async () => {
    const { app, close } = await launch();
    try {
      const win = await app.firstWindow();
      await windowUp(win);
      const foot = win.locator("aside").getByTestId("sidebar-foot");
      await expect(foot.getByRole("button")).toHaveText(["", "", ""]);
      await expect(foot.getByRole("button", { name: "Usage" })).toBeVisible();
      await expect(foot.getByRole("button", { name: "Archived (0)" })).toBeVisible();
      await expect(foot.getByTestId("archived-count")).toHaveCount(0);
      // An empty Archive still opens, and says so.
      await foot.getByRole("button", { name: "Archived (0)" }).click();
      await expect(win.getByText("Nothing is archived")).toBeVisible();
      await expect(foot.getByRole("button", { name: "Archived (0)" })).toHaveAttribute("aria-current", "page");
      await foot.getByRole("button", { name: "Settings" }).click();
      await expect(foot.getByRole("button", { name: "Settings" })).toHaveAttribute("aria-current", "page");
      await expect(foot.getByRole("button", { name: "Archived (0)" })).not.toHaveAttribute("aria-current", "page");
      // The keyboard reaches each, in order.
      await foot.getByRole("button", { name: "Archived (0)" }).focus();
      await win.keyboard.press("Tab");
      await expect(foot.getByRole("button", { name: "Usage" })).toBeFocused();
      await win.keyboard.press("Tab");
      await expect(foot.getByRole("button", { name: "Settings" })).toBeFocused();
      // Folded: the rail keeps them, one above the other.
      await win.getByRole("button", { name: "Collapse the sidebar" }).click();
      const rail = win.getByRole("navigation", { name: "Quick actions" });
      await rail.getByRole("button", { name: "Archived (0)" }).click();
      await expect(win.getByTestId("archive-page")).toBeVisible();
      await expect(rail.getByRole("button", { name: "Settings" })).toBeVisible();
      await expect(rail.getByRole("button", { name: "Usage" })).toBeVisible();
    } finally {
      await close();
    }
  },
);
