import { readFile } from "node:fs/promises";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { setUpServerAdmin, type Member, type ServerAdmin } from "./members";
import {
  createSpaceWithPage,
  joinOnPhone,
  openPageOnPhone,
  openPhone,
  setRoleOnPhone,
  shareOnPhone,
  spaceOptionOnPhone,
  type Phone,
} from "./mobile-members";
import { startMobileBundleServer, type MobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "owner-pass-123" };
const sam: Member = { username: "sam", displayName: "Sam Rivera", password: "member-pass-123" };
const leaseAndADayMs = 8 * 24 * 60 * 60 * 1000;

type Phones = { admin: ServerAdmin; owner: Phone; member: Phone };

/** Ada and Sam, each on their own phone, with Ada owning a Space "Studio" holding the Page "Plan". */
async function twoPhones(server: RunningServer, browser: Browser, bundle: MobileBundleServer): Promise<Phones> {
  const admin = await setUpServerAdmin(server);
  const owner = await openPhone(browser, bundle.origin);
  const member = await openPhone(browser, bundle.origin);
  await joinOnPhone(owner.page, await admin.invite(), ada);
  await joinOnPhone(member.page, await admin.invite(), sam);
  await createSpaceWithPage(owner.page, "Studio", "Plan", "Shared plan for the week.");
  return { admin, owner, member };
}

async function expectEditing(page: Page, editing: boolean): Promise<void> {
  const body = page.getByRole("textbox", { name: "Page body" });
  if (editing) {
    await expect(page.getByLabel("Page title")).toBeEditable();
    await expect(body).toHaveAttribute("contenteditable", "true");
    await expect(page.getByRole("button", { name: "Change page icon" })).toBeVisible();
    return;
  }
  await expect(page.getByLabel("Page title")).not.toBeEditable();
  await expect(body).toHaveAttribute("contenteditable", "false");
  await expect(page.getByRole("button", { name: "Change page icon" })).toBeHidden();
}

async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
}

/** Runs `body` with a mobile bundle server and a browser, closing both however it ends. */
async function withPhones(body: (browser: Browser, bundle: MobileBundleServer) => Promise<void>): Promise<void> {
  const bundle = await startMobileBundleServer();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    await body(browser, bundle);
  } finally {
    await browser?.close();
    await bundle.stop();
  }
}

