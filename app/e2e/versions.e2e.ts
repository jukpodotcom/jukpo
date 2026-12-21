import { expect, type Locator, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { createSpace, joinWithInvite, openPage, setUpServerAdmin, share, type Member } from "./members";
import { dragSelect } from "./page-comments";
import { test } from "./real-server";

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "owner-pass-123" };
const rae: Member = { username: "rae", displayName: "Rae Okafor", password: "reader-pass-123" };

const planLines = ["Shared plan for the week.", "Ship the comments feature by Friday."];

/** Writes the Page "Plan" with a `status` of Draft in the shown Space. */
async function writePlan(page: Page): Promise<void> {
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  await sidebar.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill("Plan");
  await page.getByLabel("Page title").press("Enter");
  await page.keyboard.type(planLines.join("\n"));
  await page.getByRole("button", { name: "Add property" }).click();
  await page.getByLabel("New property name").fill("status");
  await page.getByLabel("New property type").selectOption("text");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("region", { name: "Page properties" }).getByLabel("status", { exact: true }).fill("Draft");
  await expect(page.getByLabel("Page body")).toContainText(planLines[1] ?? "");
}

async function openHistory(page: Page): Promise<Locator> {
  await page.getByRole("navigation", { name: "Page path" }).getByRole("button", { name: "Version history" }).click();
  const history = page.getByRole("dialog", { name: "Version history" });
  await expect(history.getByText(/Loading/)).toHaveCount(0);
  return history;
}

const status = (page: Page) =>
  page.getByRole("region", { name: "Page properties" }).getByLabel("status", { exact: true });

