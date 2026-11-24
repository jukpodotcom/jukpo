/** Deleting a Space: the Undo toast, Recently deleted and Restore, Delete forever erasing it on disk, the 30 days, and another device's erasure. */
import { readdir, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launch } from "./launch";
import { seed } from "./seed";
import { newSpace, space, spaceRows, windowUp } from "./ui";

const DAY = 86_400_000;
const spacesOnDisk = async (home: string) => (await readdir(join(home, "record", "spaces")).catch(() => [] as string[])).sort();
const erasedOnDisk = async (home: string) => (await readdir(join(home, "record", "erased")).catch(() => [] as string[])).sort();
const recentlyDeleted = async (win: Page) => {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Recently deleted" }).click();
  await expect(win.getByRole("heading", { name: "Recently deleted" })).toBeVisible();
};
const deleteFromSidebar = async (win: Page, name: string) => {
  await space(win, name).click({ button: "right" });
  await win.getByRole("menuitem", { name: "Delete" }).click();
};
/** The window regaining the focus: what makes the app read the record again for another device's changes. */
const focusAgain = (win: Page) => win.evaluate(() => window.dispatchEvent(new Event("focus")));

test("delete then Undo (the button, then Ctrl+Z) gives the Space back as it was, with nothing written", async () => {
  const { app, close, home } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await deleteFromSidebar(win, "Chemistry");
    const toast = win.getByTestId("undo-toast");
    await expect(toast).toContainText("“Chemistry” deleted");
    await expect(toast).toContainText("Recently deleted for 30 days");
    await expect(space(win, "Chemistry")).toHaveCount(0);
    await expect(win.getByRole("heading", { name: "Home" })).toBeVisible();
    await toast.getByRole("button", { name: /Undo/ }).click();
    await expect(toast).toHaveCount(0);
    await expect(space(win, "Chemistry")).toBeVisible();

    await deleteFromSidebar(win, "Chemistry");
    await expect(toast).toBeVisible();
    await win.keyboard.press("ControlOrMeta+z");
    await expect(toast).toHaveCount(0);
    await expect(space(win, "Chemistry")).toBeVisible();
    // Nothing was written: Recently deleted is empty.
    await recentlyDeleted(win);
    await expect(win.getByText("Nothing here")).toBeVisible();
    expect(await erasedOnDisk(home)).toEqual([]);
  } finally {
    await close();
  }
});