test.describe("Mobile sharing, roles, and edge states", () => {
  test.describe.configure({ timeout: 240_000 });

  test("shares a Space from a phone and switches a Member live between Editor, Reader, and removed", async ({
    startServer,
  }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const { owner, member } = await twoPhones(server, browser, bundle);
      await shareOnPhone(owner.page, "sam", "editor");

      // Sam sees the Space live and edits its Page.
      await openPageOnPhone(member.page, "Studio", "Plan");
      await expectEditing(member.page, true);

      // Every Member sees the member list with roles (M11); only the Owner can change it.
      await member.page.getByRole("button", { name: "Back to Studio" }).click();
      await spaceOptionOnPhone(member.page, "Members…");
      const members = member.page.getByRole("dialog", { name: "Members" });
      const roster = members.getByRole("list", { name: "Members" });
      await expect(roster.getByRole("listitem")).toHaveCount(2);
      await expect(roster.getByRole("listitem").first()).toContainText("Owner");
      await expect(roster.getByRole("listitem").nth(1)).toContainText("You");
      await expect(roster.getByRole("listitem").nth(1)).toContainText("Editor");
      await expect(members.getByRole("combobox")).toHaveCount(0);
      await expectNoOverflow(member.page);
      await members.getByRole("button", { name: "Close" }).click();
      await expect(members).toBeHidden();

      // Demoted to Reader while the Page is open, Sam can no longer change it; promoted back, editing returns.
      await member.page.getByRole("button", { name: "Plan", exact: true }).click();
      await setRoleOnPhone(owner.page, "Sam Rivera", "reader");
      await expectEditing(member.page, false);
      await expect(member.page.getByRole("navigation", { name: "Page path" })).toContainText("Read-only");
      await setRoleOnPhone(owner.page, "Sam Rivera", "editor");
      await expectEditing(member.page, true);

      // Demotion also dismisses open edit sheets and the Trash Undo toast.
      await member.page.getByRole("button", { name: "Back to Studio" }).click();
      await member.page.getByRole("button", { name: "Options for Plan" }).click();
      await member.page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(member.page.getByRole("button", { name: "Undo" })).toBeVisible();
      await member.page.getByRole("button", { name: "New" }).click();
      await expect(member.page.getByRole("menuitem", { name: "New folder" })).toBeVisible();
      await setRoleOnPhone(owner.page, "Sam Rivera", "reader");
      await expect(member.page.getByRole("menuitem", { name: "New folder" })).toBeHidden();
      await expect(member.page.getByRole("button", { name: "Undo" })).toBeHidden();

      // Open New folder sheet closes on removal and cannot write into Personal.
      await setRoleOnPhone(owner.page, "Sam Rivera", "editor");
      await member.page.getByRole("button", { name: "New" }).click();
      await member.page.getByRole("menuitem", { name: "New folder" }).click();
      const folderDialog = member.page.getByRole("dialog", { name: "New folder" });
      await folderDialog.getByLabel("Folder name").fill("Misplaced Folder");

      // Removed, Sam is taken back to the Spaces list and told why (D6, M14).
      await spaceOptionOnPhone(owner.page, "Share…");
      const shareDialog = owner.page.getByRole("dialog", { name: "Share space" });
      await expectNoOverflow(owner.page);
      await shareDialog.getByRole("button", { name: "Remove Sam Rivera" }).click();
      await shareDialog.getByRole("button", { name: "Confirm remove" }).click();
      await expect(shareDialog.getByRole("list", { name: "Members" }).getByRole("listitem")).toHaveCount(1);
      await shareDialog.getByRole("button", { name: "Done" }).click();

      await expect(folderDialog).toBeHidden();
      await expect(member.page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await expect(member.page.getByText("You no longer have access to “Studio”")).toBeVisible();
      await expect(member.page.getByRole("button", { name: /^Studio/ })).toBeHidden();

      // Re-added and with Trash open, a second removal closes Trash instead of showing Personal's Trash.
      await shareOnPhone(owner.page, "sam", "reader");
      await member.page.getByRole("button", { name: /^Studio/ }).click();
      await member.page.getByRole("button", { name: /^Trash/ }).click();
      const trashDialog = member.page.getByRole("dialog", { name: "Trash" });
      await expect(trashDialog).toBeVisible();
      await spaceOptionOnPhone(owner.page, "Share…");
      await shareDialog.getByRole("button", { name: "Remove Sam Rivera" }).click();
      await shareDialog.getByRole("button", { name: "Confirm remove" }).click();
      await shareDialog.getByRole("button", { name: "Done" }).click();
      await expect(trashDialog).toBeHidden();
      await expect(member.page.getByRole("heading", { name: "Spaces" })).toBeVisible();

      await member.page.getByRole("button", { name: /^Personal/ }).click();
      await expect(member.page.getByRole("button", { name: "Misplaced Folder" })).toBeHidden();

      expect(owner.errors).toEqual([]);
      expect(member.errors).toEqual([]);
    });
  });

  test("leaves a Space, hands one over, and deletes it from a phone", async ({ startServer }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const { owner, member } = await twoPhones(server, browser, bundle);
      await shareOnPhone(owner.page, "sam", "reader");

      // A Member leaves from the Members dialog (M15), back at the Spaces list without a loss notice.
      await member.page.getByRole("button", { name: /^Studio/ }).click();
      await spaceOptionOnPhone(member.page, "Members…");
      await member.page.getByRole("dialog", { name: "Members" }).getByRole("button", { name: "Leave space" }).click();
      const leave = member.page.getByRole("dialog", { name: "Leave space" });
      await leave.getByRole("button", { name: "Leave space" }).click();
      await expect(leave).toBeHidden();
      await expect(member.page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await expect(member.page.getByRole("button", { name: /^Studio/ })).toBeHidden();
      await expect(member.page.getByText("You no longer have access")).toBeHidden();

      // Re-added, Sam opens Studio's options on Spaces; hand-over updates that open sheet live (M16).
      await shareOnPhone(owner.page, "sam", "editor");
      await expect(member.page.getByRole("button", { name: /^Studio/ })).toBeVisible();
      await member.page.getByRole("button", { name: "Options for Studio" }).click();
      await expect(member.page.getByRole("menuitem", { name: "Leave space…" })).toBeVisible();
      await expect(member.page.getByRole("menuitem", { name: "Share…" })).toBeHidden();
      await spaceOptionOnPhone(owner.page, "Leave space…");
      const handOver = owner.page.getByRole("dialog", { name: "Hand over space" });
      await expect(handOver.getByRole("button", { name: "Hand over and leave" })).toBeDisabled();
      await handOver.getByLabel("New owner").selectOption("sam");
      await handOver.getByRole("button", { name: "Hand over and leave" }).click();
      await expect(handOver).toBeHidden();
      await expect(owner.page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await expect(owner.page.getByRole("button", { name: /^Studio/ })).toBeHidden();

      // As the new Owner, Sam's open options sheet updates live, and Sam deletes Studio by name (D1, D2).
      for (const item of ["Share…", "Edit space…", "Delete space…"]) {
        await expect(member.page.getByRole("menuitem", { name: item })).toBeVisible();
      }
      await member.page.getByRole("menuitem", { name: "Delete space…" }).click();
      const deletion = member.page.getByRole("dialog", { name: "Delete space" });
      await expect(deletion.getByRole("button", { name: "Delete space" })).toBeDisabled();
      await deletion.getByLabel("Type Studio to confirm").fill("Studio");
      await deletion.getByRole("button", { name: "Delete space" }).click();
      await expect(deletion).toBeHidden();
      await expect(member.page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await expect(member.page.getByRole("button", { name: /^Studio/ })).toBeHidden();
      await expect(member.page.getByText("You no longer have access")).toBeHidden();

      expect(owner.errors).toEqual([]);
      expect(member.errors).toEqual([]);
    });
  });

  test("holds a Space read-only while its Owner is deleted, and reopens it on Undo", async ({ startServer }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const { admin, owner, member } = await twoPhones(server, browser, bundle);
      await shareOnPhone(owner.page, "sam", "editor");
      await openPageOnPhone(member.page, "Studio", "Plan");
      await expectEditing(member.page, true);

      await admin.act("ada", "delete");
      await expect(member.page.getByText("This space's owner was deleted")).toBeVisible();
      await expectEditing(member.page, false);
      await member.page.getByRole("button", { name: "Back to Studio" }).click();
      await member.page.getByRole("button", { name: "Back to Spaces" }).click();
      await expect(member.page.getByRole("button", { name: /^Studio/ })).toContainText("Read-only");

      await admin.act("ada", "restore");
      await expect(member.page.getByRole("button", { name: /^Studio/ })).not.toContainText("Read-only");
      await openPageOnPhone(member.page, "Studio", "Plan");
      await expectEditing(member.page, true);

      expect(member.errors).toEqual([]);
    });
  });

  test("locks a shared Space after a Lease offline until the Password unlocks it", async ({ startServer }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const { owner, member } = await twoPhones(server, browser, bundle);
      await shareOnPhone(owner.page, "sam", "editor");
      await openPageOnPhone(member.page, "Studio", "Plan");
      await owner.context.close();

      // A Lease later and still offline, the phone locks every shared Space but not Personal (D7).
      await server.stop();
      const { page } = member;
      await page.clock.install({ time: Date.now() + leaseAndADayMs });
      await page.reload();
      await expect(page.getByRole("button", { name: /^Studio/ })).toContainText("Locked");
      await expect(page.getByRole("button", { name: /^Personal/ })).not.toContainText("Locked");
      await page.getByRole("button", { name: /^Studio/ }).click();
      await expect(page.getByRole("heading", { name: "Studio is locked" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Plan", exact: true })).toBeHidden();
      await expectNoOverflow(page);

      await page.getByLabel("Password").fill("not-the-password");
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.getByRole("alert")).toContainText("That password isn't right");

      await page.getByLabel("Password").fill(sam.password);
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.getByRole("heading", { name: "Studio is locked" })).toBeHidden();
      await page.getByRole("button", { name: "Plan", exact: true }).click();
      await expect(page.getByRole("textbox", { name: "Page body" })).toContainText("Shared plan for the week.");
      expect(member.errors).toEqual([]);
    });
  });

  test("exports and discards offline edits the Server refused after a demotion", async ({ startServer }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const { owner, member } = await twoPhones(server, browser, bundle);
      await shareOnPhone(owner.page, "sam", "editor");
      await openPageOnPhone(member.page, "Studio", "Plan");
      const { page } = member;

      await page.context().setOffline(true);
      const body = page.getByRole("textbox", { name: "Page body" });
      await body.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(" Offline idea.");
      await setRoleOnPhone(owner.page, "Sam Rivera", "reader");
      await page.context().setOffline(false);

      const banner = page.getByText("You're a reader here now");
      await expect(banner).toBeVisible({ timeout: 60_000 });
      await expectEditing(page, false);

      await page.getByRole("button", { name: "Review unsaved changes" }).click();
      const dialog = page.getByRole("dialog", { name: "Unsaved changes" });
      await expect(dialog.getByRole("list", { name: "Unsaved pages" })).toContainText("Plan");
      await expectNoOverflow(page);
      const download = page.waitForEvent("download");
      await dialog.getByRole("button", { name: "Export Plan as Markdown" }).click();
      const saved = await download;
      expect(saved.suggestedFilename()).toBe("Plan.md");
      const markdown = await readFile(await saved.path(), "utf8");
      expect(markdown).toContain("Shared plan for the week.");
      expect(markdown).toContain("Offline idea.");
      await expect(dialog.getByRole("status")).toContainText("Exported “Plan”.");

      await dialog.getByRole("button", { name: "Discard & revert" }).click();
      await dialog.getByRole("button", { name: "Confirm discard & revert" }).click();
      await expect(dialog).toBeHidden();
      await expect(banner).toBeHidden();
      await expect(body).not.toContainText("Offline idea.");
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Read-only");

      expect(owner.errors).toEqual([]);
      expect(member.errors).toEqual([]);
    });
  });
});