test.describe("Page Version history", () => {
  test.describe.configure({ timeout: 180_000 });

  test("an Owner compares a saved Version with the Page, restores it, and undoes the restore", async ({
    startServer,
  }) => {
    const server = await startServer();
    const admin = await setUpServerAdmin(server);
    const device = await launchApp();
    try {
      const { page } = device;
      await joinWithInvite(page, await admin.invite(), ada);
      await createSpace(page, "Studio");
      await writePlan(page);

      let history = await openHistory(page);
      await expect(history.getByText("No versions yet.")).toBeVisible();
      await history.getByRole("button", { name: "Save version" }).click();
      await expect(history.getByRole("option")).toHaveCount(1);
      await expect(history.getByText("Matches the current page.")).toBeVisible();
      await expect(history.getByRole("button", { name: "Restore this version" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(history).toBeHidden();

      await page.getByLabel("Page title").fill("Plan v2");
      await status(page).fill("Final");
      await dragSelect(page, "comments");
      await page.keyboard.type("history");
      await page.getByLabel("Page body").press("ControlOrMeta+End");
      await page.keyboard.type("\nBook the venue.");
      await expect(page.getByLabel("Page body")).toContainText("Book the venue.");

      history = await openHistory(page);
      await expect(history.getByRole("option", { selected: true })).toContainText("Ada Lovelace");
      await expect(history.getByRole("option", { selected: true })).toContainText("“Plan”");
      const title = history.getByRole("region", { name: "Title changes" });
      await expect(title.locator("ins")).toHaveText(" v2");
      const properties = history.getByRole("region", { name: "Property changes" });
      await expect(properties).toContainText("status");
      await expect(properties.locator("del")).toHaveText("Draft");
      await expect(properties.locator("ins")).toHaveText("Final");
      const body = history.getByRole("region", { name: "Page changes" });
      await expect(body.locator("del")).toHaveText("comments");
      await expect(body.locator("ins").first()).toHaveText("history");
      await expect(body.locator("ins").last()).toHaveText("Book the venue.");

      await history.getByRole("button", { name: "Restore this version" }).click();
      await expect(history).toBeHidden();
      const toast = page.getByRole("status").filter({ hasText: "Version restored" });
      await expect(toast).toBeVisible();
      await expect(page.getByLabel("Page title")).toHaveValue("Plan");
      await expect(status(page)).toHaveValue("Draft");
      await expect(page.getByLabel("Page body")).toContainText("Ship the comments feature by Friday.");
      await expect(page.getByLabel("Page body")).not.toContainText("Book the venue.");

      await toast.getByRole("button", { name: "Undo" }).click();
      await expect(toast).toBeHidden();
      await expect(page.getByLabel("Page title")).toHaveValue("Plan v2");
      await expect(status(page)).toHaveValue("Final");
      await expect(page.getByLabel("Page body")).toContainText("Ship the history feature by Friday.");
      await expect(page.getByLabel("Page body")).toContainText("Book the venue.");

      // Restoring and undoing each saved the Page first, and the keyboard steps through every Version.
      history = await openHistory(page);
      const options = history.getByRole("option");
      await expect(options).toHaveCount(3);
      await expect(history.getByRole("listbox", { name: "Versions" })).toBeFocused();
      await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowDown");
      await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("End");
      await expect(options.nth(2)).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowUp");
      await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
      await history.getByRole("button", { name: "Restore this version" }).click();
      await expect(history).toBeHidden();
      await expect(page.getByLabel("Page title")).toHaveValue("Plan");

      // Cmd/Ctrl+Z also undoes the restore cleanly, and once the toast is gone it does not wipe restored text.
      await page.keyboard.press("ControlOrMeta+z");
      await expect(page.getByLabel("Page title")).toHaveValue("Plan v2");
      await expect(page.getByLabel("Page body")).toContainText("Book the venue.");
      await page.getByLabel("Page body").click();
      await page.keyboard.press("ControlOrMeta+z");
      await expect(page.getByLabel("Page body")).toContainText("Ship the history feature by Friday.");

      expect(device.errors).toEqual([]);
    } finally {
      await device.close();
    }
  });

  test("a Version saved on one Device reaches a Reader's, who can inspect it but neither save nor restore", async ({
    startServer,
  }) => {
    const server = await startServer();
    const admin = await setUpServerAdmin(server);
    const apps: LaunchedApp[] = [];
    try {
      const owner = await launchApp();
      apps.push(owner);
      const reader = await launchApp();
      apps.push(reader);
      await joinWithInvite(owner.page, await admin.invite(), ada);
      await joinWithInvite(reader.page, await admin.invite(), rae);
      await createSpace(owner.page, "Studio");
      await writePlan(owner.page);
      await share(owner.page, "rae", "reader");
      await openPage(reader.page, "Studio", "Plan");

      const readerHistory = await openHistory(reader.page);
      await expect(readerHistory.getByText("No versions yet.")).toBeVisible();

      const ownerHistory = await openHistory(owner.page);
      await ownerHistory.getByRole("button", { name: "Save version" }).click();
      await expect(ownerHistory.getByRole("option")).toHaveCount(1);
      await owner.page.keyboard.press("Escape");

      // The Reader's open history follows the Version in as it syncs, and refreshes live as the Owner edits.
      await expect(readerHistory.getByRole("option")).toHaveCount(1);
      await expect(readerHistory.getByRole("option").first()).toContainText("Ada Lovelace");
      await expect(readerHistory.getByRole("button", { name: "Save version" })).toHaveCount(0);
      await expect(readerHistory.getByRole("button", { name: "Restore this version" })).toHaveCount(0);
      await expect(readerHistory.getByText("Matches the current page.")).toBeVisible();

      await owner.page.getByLabel("Page body").press("ControlOrMeta+End");
      await owner.page.keyboard.type("\nBook the venue.");
      const body = readerHistory.getByRole("region", { name: "Page changes" });
      await expect(body.locator("ins")).toHaveText("Book the venue.");
      await expect(readerHistory.getByRole("button", { name: "Restore this version" })).toHaveCount(0);

      for (const app of apps) expect(app.errors).toEqual([]);
    } finally {
      for (const app of apps) await app.close();
    }
  });

  test("shows a connection notice in Version history when the Server is unreachable", async ({ startServer }) => {
    const server = await startServer();
    const admin = await setUpServerAdmin(server);
    const device = await launchApp();
    try {
      const { page } = device;
      await joinWithInvite(page, await admin.invite(), ada);
      await createSpace(page, "Studio");
      await writePlan(page);

      const history = await openHistory(page);
      await history.getByRole("button", { name: "Save version" }).click();
      await expect(history.getByRole("option")).toHaveCount(1);
      await expect(history.getByText(/Not connected to/)).toHaveCount(0);

      await server.stop();
      await expect(
        history.getByText(
          "Not connected to Studio House — showing versions saved on this device. " +
            "Full history will sync when reconnected.",
        ),
      ).toBeVisible({ timeout: 15_000 });
      await expect(history.getByRole("option")).toHaveCount(1);
      expect(device.errors).toEqual([]);
    } finally {
      await device.close();
    }
  });
});
