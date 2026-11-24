/** Archiving a Space: the Undo toast, the sidebar's Archived entry and the Archive page, Unarchive, Delete forever erasing it on disk, and another device's Delete forever. */
import { readdir, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "./launch";
import { seed } from "./seed";
import { newSpace, space, spaceRows, windowUp } from "./ui";

const DAY = 86_400_000;
const spacesOnDisk = async (home: string) => (await readdir(join(home, "record", "spaces")).catch(() => [] as string[])).sort();
const erasedOnDisk = async (home: string) => (await readdir(join(home, "record", "erased")).catch(() => [] as string[])).sort();
const archivedEntry = (win: Page) => win.getByRole("button", { name: /^Archived/ });
const openArchive = async (win: Page) => {
  await archivedEntry(win).click();
  await expect(win.getByTestId("archive-page")).toBeVisible();
};
const archiveFromSidebar = async (win: Page, name: string) => {
  await space(win, name).click({ button: "right" });
  await win.getByRole("menuitem", { name: "Archive" }).click();
};
/** The window regaining the focus: what makes the app read the record again for another device's changes. */
const focusAgain = (win: Page) => win.evaluate(() => window.dispatchEvent(new Event("focus")));

test("archive then Undo (the button, then Ctrl+Z) gives the Space back as it was, with nothing written; no Archived entry while nothing is archived", async () => {
  const { app, close, home } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await expect(archivedEntry(win)).toHaveCount(0);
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
    await expect(archivedEntry(win)).toHaveCount(0);
    expect(await erasedOnDisk(home)).toEqual([]);
  } finally {
    await close();
  }
});

test("archive, the toast's time runs out, the sidebar counts it, the Archive lists it, Unarchive brings it back", async () => {
  const { app, close } = await launch({ before: (home) => writeFile(join(home, "rules.json"), '{"undoSeconds": 1}\n') });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await newSpace(win, "Biology");
    await archiveFromSidebar(win, "Chemistry");
    await expect(win.getByTestId("undo-toast")).toBeVisible();
    await expect(win.getByTestId("undo-toast")).toHaveCount(0, { timeout: 5_000 });
    await expect(archivedEntry(win)).toContainText("1");
    // Out of Home too.
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await expect(win.getByRole("main").getByText("Chemistry")).toHaveCount(0);
    await openArchive(win);
    const row = win.locator('[data-archived="Chemistry"]');
    await expect(row).toContainText("Archived today");
    await row.getByRole("button", { name: "Unarchive" }).click();
    await expect(row).toHaveCount(0);
    await expect(space(win, "Chemistry")).toBeVisible();
    await expect(archivedEntry(win)).toHaveCount(0);
    await expect(win.getByText("Nothing is archived")).toBeVisible();
  } finally {
    await close();
  }
});

test("Delete forever warns what it reaches, then the Space's folder is gone on disk and the Space everywhere, a restart too", async () => {
  const { app, close, home, reopen } = await launch();
  try {
    let win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await newSpace(win, "Biology");
    const before = await spacesOnDisk(home);
    expect(before).toHaveLength(2);
    await archiveFromSidebar(win, "Chemistry");
    await win.getByTestId("undo-toast").getByRole("button", { name: "Close" }).click();
    await openArchive(win);
    await expect(win.getByText(/outside Jukpo's reach/).first()).toBeVisible();
    await win.locator('[data-archived="Chemistry"]').getByRole("button", { name: "Delete forever" }).click();
    const dialog = win.getByRole("dialog", { name: "Delete this Space forever?" });
    await expect(dialog).toContainText("Chemistry");
    await expect(dialog).toContainText("erased from this device now, and from your other devices when they next sync");
    await expect(dialog).toContainText("This also removes its activity from your history.");
    await expect(dialog).toContainText("outside Jukpo's reach");
    await dialog.getByRole("button", { name: "Delete forever" }).click();
    await expect(win.locator('[data-archived="Chemistry"]')).toHaveCount(0);
    await expect(win.getByText("Nothing is archived")).toBeVisible();
    await expect(archivedEntry(win)).toHaveCount(0);

    const after = await spacesOnDisk(home);
    expect(after).toHaveLength(1);
    const gone = before.find((id) => !after.includes(id))!;
    expect(await erasedOnDisk(home)).toEqual([`${gone}.json`]);
    await expect.poll(() => spaceRows(win)).toEqual(["Biology"]);

    // It reopens where it was left (the Archive); the sidebar is what shows the Spaces.
    win = await (await reopen()).firstWindow();
    await expect.poll(() => spaceRows(win)).toEqual(["Biology"]);
    expect(await spacesOnDisk(home)).toEqual(after);
  } finally {
    await close();
  }
});

test("a Space archived long ago stays in the Archive, whole: nothing is erased but by Delete forever", async () => {
  let old = "";
  const { app, close, home } = await launch({
    before: (home) =>
      seed(home, async (s) => {
        s.clock.now = Date.now() - 400 * DAY;
        old = await s.space("Old", { Basics: ["One"] });
        s.clock.now = Date.now() - 365 * DAY;
        await s.record.archiveSpace(old as never);
      }),
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await openArchive(win);
    await expect(win.locator('[data-archived="Old"]')).toContainText("Archived 365 days ago");
    await focusAgain(win);
    expect(await spacesOnDisk(home)).toContain(old);
    expect(await erasedOnDisk(home)).toEqual([]);
  } finally {
    await close();
  }
});

test("two devices on one record: another device deletes a Space forever; this one drops it, and what sync brings back after is dropped too", async () => {
  const { app, close, home } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await newSpace(win, "Biology");
    const ids = await spacesOnDisk(home);
    // The other device knows the Spaces by the record they share; it archives Chemistry and deletes it forever.
    let erased = "";
    await seed(home, async (s) => {
      s.clock.now = Date.now();
      const entry = (await s.record.spaces()).find((e) => e.title === "Chemistry")!;
      erased = entry.id;
      await s.record.archiveSpace(entry.id);
      await s.record.eraseSpace(entry.id);
    });
    expect(ids).toContain(erased);
    await focusAgain(win);
    await expect(space(win, "Chemistry")).toHaveCount(0);
    await expect(space(win, "Biology")).toBeVisible();

    // A sync tool brings back a log a third device wrote there before it knew: it is erased, not kept.
    const late = join(home, "record", "spaces", erased, "log", "d_000000000009");
    await mkdir(late, { recursive: true });
    await writeFile(join(late, "2026-11.jsonl"), '{"not":"read"}\n');
    await focusAgain(win);
    await expect.poll(() => spacesOnDisk(home)).not.toContain(erased);
    await expect(archivedEntry(win)).toHaveCount(0);
  } finally {
    await close();
  }
});
