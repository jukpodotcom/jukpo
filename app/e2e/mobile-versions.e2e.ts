import { chromium, expect, type Page } from "@playwright/test";
import { setUpServerAdmin, type Member } from "./members";
import { createSpaceWithPage, joinOnPhone, openPageOnPhone, openPhone, shareOnPhone } from "./mobile-members";
import { startMobileBundleServer } from "./mobile-server";
import { test } from "./real-server";

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "owner-pass-123" };
const rae: Member = { username: "rae", displayName: "Rae Okafor", password: "reader-pass-123" };

const planBody = ["Shared plan for the week.", "Ship the comments feature by Friday."].join("\n");

async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
}

async function openHistory(page: Page) {
  await page.getByRole("button", { name: "Version history" }).click();
  const history = page.getByRole("dialog", { name: "Version history" });
  await expect(history.getByText(/Loading/)).toHaveCount(0);
  return history;
}

/** Each touch target in `scope` the size a finger can hit. */
async function expectTouchTargets(page: Page, names: readonly string[]): Promise<void> {
  for (const name of names) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
}

test.describe("Mobile Page Version history", () => {
  test.describe.configure({ timeout: 240_000 });

  test("an Owner restores a Version and undoes it on a phone, and a Reader only inspects", async ({ startServer }) => {
    const server = await startServer();
    const admin = await setUpServerAdmin(server);
    const bundle = await startMobileBundleServer();
    const browser = await chromium.launch();
    try {
      const owner = await openPhone(browser, bundle.origin);
      const reader = await openPhone(browser, bundle.origin);
      try {
        await joinOnPhone(owner.page, await admin.invite(), ada);
        await joinOnPhone(reader.page, await admin.invite(), rae);
        await createSpaceWithPage(owner.page, "Studio", "Plan", planBody);
        await shareOnPhone(owner.page, "rae", "reader");
        await owner.page.getByRole("button", { name: "Plan", exact: true }).click();
        await expect(owner.page.getByLabel("Page title")).toHaveValue("Plan");

        // Leaving the Page after writing it saved a Version as it closed; an edit since gives Save version more.
        const body = owner.page.getByLabel("Page body");
        await body.press("ControlOrMeta+End");
        await owner.page.keyboard.type("\nPack the snacks.");
        let history = await openHistory(owner.page);
        const rows = history.getByRole("list", { name: "Versions" }).getByRole("button");
        const before = await rows.count();
        await history.getByRole("button", { name: "Save version" }).click();
        await expect(rows).toHaveCount(before + 1);
        await expect(rows.first()).toContainText("Ada Lovelace");
        await expectTouchTargets(owner.page, ["Close version history", "Save version"]);
        await expectNoOverflow(owner.page);
        const listOverflow = await history
          .getByRole("list", { name: "Versions" })
          .evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(listOverflow).toBeLessThanOrEqual(1);
        await history.getByRole("button", { name: "Close version history" }).click();
        await expect(history).toBeHidden();

        await body.press("ControlOrMeta+End");
        await owner.page.keyboard.type("\nBook the venue.");
        await expect(body).toContainText("Book the venue.");

        history = await openHistory(owner.page);
        await rows.first().click();
        const changes = history.getByRole("region", { name: "Page changes" });
        await expect(changes.locator("ins")).toHaveText("Book the venue.");
        await expectTouchTargets(owner.page, ["Versions", "Restore this version"]);
        await expectNoOverflow(owner.page);
        const diffOverflow = await history.locator(".diff-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(diffOverflow).toBeLessThanOrEqual(1);
        await history.getByRole("button", { name: "Versions" }).click();
        await expect(rows).toHaveCount(before + 1);
        await rows.first().click();
        await history.getByRole("button", { name: "Restore this version" }).click();
        await expect(history).toBeHidden();

        const toast = owner.page.getByRole("status").filter({ hasText: "Version restored" });
        await expect(toast).toBeVisible();
        await expect(body).not.toContainText("Book the venue.");
        await expect(body).toContainText("Pack the snacks.");
        await toast.getByRole("button", { name: "Undo" }).click();
        await expect(toast).toBeHidden();
        await expect(body).toContainText("Book the venue.");

        // The Reader sees every Version and what changed, with nothing to save or restore.
        await openPageOnPhone(reader.page, "Studio", "Plan");
        await expect(reader.page.getByLabel("Page body")).toContainText("Book the venue.");
        const readerHistory = await openHistory(reader.page);
        const readerRows = readerHistory.getByRole("list", { name: "Versions" }).getByRole("button");
        // Newest first: the Page before the undo, before the restore, then the one the Owner saved.
        await expect(readerRows).toHaveCount(before + 3);
        await expect(readerHistory.getByRole("button", { name: "Save version" })).toHaveCount(0);
        await readerRows.nth(2).click();
        await expect(readerHistory.getByRole("region", { name: "Page changes" }).locator("ins")).toHaveText(
          "Book the venue.",
        );
        await expect(readerHistory.getByRole("button", { name: "Restore this version" })).toHaveCount(0);
        await expectNoOverflow(reader.page);

        await server.stop();
        const notice =
          "Not connected to Studio House — showing versions saved on this device. " +
          "Full history will sync when reconnected.";
        await expect(readerHistory.getByText(notice)).toBeVisible({ timeout: 15_000 });
        await expectNoOverflow(reader.page);
        await readerHistory.getByRole("button", { name: "Versions", exact: true }).click();
        await expect(readerHistory.getByText(notice)).toBeVisible();
        await expectNoOverflow(reader.page);

        expect(owner.errors).toEqual([]);
        expect(reader.errors).toEqual([]);
      } finally {
        await Promise.all([owner.context.close(), reader.context.close()]);
      }
    } finally {
      await browser.close();
      await bundle.stop();
    }
  });
});