test("delete, the toast's time runs out, Recently deleted lists it, Restore brings it back", async () => {
  const { app, close } = await launch({ before: (home) => writeFile(join(home, "rules.json"), '{"undoSeconds": 1}\n') });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await deleteFromSidebar(win, "Chemistry");
    await expect(win.getByTestId("undo-toast")).toBeVisible();
    await expect(win.getByTestId("undo-toast")).toHaveCount(0, { timeout: 5_000 });
    await recentlyDeleted(win);
    const row = win.locator('[data-trashed="Chemistry"]');
    await expect(row).toContainText("Deleted today · erased in 30 days");
    await row.getByRole("button", { name: "Restore" }).click();
    await expect(row).toHaveCount(0);
    await expect(space(win, "Chemistry")).toBeVisible();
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
    await deleteFromSidebar(win, "Chemistry");
    await win.getByTestId("undo-toast").getByRole("button", { name: "Close" }).click();
    await recentlyDeleted(win);
    await expect(win.getByText(/outside Jukpo's reach/).first()).toBeVisible();
    await expect(win.getByText(/also removes its activity from your history/).first()).toBeVisible();
    await win.locator('[data-trashed="Chemistry"]').getByRole("button", { name: "Delete forever" }).click();
    const dialog = win.getByRole("dialog", { name: "Delete this Space forever?" });
    await expect(dialog).toContainText("Chemistry");
    await expect(dialog).toContainText("erased from this device now, and from your other devices when they next sync");
    await expect(dialog).toContainText("This also removes its activity from your history.");
    await expect(dialog).toContainText("outside Jukpo's reach");
    await dialog.getByRole("button", { name: "Delete forever" }).click();
    await expect(win.locator('[data-trashed="Chemistry"]')).toHaveCount(0);
    await expect(win.getByText("Nothing here")).toBeVisible();

    const after = await spacesOnDisk(home);
    expect(after).toHaveLength(1);
    const gone = before.find((id) => !after.includes(id))!;
    expect(await erasedOnDisk(home)).toEqual([`${gone}.json`]);
    await expect.poll(() => spaceRows(win)).toEqual(["Biology"]);

    // It reopens where it was left (Recently deleted); the sidebar is what shows the Spaces.
    win = await (await reopen()).firstWindow();
    await expect.poll(() => spaceRows(win)).toEqual(["Biology"]);
    expect(await spacesOnDisk(home)).toEqual(after);
  } finally {
    await close();
  }
});

test("a Space this device has counted 30 days in Recently deleted is erased; a newer one stays, counted from when this device first saw it", async () => {
  let old = "";
  let fresh = "";
  const { app, close, home } = await launch({
    before: async (home) => {
      await seed(home, async (s) => {
        s.clock.now = Date.now() - 40 * DAY;
        old = await s.space("Old", { Basics: ["One"] });
        await s.record.trashSpace(old as never);
        s.clock.now = Date.now() - 3 * DAY;
        fresh = await s.space("Fresh", { Basics: ["One"] });
        await s.record.trashSpace(fresh as never);
      });
      // This device saw Old in the trash 31 days ago and Fresh 2 days ago, and last read the record an hour ago (a current
      // view). The quiet minutes before erasing by itself are set to none, so the test need not wait for them.
      const now = Date.now();
      await writeFile(join(home, "trash.json"), JSON.stringify({ format: 1, seen: { [old]: now - 31 * DAY, [fresh]: now - 2 * DAY }, lastRead: now - 3_600_000 }));
      await writeFile(join(home, "rules.json"), '{"trashQuietMinutes": 0}\n');
    },
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await expect.poll(() => spacesOnDisk(home)).not.toContain(old);
    await recentlyDeleted(win);
    await expect(win.locator('[data-trashed="Fresh"]')).toContainText("Deleted 2 days ago · erased in 28 days");
    await expect(win.locator('[data-trashed="Old"]')).toHaveCount(0);
    expect(await erasedOnDisk(home)).toEqual([`${old}.json`]);
    expect(await spacesOnDisk(home)).toContain(fresh);
  } finally {
    await close();
  }
});

test("with no history of reading the record on this device, nothing is erased by itself, however old its trash", async () => {
  let old = "";
  const { app, close, home } = await launch({
    before: async (home) => {
      await seed(home, async (s) => {
        s.clock.now = Date.now() - 400 * DAY;
        old = await s.space("Old", { Basics: ["One"] });
        await s.record.trashSpace(old as never);
      });
      await writeFile(join(home, "rules.json"), '{"trashQuietMinutes": 0}\n');
    },
  });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await recentlyDeleted(win);
    await expect(win.locator('[data-trashed="Old"]')).toContainText("Deleted today · erased in 30 days");
    await focusAgain(win);
    expect(await spacesOnDisk(home)).toContain(old);
  } finally {
    await close();
  }
});

test("two devices on one record: another device erases a Space; this one drops it, and what sync brings back after is dropped too", async () => {
  const { app, close, home } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    await newSpace(win, "Chemistry");
    await newSpace(win, "Biology");
    const ids = await spacesOnDisk(home);
    // The other device knows the Spaces by the record they share, and deletes Chemistry forever.
    let erased = "";
    await seed(home, async (s) => {
      s.clock.now = Date.now();
      const entry = (await s.record.spaces()).find((e) => e.title === "Chemistry")!;
      erased = entry.id;
      await s.record.trashSpace(entry.id);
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
    await recentlyDeleted(win);
    await expect(win.getByText("Nothing here")).toBeVisible();
  } finally {
    await close();
  }
});
